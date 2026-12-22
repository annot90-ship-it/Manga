# Manga AI training baseline

The first executable foundation of the unified model. This is not a trained checkpoint.

Each JSONL row describes one region on an original page. See schemas/manga-ai-sample.schema.json. Polygon coordinates are normalized to [0,1]. split_group identifies a book/chapter group; groups cannot cross train/validation/test. Supervised OCR uses only transcript.status=confirmed and source.confirmed_by_user=true. Predictions and teacher proposals are never promoted automatically.

Validate:
node scripts/validate-manga-ai-dataset.mjs training/dataset/manifest.jsonl training/dataset

Train (Python 3.10+, PyTorch, NumPy, Pillow; CUDA recommended):
python training/train_shared_model.py --manifest training/dataset/manifest.jsonl --root training/dataset --output training/output

The shared encoder has region-mask, region-kind, Russian CTC text, speaker and person heads. It is a compact baseline, not production quality. The trainer requires at least three independent split_group values and evaluates validation only; held-out test evaluation and ONNX export are separate required gates.

Current repository audit found no ready labeled dataset. Do not fabricate labels from OCR predictions. The application remains on its current production OCR until a checkpoint passes test-set and regression evaluation.
