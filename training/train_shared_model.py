#!/usr/bin/env python3
"""Shared-encoder multi-task baseline AND compact full-page/tile segmentation pipeline.

Supports:
  --mode shared        Original MangaNet-shared-v1 crop classifier/mask/CTC baseline
  --mode segmentation  Compact MangaSegNet-v1 full-page/tile segmentation with
                       geometric & photometric augmentations (mirror, rotate, scale,
                       aspect stretch, brightness/contrast/noise) for train split only.

Requires torch, numpy and Pillow.
"""
import argparse
import json
import random
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance
import torch
from torch import nn
from torch.utils.data import Dataset, DataLoader

try:
    from evaluation_metrics import binary_mask_iou, character_error_counts, greedy_ctc_decode
except ModuleNotFoundError:
    from training.evaluation_metrics import binary_mask_iou, character_error_counts, greedy_ctc_decode

KINDS = [
    "speech_bubble",
    "spiky_bubble",
    "narrator_panel",
    "system_panel",
    "free_text",
    "text_glyphs",
    "face",
    "ignore_region",
    "unknown",
]
# Segmentation classes: 0 = background, 1..len(KINDS) = KINDS
SEG_CLASSES = ["background", *KINDS]
CHARS = list(" абвгдеёжзийклмнопрстуфхцчшщъыьэюя0123456789.,!?…:;—-()«»")
CHAR = {c: i + 1 for i, c in enumerate(CHARS)}


def validate_ctc_lengths(lengths, sequence_length, sample_ids=None, targets=None):
    offset = 0
    invalid = []
    for i, length in enumerate(lengths):
        length = int(length)
        required = length
        if targets is not None:
            target = targets[offset : offset + length]
            required += sum(int(target[j]) == int(target[j - 1]) for j in range(1, length))
        if required > int(sequence_length):
            invalid.append(i)
        offset += length
    if invalid:
        labels = [sample_ids[i] if sample_ids and i < len(sample_ids) else str(i) for i in invalid]
        raise ValueError(
            f"CTC target requires more than {sequence_length} steps (including repeated-label blanks): {labels}"
        )


def encode_transcript(text, sample_id):
    normalized = text.lower()
    unsupported = sorted(set(c for c in normalized if c not in CHAR))
    if unsupported:
        raise ValueError(f"Unsupported CTC characters in {sample_id}: {unsupported}")
    return [CHAR[c] for c in normalized]


def fit_without_distortion(image, size, resample, fill=0):
    w, h = image.size
    scale = min(size / max(1, w), size / max(1, h))
    nw = max(1, round(w * scale))
    nh = max(1, round(h * scale))
    resized = image.resize((nw, nh), resample=resample)
    canvas = Image.new(image.mode, (size, size), fill)
    canvas.paste(resized, ((size - nw) // 2, (size - nh) // 2))
    return canvas


def _apply_photometric_jitter(image: Image.Image, rng: random.Random) -> Image.Image:
    out = image
    if rng.random() < 0.7:
        out = ImageEnhance.Brightness(out).enhance(rng.uniform(0.82, 1.18))
    if rng.random() < 0.7:
        out = ImageEnhance.Contrast(out).enhance(rng.uniform(0.78, 1.25))
    if rng.random() < 0.35:
        out = ImageEnhance.Sharpness(out).enhance(rng.uniform(0.7, 1.4))
    if rng.random() < 0.35:
        arr = np.asarray(out, dtype=np.float32)
        sigma = rng.uniform(1.5, 6.0)
        noise = np.random.default_rng(rng.randint(0, 2**31 - 1)).normal(0.0, sigma, arr.shape)
        arr = np.clip(arr + noise, 0, 255).astype(np.uint8)
        out = Image.fromarray(arr, mode="RGB")
    return out


def _apply_geometric_pair(
    image: Image.Image,
    mask: Image.Image,
    rng: random.Random,
    size: int,
    allow_vertical_flip: bool = True,
    allow_90_rot: bool = True,
    image_fill=(255, 255, 255),
) -> tuple[Image.Image, Image.Image]:
    """Synchronously transforms image & label mask so the model learns invariant bubble shapes."""
    im = image
    mk = mask

    # 1. Horizontal & vertical mirror flips
    if rng.random() < 0.5:
        im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        mk = mk.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if allow_vertical_flip and rng.random() < 0.35:
        im = im.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        mk = mk.transpose(Image.Transpose.FLIP_TOP_BOTTOM)

    # 2. Orthogonal rotations (90 / 180 / 270)
    if allow_90_rot and rng.random() < 0.45:
        angle_choice = rng.choice((90, 180, 270))
        im = im.rotate(angle_choice, expand=False, resample=Image.Resampling.BILINEAR, fillcolor=image_fill)
        mk = mk.rotate(angle_choice, expand=False, resample=Image.Resampling.NEAREST, fillcolor=0)

    # 3. Mild arbitrary rotation (-15..+15 deg)
    if rng.random() < 0.55:
        angle = rng.uniform(-15.0, 15.0)
        im = im.rotate(angle, expand=False, resample=Image.Resampling.BILINEAR, fillcolor=image_fill)
        mk = mk.rotate(angle, expand=False, resample=Image.Resampling.NEAREST, fillcolor=0)

    # 4. Mild stretch / squash & scale jitter while preserving full canvas size
    if rng.random() < 0.7:
        scale_x = rng.uniform(0.78, 1.24)
        scale_y = rng.uniform(0.78, 1.24)
        nw = max(16, round(size * scale_x))
        nh = max(16, round(size * scale_y))
        im_r = im.resize((nw, nh), resample=Image.Resampling.BILINEAR)
        mk_r = mk.resize((nw, nh), resample=Image.Resampling.NEAREST)
        canvas_im = Image.new("RGB", (size, size), image_fill)
        canvas_mk = Image.new("L", (size, size), 0)
        # Random offset / center crop when larger than canvas
        if nw <= size:
            dst_x = rng.randint(0, size - nw)
            src_x = 0
            copy_w = nw
        else:
            src_x = rng.randint(0, nw - size)
            dst_x = 0
            copy_w = size
        if nh <= size:
            dst_y = rng.randint(0, size - nh)
            src_y = 0
            copy_h = nh
        else:
            src_y = rng.randint(0, nh - size)
            dst_y = 0
            copy_h = size
        canvas_im.paste(im_r.crop((src_x, src_y, src_x + copy_w, src_y + copy_h)), (dst_x, dst_y))
        canvas_mk.paste(mk_r.crop((src_x, src_y, src_x + copy_w, src_y + copy_h)), (dst_x, dst_y))
        im = canvas_im
        mk = canvas_mk

    return im, mk


def augment_sample_crop(image: Image.Image, mask: Image.Image, rng: random.Random, size: int) -> tuple[Image.Image, Image.Image]:
    """Augments a region crop + binary mask (train split only)."""
    im, mk = _apply_geometric_pair(
        image,
        mask,
        rng,
        size,
        allow_vertical_flip=True,
        allow_90_rot=False,
        image_fill=(255, 255, 255),
    )
    im = _apply_photometric_jitter(im, rng)
    return im, mk


def augment_page_and_mask(image: Image.Image, class_mask: Image.Image, rng: random.Random, size: int) -> tuple[Image.Image, Image.Image]:
    """Augments a page/tile + multi-class segmentation mask (train split only)."""
    im, mk = _apply_geometric_pair(
        image,
        class_mask,
        rng,
        size,
        allow_vertical_flip=True,
        allow_90_rot=True,
        image_fill=(128, 128, 128),
    )
    im = _apply_photometric_jitter(im, rng)
    return im, mk


def load_rows(manifest, root):
    rows = []
    for line in Path(manifest).read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        r = json.loads(line)
        if (
            r.get("transcript", {}).get("status") != "confirmed"
            or not r.get("source", {}).get("confirmed_by_user")
            or r.get("source", {}).get("kind") == "teacher_proposal"
        ):
            continue
        if r.get("transcript", {}).get("text", "").strip() or r.get("region", {}).get("kind") in {
            "face",
            "ignore_region",
        }:
            r["_path"] = (Path(root) / r["image"]).resolve()
            if not r["_path"].is_file():
                raise FileNotFoundError(r["_path"])
            rows.append(r)
    return rows


def split(rows, seed):
    groups = sorted({r["split_group"] for r in rows})
    if len(groups) < 3:
        raise ValueError("Need at least 3 independent split_group values to prevent chapter/page leakage.")
    random.Random(seed).shuffle(groups)
    n = len(groups)
    a = max(1, int(n * 0.8))
    b = max(1, int(n * 0.1))
    if a + b >= n:
        a = n - 2
        b = 1
    labels = {g: ("train" if i < a else "validation" if i < a + b else "test") for i, g in enumerate(groups)}
    return {s: [r for r in rows if labels[r["split_group"]] == s] for s in ("train", "validation", "test")}


def build_label_maps(rows):
    sp = sorted(
        {
            r["speaker"]["id"]
            for r in rows
            if r.get("speaker") and r["speaker"].get("status") == "confirmed" and r["speaker"].get("id")
        }
    )
    pe = sorted(
        {
            r["person"]["id"]
            for r in rows
            if r.get("person") and r["person"].get("status") == "confirmed" and r["person"].get("id")
        }
    )
    return sp, pe


class Samples(Dataset):
    def __init__(self, rows, size, sp, pe, augment=False, seed=42):
        self.rows = rows
        self.size = size
        self.sp = sp
        self.pe = pe
        self.augment = augment
        self.seed = seed

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, i):
        r = self.rows[i]
        im = Image.open(r["_path"]).convert("RGB")
        w, h = im.size
        pts = r["region"]["polygon"]
        xs = [p[0] * w for p in pts]
        ys = [p[1] * h for p in pts]
        x0 = max(0, int(min(xs)))
        y0 = max(0, int(min(ys)))
        x1 = min(w, int(max(xs)) + 1)
        y1 = min(h, int(max(ys)) + 1)
        if x1 <= x0 or y1 <= y0:
            raise ValueError("Degenerate polygon: " + r["sample_id"])
        crop = im.crop((x0, y0, x1, y1))
        crop = fit_without_distortion(crop, self.size, Image.Resampling.LANCZOS)
        mask = Image.new("L", (w, h), 0)
        ImageDraw.Draw(mask).polygon(list(zip(xs, ys)), fill=255)
        mask = fit_without_distortion(mask.crop((x0, y0, x1, y1)), self.size, Image.Resampling.NEAREST)
        if self.augment:
            rng = random.Random(random.randint(0, 2**31 - 1) ^ self.seed)
            crop, mask = augment_sample_crop(crop, mask, rng, self.size)
        arr = np.asarray(crop, dtype=np.float32).transpose(2, 0, 1) / 255
        text = encode_transcript(r["transcript"]["text"], r["sample_id"])
        s = r.get("speaker") or {}
        p = r.get("person") or {}
        sid = self.sp.get(s.get("id"), -1) if s.get("status") == "confirmed" else -1
        pid = self.pe.get(p.get("id"), -1) if p.get("status") == "confirmed" else -1
        return (
            torch.tensor(arr),
            torch.tensor(np.asarray(mask, dtype=np.float32)[None] / 255),
            torch.tensor(KINDS.index(r["region"]["kind"])),
            torch.tensor(text, dtype=torch.long),
            torch.tensor(sid),
            torch.tensor(pid),
            r["sample_id"],
        )


def collate(batch):
    x, m, k, t, s, p, ids = zip(*batch)
    lens = torch.tensor([len(v) for v in t])
    return (
        torch.stack(x),
        torch.stack(m),
        torch.stack(k),
        torch.cat(t),
        lens,
        torch.stack(s),
        torch.stack(p),
        list(ids),
    )


def _group_rows_by_page(rows):
    pages = {}
    for r in rows:
        key = str(r["_path"])
        pages.setdefault(key, []).append(r)
    return list(pages.values())


def _build_page_class_mask(width: int, height: int, page_rows: list[dict]) -> Image.Image:
    """Renders non-destructive layered mask where 0=background, 1..len(KINDS)=KINDS index+1."""
    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)
    # Paint larger container regions first, then text_glyphs and ignore_region on top
    priority = {
        "speech_bubble": 1,
        "spiky_bubble": 2,
        "narrator_panel": 2,
        "system_panel": 2,
        "free_text": 3,
        "face": 4,
        "unknown": 1,
        "text_glyphs": 5,
        "ignore_region": 6,
    }
    ordered = sorted(page_rows, key=lambda item: priority.get(item["region"]["kind"], 1))
    for r in ordered:
        kind = r["region"]["kind"]
        if kind not in KINDS:
            continue
        cls_id = KINDS.index(kind) + 1
        pts = [(p[0] * width, p[1] * height) for p in r["region"]["polygon"]]
        if len(pts) >= 3:
            draw.polygon(pts, fill=cls_id)
    return mask


class PageTileSegDataset(Dataset):
    """Overlapping vertical tile dataset preserving native aspect ratio (no single-axis stretch)."""

    def __init__(self, rows, tile_size=256, overlap_ratio=0.25, augment=False, seed=42):
        self.tile_size = int(tile_size)
        self.overlap_ratio = float(overlap_ratio)
        self.augment = augment
        self.seed = seed
        self.tiles = []

        for page_rows in _group_rows_by_page(rows):
            path = page_rows[0]["_path"]
            with Image.open(path) as probe:
                w, h = probe.size
            if h <= w * 1.15:
                self.tiles.append((path, page_rows, 0, h))
            else:
                # Slice vertical comic strip into aspect-preserving bands with overlap
                band_h = max(w, round(w * 1.0))
                step = max(16, round(band_h * (1.0 - self.overlap_ratio)))
                y = 0
                while y < h:
                    y1 = min(h, y + band_h)
                    y0 = max(0, y1 - band_h)
                    self.tiles.append((path, page_rows, y0, y1))
                    if y1 >= h:
                        break
                    y += step

    def __len__(self):
        return len(self.tiles)

    def __getitem__(self, i):
        path, page_rows, y0, y1 = self.tiles[i]
        im = Image.open(path).convert("RGB")
        w, h = im.size
        mask = _build_page_class_mask(w, h, page_rows)

        tile_im = im.crop((0, y0, w, y1))
        tile_mk = mask.crop((0, y0, w, y1))

        tile_im = fit_without_distortion(tile_im, self.tile_size, Image.Resampling.BILINEAR, fill=(128, 128, 128))
        tile_mk = fit_without_distortion(tile_mk, self.tile_size, Image.Resampling.NEAREST, fill=0)

        if self.augment:
            rng = random.Random(random.randint(0, 2**31 - 1) ^ self.seed)
            tile_im, tile_mk = augment_page_and_mask(tile_im, tile_mk, rng, self.tile_size)

        arr = np.asarray(tile_im, dtype=np.float32).transpose(2, 0, 1) / 255.0
        target = np.asarray(tile_mk, dtype=np.int64)
        return torch.from_numpy(arr), torch.from_numpy(target), f"{path.name}:{y0}-{y1}"


class MangaNet(nn.Module):
    def __init__(self, ns, npers):
        super().__init__()
        self.encoder = nn.Sequential(
            nn.Conv2d(3, 24, 3, 2, 1),
            nn.BatchNorm2d(24),
            nn.ReLU(),
            nn.Conv2d(24, 48, 3, 2, 1),
            nn.BatchNorm2d(48),
            nn.ReLU(),
            nn.Conv2d(48, 96, 3, 2, 1),
            nn.BatchNorm2d(96),
            nn.ReLU(),
            nn.Conv2d(96, 128, 3, 2, 1),
            nn.BatchNorm2d(128),
            nn.ReLU(),
        )
        self.mask = nn.Conv2d(128, 1, 1)
        self.kind = nn.Linear(128, len(KINDS))
        self.text = nn.Linear(128, len(CHARS) + 1)
        self.speaker = nn.Linear(128, max(1, ns))
        self.person = nn.Linear(128, max(1, npers))

    def forward(self, x):
        f = self.encoder(x)
        pooled = f.mean((2, 3))
        seq = f.mean(2).permute(2, 0, 1)
        return {
            "mask": nn.functional.interpolate(self.mask(f), size=x.shape[-2:], mode="bilinear", align_corners=False),
            "kind": self.kind(pooled),
            "text": self.text(seq),
            "speaker": self.speaker(pooled),
            "person": self.person(pooled),
        }


class _ConvBlock(nn.Module):
    def __init__(self, in_ch: int, out_ch: int):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(in_ch, out_ch, 3, 1, 1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU(inplace=True),
            nn.Conv2d(out_ch, out_ch, 3, 1, 1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.ReLU(inplace=True),
        )

    def forward(self, x):
        return self.net(x)


class MangaSegNet(nn.Module):
    """Compact offline U-Net style segmentation model for manga pages/tiles.

    Input:  [B, 3, H, W] float32 in [0, 1] (H, W divisible by 16)
    Output: [B, len(SEG_CLASSES), H, W] logits (0=background, 1..9=KINDS)
    """

    def __init__(self, num_classes: int = len(SEG_CLASSES), base: int = 16):
        super().__init__()
        self.num_classes = num_classes
        self.enc1 = _ConvBlock(3, base)
        self.enc2 = _ConvBlock(base, base * 2)
        self.enc3 = _ConvBlock(base * 2, base * 4)
        self.enc4 = _ConvBlock(base * 4, base * 8)
        self.pool = nn.MaxPool2d(2)
        self.bottleneck = _ConvBlock(base * 8, base * 8)
        self.dec3 = _ConvBlock(base * 8 + base * 4, base * 4)
        self.dec2 = _ConvBlock(base * 4 + base * 2, base * 2)
        self.dec1 = _ConvBlock(base * 2 + base, base)
        self.head = nn.Conv2d(base, num_classes, 1)

    def forward(self, x):
        e1 = self.enc1(x)
        e2 = self.enc2(self.pool(e1))
        e3 = self.enc3(self.pool(e2))
        e4 = self.enc4(self.pool(e3))
        b = self.bottleneck(e4)
        d3 = nn.functional.interpolate(b, size=e3.shape[-2:], mode="bilinear", align_corners=False)
        d3 = self.dec3(torch.cat([d3, e3], dim=1))
        d2 = nn.functional.interpolate(d3, size=e2.shape[-2:], mode="bilinear", align_corners=False)
        d2 = self.dec2(torch.cat([d2, e2], dim=1))
        d1 = nn.functional.interpolate(d2, size=e1.shape[-2:], mode="bilinear", align_corners=False)
        d1 = self.dec1(torch.cat([d1, e1], dim=1))
        return self.head(d1)


def compute_multiclass_iou(logits: torch.Tensor, targets: torch.Tensor, num_classes: int) -> dict:
    preds = logits.argmax(dim=1)
    ious = {}
    for cid in range(1, num_classes):
        pred_c = preds == cid
        true_c = targets == cid
        inter = int((pred_c & true_c).sum().item())
        union = int((pred_c | true_c).sum().item())
        if union > 0:
            ious[SEG_CLASSES[cid]] = inter / union
    mean_iou = float(np.mean(list(ious.values()))) if ious else 0.0
    return {"mean_foreground_iou": mean_iou, "per_class_iou": ious}


def _load_init_checkpoint(model: nn.Module, checkpoint_path: str, device: str) -> dict:
    path = Path(checkpoint_path)
    if not path.is_file():
        raise SystemExit(f"--init-checkpoint file not found: {path}")
    ckpt = torch.load(path, map_location=device, weights_only=False)
    if isinstance(ckpt, dict):
        arch = ckpt.get("architecture")
        if arch and arch != "MangaSegNet-v1":
            raise SystemExit(f"Incompatible --init-checkpoint architecture: {arch!r} (expected 'MangaSegNet-v1')")
        class_labels = ckpt.get("class_labels")
        if class_labels is not None and list(class_labels) != list(SEG_CLASSES):
            raise SystemExit(
                f"Incompatible --init-checkpoint class_labels: {class_labels!r} (expected {list(SEG_CLASSES)!r})"
            )
        state = ckpt.get("state_dict")
    else:
        raise SystemExit("--init-checkpoint must be a dict containing 'state_dict'")
    if not isinstance(state, dict) or not state:
        raise SystemExit("--init-checkpoint does not contain a valid 'state_dict'")
    model_state = model.state_dict()
    compatible = {}
    skipped = []
    for k, v in state.items():
        if k in model_state and tuple(model_state[k].shape) == tuple(v.shape):
            compatible[k] = v
        else:
            skipped.append(k)
    if not compatible:
        raise SystemExit("--init-checkpoint has no layers matching MangaSegNet-v1 shapes")
    model_state.update(compatible)
    model.load_state_dict(model_state)
    info = {
        "path": str(path),
        "loaded_tensors": len(compatible),
        "skipped_tensors": len(skipped),
        "source_transfer": ckpt.get("transfer"),
        "source_epoch": ckpt.get("epoch"),
    }
    print(
        f"Loaded init checkpoint: {path} "
        f"(loaded={len(compatible)}, skipped={len(skipped)})"
    )
    return info


def train_segmentation(args, rows):
    parts = split(rows, args.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    device_label = f"{device} ({torch.cuda.get_device_name(0)})" if device == "cuda" else device
    datasets = {
        k: PageTileSegDataset(
            v,
            tile_size=args.size,
            overlap_ratio=0.25,
            augment=(k == "train" and args.augment),
            seed=args.seed,
        )
        for k, v in parts.items()
    }
    loaders = {
        k: DataLoader(
            ds,
            batch_size=args.batch_size,
            shuffle=(k == "train"),
            drop_last=(k == "train" and len(ds) > args.batch_size),
            num_workers=0,
        )
        for k, ds in datasets.items()
    }
    model = MangaSegNet(num_classes=len(SEG_CLASSES)).to(device)
    init_info = _load_init_checkpoint(model, args.init_checkpoint, device) if args.init_checkpoint else None
    opt = torch.optim.AdamW(model.parameters(), lr=5e-4, weight_decay=1e-4)
    # Slightly downweight dominant background class so small text/bubbles learn fast
    class_weights = torch.ones(len(SEG_CLASSES), device=device)
    class_weights[0] = 0.25
    ce = nn.CrossEntropyLoss(weight=class_weights)
    out = Path(args.output)
    out.mkdir(parents=True, exist_ok=True)
    ckpt_path = out / "manga-ai-seg-checkpoint.pt"
    best = float("inf")
    history = []

    print(
        f"Segmentation mode: classes={len(SEG_CLASSES)}, tile_size={args.size}, "
        f"augment={args.augment}, device={device_label}, "
        f"tiles={{train:{len(datasets['train'])}, val:{len(datasets['validation'])}, test:{len(datasets['test'])}}}"
    )

    bn_modules = [m for m in model.modules() if isinstance(m, nn.BatchNorm2d)]

    for epoch in range(1, args.epochs + 1):
        for phase in ("train", "validation"):
            model.train(phase == "train")
            total = 0.0
            count = 0
            for x, target, _tile_ids in loaders[phase]:
                x = x.to(device)
                target = target.to(device)
                use_eval_bn = phase == "train" and x.size(0) == 1
                if use_eval_bn:
                    for bn in bn_modules:
                        bn.eval()
                with torch.set_grad_enabled(phase == "train"):
                    logits = model(x)
                    loss = ce(logits, target)
                    if phase == "train":
                        opt.zero_grad()
                        loss.backward()
                        opt.step()
                if use_eval_bn:
                    for bn in bn_modules:
                        bn.train()
                total += loss.item() * x.size(0)
                count += x.size(0)
            avg = total / max(1, count)
            print("epoch", epoch, phase, "loss", round(avg, 5))
            if phase == "validation":
                history.append({"epoch": epoch, "validation_loss": avg})
                if avg < best:
                    best = avg
                    torch.save(
                        {
                            "state_dict": model.state_dict(),
                            "class_labels": SEG_CLASSES,
                            "kind_labels": KINDS,
                            "image_size": args.size,
                            "seed": args.seed,
                            "epoch": epoch,
                            "validation_loss": best,
                            "augment": bool(args.augment),
                            "architecture": "MangaSegNet-v1",
                        },
                        ckpt_path,
                    )

    if not ckpt_path.is_file():
        raise RuntimeError("Training finished without saving a valid checkpoint (check for NaN validation loss).")
    ckpt = torch.load(ckpt_path, map_location=device, weights_only=False)
    model.load_state_dict(ckpt["state_dict"])
    model.eval()
    test_total = 0.0
    test_count = 0
    all_preds = []
    all_targets = []
    with torch.no_grad():
        for x, target, _tile_ids in loaders["test"]:
            x = x.to(device)
            target = target.to(device)
            logits = model(x)
            test_total += ce(logits, target).item() * x.size(0)
            test_count += x.size(0)
            all_preds.append(logits.cpu())
            all_targets.append(target.cpu())

    test_loss = test_total / max(1, test_count)
    iou_report = (
        compute_multiclass_iou(torch.cat(all_preds, dim=0), torch.cat(all_targets, dim=0), len(SEG_CLASSES))
        if all_preds
        else {"mean_foreground_iou": 0.0, "per_class_iou": {}}
    )
    ckpt["held_out_test_loss"] = test_loss
    ckpt["held_out_test_tiles"] = test_count
    ckpt["held_out_metrics"] = iou_report
    torch.save(ckpt, ckpt_path)
    report = {
        "mode": "segmentation",
        "architecture": "MangaSegNet-v1",
        "seed": args.seed,
        "device": device,
        "augment": bool(args.augment),
        "samples": len(rows),
        "splits": {k: len(v) for k, v in parts.items()},
        "history": history,
        "best_validation_loss": best,
        "held_out_test_loss": test_loss,
        "held_out_test_tiles": test_count,
        "held_out_metrics": iou_report,
        "init_checkpoint": init_info,
        "checkpoint": str(ckpt_path),
        "test_status": "EVALUATED_SEGMENTATION_IOU",
    }
    (out / "segmentation-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Segmentation checkpoint saved:", ckpt_path)
    print("Held-out mean foreground IoU:", round(iou_report["mean_foreground_iou"], 4))


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--manifest", required=True)
    a.add_argument("--root", default=".")
    a.add_argument("--output", default="training/output")
    a.add_argument("--mode", choices=["shared", "segmentation"], default="shared")
    a.add_argument("--augment", action="store_true", help="Enable geometric & photometric augmentations on train split")
    a.add_argument("--epochs", type=int, default=30)
    a.add_argument("--batch-size", type=int, default=4)
    a.add_argument("--size", type=int, default=256)
    a.add_argument("--seed", type=int, default=42)
    a.add_argument(
        "--init-checkpoint",
        default="",
        help="Optional MangaSegNet-v1 .pt checkpoint to initialize/fine-tune from (segmentation mode)",
    )
    args = a.parse_args()

    if args.size < 16 or args.size % 16:
        raise SystemExit(f"size must be positive and divisible by 16, got {args.size}")

    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)

    rows = load_rows(args.manifest, args.root)
    if len(rows) < 3:
        raise SystemExit("Need at least 3 confirmed labeled regions.")

    if args.mode == "segmentation":
        train_segmentation(args, rows)
        return

    parts = split(rows, args.seed)
    sp, pe = build_label_maps(parts["train"])
    sm = {v: i for i, v in enumerate(sp)}
    pm = {v: i for i, v in enumerate(pe)}
    device = "cuda" if torch.cuda.is_available() else "cpu"
    loaders = {
        k: DataLoader(
            Samples(v, args.size, sm, pm, augment=(k == "train" and args.augment), seed=args.seed),
            batch_size=args.batch_size,
            shuffle=(k == "train"),
            num_workers=0,
            collate_fn=collate,
        )
        for k, v in parts.items()
    }
    model = MangaNet(len(sp), len(pe)).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=2e-4)
    ctc = nn.CTCLoss(blank=0, zero_infinity=True)
    ce = nn.CrossEntropyLoss()
    bce = nn.BCEWithLogitsLoss()
    out = Path(args.output)
    out.mkdir(parents=True, exist_ok=True)
    best = float("inf")
    history = []
    for epoch in range(1, args.epochs + 1):
        for phase in ("train", "validation"):
            model.train(phase == "train")
            total = 0
            count = 0
            for x, mask, kind, text, lens, speaker, person, sample_ids in loaders[phase]:
                x = x.to(device)
                mask = mask.to(device)
                kind = kind.to(device)
                text = text.to(device)
                speaker = speaker.to(device)
                person = person.to(device)
                with torch.set_grad_enabled(phase == "train"):
                    y = model(x)
                    loss = bce(y["mask"], mask) + ce(y["kind"], kind)
                    lp = y["text"].log_softmax(2)
                    validate_ctc_lengths(lens.tolist(), lp.size(0), sample_ids, text.tolist())
                    il = torch.full((x.size(0),), lp.size(0), dtype=torch.long)
                    loss = loss + ctc(lp, text, il, lens)
                    vs = speaker >= 0
                    vp = person >= 0
                    if vs.any():
                        loss = loss + ce(y["speaker"][vs], speaker[vs])
                    if vp.any():
                        loss = loss + ce(y["person"][vp], person[vp])
                    if phase == "train":
                        opt.zero_grad()
                        loss.backward()
                        opt.step()
                total += loss.item() * x.size(0)
                count += x.size(0)
            avg = total / max(1, count)
            print("epoch", epoch, phase, "loss", round(avg, 5))
            if phase == "validation":
                history.append({"epoch": epoch, "validation_loss": avg})
                if avg < best:
                    best = avg
                    torch.save(
                        {
                            "state_dict": model.state_dict(),
                            "kind_labels": KINDS,
                            "alphabet": CHARS,
                            "speaker_ids": sp,
                            "person_ids": pe,
                            "image_size": args.size,
                            "seed": args.seed,
                            "epoch": epoch,
                            "validation_loss": best,
                            "architecture": "MangaNet-shared-v1",
                        },
                        out / "manga-ai-checkpoint.pt",
                    )
    model.load_state_dict(torch.load(out / "manga-ai-checkpoint.pt", map_location=device, weights_only=False)["state_dict"])
    model.eval()
    test_total = 0
    test_count = 0
    cer_errors_total = 0
    cer_characters_total = 0
    cer_count = 0
    mask_iou_total = 0
    kind_correct = 0
    kind_count = 0
    speaker_correct = 0
    speaker_count = 0
    person_correct = 0
    person_count = 0
    with torch.no_grad():
        for x, mask, kind, text, lens, speaker, person, sample_ids in loaders["test"]:
            x = x.to(device)
            mask = mask.to(device)
            kind = kind.to(device)
            text = text.to(device)
            speaker = speaker.to(device)
            person = person.to(device)
            y = model(x)
            loss = bce(y["mask"], mask) + ce(y["kind"], kind)
            lp = y["text"].log_softmax(2)
            validate_ctc_lengths(lens.tolist(), lp.size(0), sample_ids, text.tolist())
            il = torch.full((x.size(0),), lp.size(0), dtype=torch.long)
            loss = loss + ctc(lp, text, il, lens)
            vs = speaker >= 0
            vp = person >= 0
            if vs.any():
                loss = loss + ce(y["speaker"][vs], speaker[vs])
            if vp.any():
                loss = loss + ce(y["person"][vp], person[vp])
            test_total += loss.item() * x.size(0)
            test_count += x.size(0)
            mask_iou_total += sum(binary_mask_iou(torch.sigmoid(y["mask"][i]), mask[i]) for i in range(x.size(0)))
            kind_correct += int((y["kind"].argmax(1) == kind).sum().item())
            kind_count += x.size(0)
            speaker_correct += int((y["speaker"][vs].argmax(1) == speaker[vs]).sum().item())
            speaker_count += int(vs.sum().item())
            person_correct += int((y["person"][vp].argmax(1) == person[vp]).sum().item())
            person_count += int(vp.sum().item())
            offset = 0
            for i, length in enumerate(lens.tolist()):
                target = "".join(CHARS[int(index) - 1] for index in text[offset : offset + length].tolist() if 0 < int(index) <= len(CHARS))
                errors, characters = character_error_counts(target, greedy_ctc_decode(y["text"][:, i, :], CHARS))
                cer_errors_total += errors
                cer_characters_total += characters
                cer_count += 1
                offset += length
    test_loss = test_total / max(1, test_count)
    metrics = {
        "character_error_rate": cer_errors_total / max(1, cer_characters_total),
        "character_errors": cer_errors_total,
        "reference_characters": cer_characters_total,
        "text_samples": cer_count,
        "region_mask_iou": mask_iou_total / max(1, test_count),
        "region_kind_accuracy": kind_correct / max(1, kind_count),
        "region_kind_samples": kind_count,
        "speaker_accuracy": speaker_correct / max(1, speaker_count) if speaker_count else None,
        "speaker_samples": speaker_count,
        "person_accuracy": person_correct / max(1, person_count) if person_count else None,
        "person_samples": person_count,
    }
    checkpoint = torch.load(out / "manga-ai-checkpoint.pt", map_location=device, weights_only=False)
    checkpoint["held_out_test_loss"] = test_loss
    checkpoint["held_out_test_samples"] = test_count
    checkpoint["held_out_metrics"] = metrics
    torch.save(checkpoint, out / "manga-ai-checkpoint.pt")
    (out / "training-report.json").write_text(
        json.dumps(
            {
                "seed": args.seed,
                "device": device,
                "samples": len(rows),
                "splits": {k: len(v) for k, v in parts.items()},
                "history": history,
                "best_validation_loss": best,
                "held_out_test_loss": test_loss,
                "held_out_test_samples": test_count,
                "held_out_metrics": metrics,
                "test_status": "EVALUATED_WITH_TASK_METRICS",
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print("Checkpoint saved. Held-out loss, CER, mask IoU and labeled class accuracies evaluated; ONNX export and production quality gates are still required.")


if __name__ == "__main__":
    main()
