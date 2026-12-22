#!/usr/bin/env python3
"""Export the MangaNet baseline checkpoint to ONNX and verify runtime parity."""
import argparse
import json
from pathlib import Path
import numpy as np
import torch
import onnx
import onnxruntime as ort

try:
    from train_shared_model import MangaNet
except ModuleNotFoundError:
    from training.train_shared_model import MangaNet


class ExportOutputs(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, image):
        result = self.model(image)
        return result["mask"], result["kind"], result["text"], result["speaker"], result["person"]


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
    required = {"state_dict", "speaker_ids", "person_ids", "image_size", "kind_labels", "alphabet", "architecture"}
    missing = sorted(required - set(checkpoint))
    if missing:
        raise ValueError(f"Checkpoint missing required metadata: {missing}")
    if checkpoint["kind_labels"] != [
        "speech_bubble", "spiky_bubble", "narrator_panel", "system_panel", "free_text", "face", "unknown"
    ]:
        raise ValueError("Checkpoint region-kind labels do not match MangaNet output contract")
    from train_shared_model import CHARS, KINDS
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

    torch.onnx.export(
        wrapped,
        sample,
        str(output_path),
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
