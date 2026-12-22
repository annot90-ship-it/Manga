"""Held-out evaluation metrics for MangaNet, independent of the training loop."""
import re
import numpy as np


def normalize_text(value):
    return re.sub(r"\s+", " ", str(value).lower()).strip()


def edit_distance(reference, hypothesis):
    """Levenshtein distance over Unicode characters."""
    if len(reference) < len(hypothesis):
        reference, hypothesis = hypothesis, reference
    previous = list(range(len(hypothesis) + 1))
    for i, left in enumerate(reference, 1):
        current = [i]
        for j, right in enumerate(hypothesis, 1):
            current.append(min(current[-1] + 1, previous[j] + 1, previous[j - 1] + (left != right)))
        previous = current
    return previous[-1]


def character_error_counts(reference, hypothesis):
    reference = normalize_text(reference)
    hypothesis = normalize_text(hypothesis)
    if not reference:
        return (0 if not hypothesis else len(hypothesis)), 0
    return edit_distance(reference, hypothesis), len(reference)


def character_error_rate(reference, hypothesis):
    errors, characters = character_error_counts(reference, hypothesis)
    if not characters:
        return 0.0 if not errors else 1.0
    return errors / characters


def greedy_ctc_decode(logits, alphabet):
    """Decode one sample from [time, classes] argmax indices; class 0 is blank."""
    indices = logits.argmax(dim=-1).detach().cpu().tolist()
    output = []
    previous = None
    for index in indices:
        if index < 0 or index > len(alphabet):
            raise ValueError(
                f"CTC decoder class index {index} is outside blank+alphabet range 0..{len(alphabet)}"
            )
        if index != previous and index != 0:
            output.append(alphabet[index - 1])
        previous = index
    return "".join(output)


def binary_mask_iou(prediction, target, threshold=0.5):
    """Compute IoU for a single prediction/target mask; accepts tensor or array-like."""
    if hasattr(prediction, "detach"):
        prediction = prediction.detach().cpu().numpy()
    if hasattr(target, "detach"):
        target = target.detach().cpu().numpy()
    prediction = np.asarray(prediction)
    target = np.asarray(target)
    predicted = prediction >= threshold
    expected = target >= threshold
    intersection = int((predicted & expected).sum())
    union = int((predicted | expected).sum())
    return intersection / union if union else 1.0


def accuracy(predictions, targets):
    """Return (correct, labeled_count); unknown labels should be filtered by caller."""
    predictions = list(predictions)
    targets = list(targets)
    if len(predictions) != len(targets):
        raise ValueError("predictions and targets must have equal length")
    return sum(int(p == t) for p, t in zip(predictions, targets)), len(targets)
