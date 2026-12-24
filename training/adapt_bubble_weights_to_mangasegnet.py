#!/usr/bin/env python3
"""Distill pretrained YOLO11n manga bubble masks into MangaSegNet-v1.

Matches train_shared_model.py / visualModelInference.ts preprocessing:
  - Aspect-preserving overlapping vertical strip tiling (no squishing tall manhwa)
  - Train/validation split with best-validation checkpoint selection and IoU reporting
  - BatchNorm2d eval guard when batch_size == 1
  - Local teacher checkpoint download/caching with SHA-256 verification log
"""
import argparse
import hashlib
import json
import random
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
import torch
from torch import nn
from torch.utils.data import DataLoader, Dataset
from ultralytics import YOLO

try:
    from train_shared_model import (
        MangaSegNet,
        SEG_CLASSES,
        compute_multiclass_iou,
        fit_without_distortion,
    )
except ModuleNotFoundError:
    from training.train_shared_model import (
        MangaSegNet,
        SEG_CLASSES,
        compute_multiclass_iou,
        fit_without_distortion,
    )

DEFAULT_TEACHER_URL = (
    "https://huggingface.co/huyvux3005/manga109-segmentation-bubble/resolve/main/best.pt"
)


def compute_sha256(file_path: Path) -> str:
    h = hashlib.sha256()
    with file_path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def resolve_teacher_path(teacher_arg: str, cache_dir: Path) -> tuple[Path, str]:
    """Return a local teacher checkpoint path and its SHA-256 digest."""
    if not teacher_arg.startswith(("http://", "https://")):
        local = Path(teacher_arg)
        if not local.is_file():
            raise SystemExit(f"Teacher checkpoint not found: {local}")
        return local, compute_sha256(local)

    cache_dir.mkdir(parents=True, exist_ok=True)
    digest_name = hashlib.sha256(teacher_arg.encode("utf-8")).hexdigest()[:12]
    target = cache_dir / f"teacher-{digest_name}.pt"
    if not target.is_file() or target.stat().st_size == 0:
        tmp = target.with_suffix(".pt.part")
        print(f"Downloading teacher weights to {target} ...")
        req = urllib.request.Request(teacher_arg, headers={"User-Agent": "MangaSegNet-Distill/1.0"})
        with urllib.request.urlopen(req, timeout=120) as resp, tmp.open("wb") as out:
            while True:
                buf = resp.read(1024 * 1024)
                if not buf:
                    break
                out.write(buf)
        tmp.replace(target)
    sha = compute_sha256(target)
    print(f"Using cached teacher: {target} (sha256={sha[:16]}...)")
    return target, sha


def iter_vertical_bands(width: int, height: int, overlap_ratio: float) -> list[tuple[int, int]]:
    """Slice tall vertical comic strips into aspect-preserving overlapping bands."""
    if height <= width * 1.15:
        return [(0, height)]
    band_h = max(width, round(width * 1.0))
    step = max(16, round(band_h * (1.0 - overlap_ratio)))
    bands: list[tuple[int, int]] = []
    y = 0
    while y < height:
        y1 = min(height, y + band_h)
        y0 = max(0, y1 - band_h)
        if not bands or bands[-1] != (y0, y1):
            bands.append((y0, y1))
        if y1 >= height:
            break
        y += step
    return bands


def build_tiled_pseudo_mask(
    teacher: YOLO,
    image_path: Path,
    overlap_ratio: float,
    conf: float,
    teacher_imgsz: int,
) -> tuple[Image.Image, int, int]:
    """Run teacher per vertical band so long manhwa strips keep readable width."""
    with Image.open(image_path) as im_raw:
        im = im_raw.convert("RGB")
        w, h = im.size
        bands = iter_vertical_bands(w, h, overlap_ratio)
        mask = Image.new("L", (w, h), 0)
        draw = ImageDraw.Draw(mask)
        total_polys = 0
        for y0, y1 in bands:
            crop = im.crop((0, y0, w, y1))
            crop_np = np.asarray(crop)
            result = teacher.predict(
                source=crop_np,
                imgsz=teacher_imgsz,
                conf=conf,
                retina_masks=True,
                verbose=False,
            )[0]
            if result.masks is not None:
                for poly in result.masks.xy:
                    pts = [(float(x), float(y) + y0) for x, y in poly]
                    if len(pts) >= 3:
                        draw.polygon(pts, fill=1)
                        total_polys += 1
    return mask, len(bands), total_polys


class TiledPseudoBubbleDataset(Dataset):
    def __init__(
        self,
        items: list[tuple[Path, Image.Image, int, int]],
        tile_size: int,
        augment: bool = False,
        seed: int = 42,
    ):
        self.items = items
        self.tile_size = int(tile_size)
        self.augment = augment
        self.seed = seed

    def __len__(self) -> int:
        return len(self.items)

    def __getitem__(self, i: int):
        path, full_mask, y0, y1 = self.items[i]
        with Image.open(path) as raw:
            im = raw.convert("RGB")
            w = im.size[0]
            tile_im = im.crop((0, y0, w, y1))
        tile_mk = full_mask.crop((0, y0, w, y1))

        tile_im = fit_without_distortion(tile_im, self.tile_size, Image.Resampling.BILINEAR, fill=(128, 128, 128))
        tile_mk = fit_without_distortion(tile_mk, self.tile_size, Image.Resampling.NEAREST, fill=0)

        if self.augment:
            rng = random.Random(random.randint(0, 2**31 - 1) ^ self.seed)
            if rng.random() < 0.5:
                tile_im = tile_im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                tile_mk = tile_mk.transpose(Image.Transpose.FLIP_LEFT_RIGHT)

        arr = np.asarray(tile_im, dtype=np.float32).transpose(2, 0, 1) / 255.0
        target = np.asarray(tile_mk, dtype=np.int64)
        return torch.from_numpy(arr), torch.from_numpy(target)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--images", required=True, help="Directory with page images")
    p.add_argument("--output", default="training/bubble_distill/output")
    p.add_argument("--teacher-weights", default=DEFAULT_TEACHER_URL, help="Local path or HTTPS URL to YOLO teacher .pt")
    p.add_argument("--cache-dir", default="training/bubble_distill/cache")
    p.add_argument("--epochs", type=int, default=30)
    p.add_argument("--size", type=int, default=256)
    p.add_argument("--batch-size", type=int, default=4)
    p.add_argument("--conf", type=float, default=0.25)
    p.add_argument("--teacher-imgsz", type=int, default=1024)
    p.add_argument("--overlap", type=float, default=0.25)
    p.add_argument("--val-ratio", type=float, default=0.2)
    p.add_argument("--seed", type=int, default=42)
    a = p.parse_args()

    if a.size < 16 or a.size % 16:
        raise SystemExit("--size must be positive and divisible by 16")
    if not (0.0 <= a.overlap < 0.75):
        raise SystemExit("--overlap must be in [0.0, 0.75)")
    if not (0.05 <= a.val_ratio <= 0.5):
        raise SystemExit("--val-ratio must be in [0.05, 0.5]")

    random.seed(a.seed)
    np.random.seed(a.seed)
    torch.manual_seed(a.seed)

    img_dir = Path(a.images)
    out_dir = Path(a.output)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = sorted(
        [
            *img_dir.glob("*.jpg"),
            *img_dir.glob("*.jpeg"),
            *img_dir.glob("*.png"),
            *img_dir.glob("*.webp"),
        ]
    )
    if len(paths) < 3:
        raise SystemExit("Provide at least 3 page images")

    teacher_path, teacher_sha = resolve_teacher_path(a.teacher_weights, Path(a.cache_dir))
    teacher = YOLO(str(teacher_path))

    page_records: list[tuple[Path, Image.Image, list[tuple[int, int]]]] = []
    summary = []
    for path in paths:
        mask, band_count, poly_count = build_tiled_pseudo_mask(
            teacher=teacher,
            image_path=path,
            overlap_ratio=a.overlap,
            conf=a.conf,
            teacher_imgsz=a.teacher_imgsz,
        )
        bands = iter_vertical_bands(mask.size[0], mask.size[1], a.overlap)
        page_records.append((path, mask, bands))
        summary.append(
            {
                "image": path.name,
                "size": list(mask.size),
                "bands": band_count,
                "pseudo_bubble_count": poly_count,
            }
        )
    del teacher

    rng = random.Random(a.seed)
    shuffled = list(page_records)
    rng.shuffle(shuffled)
    val_count = max(1, round(len(shuffled) * a.val_ratio))
    if val_count >= len(shuffled):
        val_count = 1
    val_pages = shuffled[:val_count]
    train_pages = shuffled[val_count:]

    def expand_tiles(pages):
        tiles = []
        for path, mask, bands in pages:
            for y0, y1 in bands:
                tiles.append((path, mask, y0, y1))
        return tiles

    train_tiles = expand_tiles(train_pages)
    val_tiles = expand_tiles(val_pages)

    train_loader = DataLoader(
        TiledPseudoBubbleDataset(train_tiles, a.size, augment=True, seed=a.seed),
        batch_size=a.batch_size,
        shuffle=True,
        num_workers=0,
    )
    val_loader = DataLoader(
        TiledPseudoBubbleDataset(val_tiles, a.size, augment=False, seed=a.seed),
        batch_size=a.batch_size,
        shuffle=False,
        num_workers=0,
    )

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = MangaSegNet(num_classes=len(SEG_CLASSES)).to(device)
    bn_modules = [m for m in model.modules() if isinstance(m, nn.BatchNorm2d)]
    opt = torch.optim.AdamW(model.parameters(), lr=5e-4, weight_decay=1e-4)

    # Train only background (0) and speech_bubble (1); classes 2..9 stay neutral until fine-tuning.
    weights = torch.ones(len(SEG_CLASSES), device=device)
    weights[0] = 0.25
    weights[2:] = 0.0
    loss_fn = nn.CrossEntropyLoss(weight=weights)

    ckpt_path = out_dir / "manga-ai-seg-checkpoint.pt"
    best_val = float("inf")
    best_iou = 0.0
    history = []

    print(
        f"Distillation started: train_pages={len(train_pages)} ({len(train_tiles)} tiles), "
        f"val_pages={len(val_pages)} ({len(val_tiles)} tiles), size={a.size}, overlap={a.overlap}, device={device}"
    )

    for epoch in range(1, a.epochs + 1):
        model.train()
        tr_total = 0.0
        tr_n = 0
        for x, y in train_loader:
            x, y = x.to(device), y.to(device)
            use_eval_bn = x.size(0) == 1
            if use_eval_bn:
                for bn in bn_modules:
                    bn.eval()
            opt.zero_grad()
            loss = loss_fn(model(x), y)
            loss.backward()
            opt.step()
            if use_eval_bn:
                for bn in bn_modules:
                    bn.train()
            tr_total += float(loss.item()) * x.size(0)
            tr_n += x.size(0)
        tr_avg = tr_total / max(1, tr_n)

        model.eval()
        va_total = 0.0
        va_n = 0
        va_preds = []
        va_targets = []
        with torch.no_grad():
            for x, y in val_loader:
                x, y = x.to(device), y.to(device)
                logits = model(x)
                va_total += float(loss_fn(logits, y).item()) * x.size(0)
                va_n += x.size(0)
                va_preds.append(logits.cpu())
                va_targets.append(y.cpu())
        va_avg = va_total / max(1, va_n)
        iou_report = (
            compute_multiclass_iou(torch.cat(va_preds, dim=0), torch.cat(va_targets, dim=0), len(SEG_CLASSES))
            if va_preds
            else {"mean_foreground_iou": 0.0, "per_class_iou": {}}
        )
        speech_iou = float(iou_report["per_class_iou"].get("speech_bubble", 0.0))
        history.append(
            {
                "epoch": epoch,
                "train_loss": tr_avg,
                "val_loss": va_avg,
                "val_speech_bubble_iou": speech_iou,
            }
        )
        print(
            f"epoch {epoch} train_loss={tr_avg:.5f} val_loss={va_avg:.5f} speech_iou={speech_iou:.4f}"
        )

        if va_avg < best_val:
            best_val = va_avg
            best_iou = speech_iou
            torch.save(
                {
                    "state_dict": model.state_dict(),
                    "class_labels": SEG_CLASSES,
                    "kind_labels": SEG_CLASSES[1:],
                    "image_size": a.size,
                    "overlap_ratio": a.overlap,
                    "seed": a.seed,
                    "epoch": epoch,
                    "validation_loss": best_val,
                    "validation_speech_bubble_iou": best_iou,
                    "architecture": "MangaSegNet-v1",
                    "transfer": "YOLO11n tiled manga bubble pseudo-mask distillation",
                    "teacher": a.teacher_weights,
                    "teacher_sha256": teacher_sha,
                    "trained_classes": ["background", "speech_bubble"],
                    "train_images": len(train_pages),
                    "val_images": len(val_pages),
                    "note": "Other classes are not trained by this pseudo-label run; fine-tune with train_shared_model.py --init-checkpoint.",
                },
                ckpt_path,
            )

    if not ckpt_path.is_file():
        raise RuntimeError("Distillation finished without saving a valid checkpoint (check for NaN loss).")

    (out_dir / "pseudo-label-summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    (out_dir / "training-report.json").write_text(
        json.dumps(
            {
                "history": history,
                "device": device,
                "teacher": a.teacher_weights,
                "teacher_sha256": teacher_sha,
                "train_images": len(train_pages),
                "val_images": len(val_pages),
                "train_tiles": len(train_tiles),
                "val_tiles": len(val_tiles),
                "overlap_ratio": a.overlap,
                "best_validation_loss": best_val,
                "best_validation_speech_bubble_iou": best_iou,
                "classes_trained": ["background", "speech_bubble"],
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print("Best student checkpoint:", ckpt_path, f"(val_loss={best_val:.5f}, speech_iou={best_iou:.4f})")


if __name__ == "__main__":
    main()
