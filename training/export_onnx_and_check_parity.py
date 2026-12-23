#!/usr/bin/env python3
"""Export MangaNet-shared-v1 or MangaSegNet-v1 checkpoint to ONNX and verify runtime parity."""
import argparse
import inspect
import json
from pathlib import Path
import numpy as np
import torch
import onnx
import onnxruntime as ort

try:
    from train_shared_model import CHARS, KINDS, SEG_CLASSES, MangaNet, MangaSegNet
except ModuleNotFoundError:
    from training.train_shared_model import CHARS, KINDS, SEG_CLASSES, MangaNet, MangaSegNet


class ExportOutputs(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, image):
        result = self.model(image)
        return result["mask"], result["kind"], result["text"], result["speaker"], result["person"]


class ExportSegOutputs(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, image):
        return self.model(image)


def _export_onnx_legacy(model, sample, output_path: Path, **kwargs):
    if "dynamo" in inspect.signature(torch.onnx.export).parameters:
        kwargs.setdefault("dynamo", False)
    torch.onnx.export(model, sample, str(output_path), **kwargs)


def _export_segmentation(checkpoint, checkpoint_path: Path, output_path: Path, atol: float, rtol: float):
    required = {"state_dict", "class_labels", "kind_labels", "image_size", "architecture"}
    missing = sorted(required - set(checkpoint))
    if missing:
        raise ValueError(f"Segmentation checkpoint missing required metadata: {missing}")
    if checkpoint["class_labels"] != SEG_CLASSES:
        raise ValueError("Checkpoint segmentation class labels do not match MangaSegNet contract")
    if checkpoint["kind_labels"] != KINDS:
        raise ValueError("Checkpoint region-kind labels do not match MangaSegNet contract")
    image_size = int(checkpoint["image_size"])
    if image_size < 16 or image_size % 16:
        raise ValueError(f"image_size must be positive and divisible by 16, got {image_size}")

    model = MangaSegNet(num_classes=len(SEG_CLASSES))
    model.load_state_dict(checkpoint["state_dict"], strict=True)
    model.eval()
    wrapped = ExportSegOutputs(model).eval()
    sample = torch.zeros((1, 3, image_size, image_size), dtype=torch.float32)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    _export_onnx_legacy(
        wrapped,
        sample,
        output_path,
        input_names=["image"],
        output_names=["logits"],
        opset_version=17,
        do_constant_folding=True,
        dynamic_axes={"image": {0: "batch"}, "logits": {0: "batch"}},
    )
    graph = onnx.load(str(output_path))
    onnx.checker.check_model(graph)
    session = ort.InferenceSession(str(output_path), providers=["CPUExecutionProvider"])
    test_inputs = [
        np.zeros((1, 3, image_size, image_size), dtype=np.float32),
        np.random.default_rng(11).random((2, 3, image_size, image_size), dtype=np.float32),
    ]
    worst_abs = 0.0
    worst_rel = 0.0
    comparisons = 0
    with torch.no_grad():
        for input_array in test_inputs:
            ref = wrapped(torch.from_numpy(input_array)).detach().cpu().numpy()
            out = session.run(["logits"], {"image": input_array})[0]
            if ref.shape != out.shape:
                raise RuntimeError(f"Output shape mismatch: PyTorch {ref.shape}, ONNX {out.shape}")
            diff = np.abs(ref - out)
            worst_abs = max(worst_abs, float(diff.max(initial=0)))
            denom = np.maximum(np.abs(ref), 1e-8)
            worst_rel = max(worst_rel, float((diff / denom).max(initial=0)))
            if not np.allclose(ref, out, atol=atol, rtol=rtol):
                raise RuntimeError(f"ONNX segmentation parity failed: max abs diff {diff.max()}")
            comparisons += 1

    report = {
        "architecture": "MangaSegNet-v1",
        "checkpoint": str(checkpoint_path),
        "onnx": str(output_path),
        "onnx_opset": 17,
        "runtime": "onnxruntime CPUExecutionProvider",
        "image_size": image_size,
        "class_labels": SEG_CLASSES,
        "test_batches": [1, 2],
        "output_names": ["logits"],
        "output_comparisons": comparisons,
        "max_absolute_difference": worst_abs,
        "max_relative_difference": worst_rel,
        "atol": atol,
        "rtol": rtol,
        "status": "PARITY_PASSED",
        "production_ready": False,
        "note": "Export/parity only. Real segmentation accuracy requires confirmed multi-group training data and held-out IoU evaluation.",
    }
    report_path = output_path.with_suffix(".parity.json")
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument("--output", default="training/output/manga-ai-model.onnx")
    parser.add_argument("--parity-atol", type=float, default=1e-4)
    parser.add_argument("--parity-rtol", type=float, default=1e-3)
    args = parser.parse_args()

    checkpoint_path = Path(args.checkpoint)
    output_path = Path(args.output)
    checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=False)

    arch = checkpoint.get("architecture")
    if arch == "MangaSegNet-v1":
        _export_segmentation(checkpoint, checkpoint_path, output_path, args.parity_atol, args.parity_rtol)
        return

    required = {"state_dict", "speaker_ids", "person_ids", "image_size", "kind_labels", "alphabet", "architecture"}
    missing = sorted(required - set(checkpoint))
    if missing:
        raise ValueError(f"Checkpoint missing required metadata: {missing}")
    if checkpoint["kind_labels"] != KINDS:
        raise ValueError("Checkpoint region-kind labels do not match MangaNet output contract")
    if checkpoint["alphabet"] != CHARS:
        raise ValueError("Checkpoint CTC alphabet does not match exporter/model decoder alphabet")
    if checkpoint["architecture"] != "MangaNet-shared-v1":
        raise ValueError(f"Unsupported checkpoint architecture: {checkpoint['architecture']}")
    image_size = int(checkpoint["image_size"])
    if image_size < 16 or image_size % 16:
        raise ValueError(f"image_size must be positive and divisible by 16, got {image_size}")
    model = MangaNet(len(checkpoint["speaker_ids"]), len(checkpoint["person_ids"]))
    model.load_state_dict(checkpoint["state_dict"], strict=True)
    model.eval()
    wrapped = ExportOutputs(model).eval()
    sample = torch.zeros((1, 3, image_size, image_size), dtype=torch.float32)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    _export_onnx_legacy(
        wrapped,
        sample,
        output_path,
        input_names=["image"],
        output_names=["mask", "kind", "text", "speaker", "person"],
        opset_version=17,
        do_constant_folding=True,
        dynamic_axes={
            "image": {0: "batch"},
            "mask": {0: "batch"},
            "kind": {0: "batch"},
            "text": {1: "batch"},
            "speaker": {0: "batch"},
            "person": {0: "batch"},
        },
    )
    graph = onnx.load(str(output_path))
    onnx.checker.check_model(graph)
    session = ort.InferenceSession(str(output_path), providers=["CPUExecutionProvider"])
    test_inputs = [
        np.zeros((1, 3, image_size, image_size), dtype=np.float32),
        np.random.default_rng(7).random((2, 3, image_size, image_size), dtype=np.float32),
    ]
    output_names = ["mask", "kind", "text", "speaker", "person"]
    worst_abs = 0.0
    worst_rel = 0.0
    comparisons = 0
    with torch.no_grad():
        for input_array in test_inputs:
            torch_outputs = wrapped(torch.from_numpy(input_array))
            onnx_outputs = session.run(output_names, {"image": input_array})
            for torch_output, onnx_output in zip(torch_outputs, onnx_outputs):
                reference = torch_output.detach().cpu().numpy()
                if reference.shape != onnx_output.shape:
                    raise RuntimeError(f"Output shape mismatch: PyTorch {reference.shape}, ONNX {onnx_output.shape}")
                difference = np.abs(reference - onnx_output)
                worst_abs = max(worst_abs, float(difference.max(initial=0)))
                denominator = np.maximum(np.abs(reference), 1e-8)
                worst_rel = max(worst_rel, float((difference / denominator).max(initial=0)))
                if not np.allclose(reference, onnx_output, atol=args.parity_atol, rtol=args.parity_rtol):
                    raise RuntimeError(f"ONNX parity failed for output {comparisons}: max abs diff {difference.max()}")
                comparisons += 1

    report = {
        "architecture": "MangaNet-shared-v1",
        "checkpoint": str(checkpoint_path),
        "onnx": str(output_path),
        "onnx_opset": 17,
        "runtime": "onnxruntime CPUExecutionProvider",
        "test_batches": [1, 2],
        "output_names": output_names,
        "output_comparisons": comparisons,
        "max_absolute_difference": worst_abs,
        "max_relative_difference": worst_rel,
        "atol": args.parity_atol,
        "rtol": args.parity_rtol,
        "status": "PARITY_PASSED",
        "production_ready": False,
        "note": "Export/parity only. Does not establish OCR quality or authorize application integration without confirmed annotations and held-out quality gates.",
    }
    report_path = output_path.with_suffix(".parity.json")
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
