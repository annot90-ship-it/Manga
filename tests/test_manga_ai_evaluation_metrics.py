import unittest

from training.evaluation_metrics import accuracy, binary_mask_iou, character_error_counts, character_error_rate, edit_distance, greedy_ctc_decode, normalize_text
from training.train_shared_model import encode_transcript, validate_ctc_lengths, CHAR, collate


class MangaAIEvaluationMetricsTests(unittest.TestCase):
    def test_unicode_character_edit_distance(self):
        self.assertEqual(edit_distance("кот", "кит"), 1)
        self.assertEqual(character_error_rate("Привет, мир!", "привет мир"), 1 / 6)

    def test_cer_counts_support_corpus_weighting(self):
        errors_a, chars_a = character_error_counts("а", "б")
        errors_b, chars_b = character_error_counts("длинная строка", "длинная строка")
        self.assertEqual((errors_a + errors_b) / (chars_a + chars_b), 1 / 15)

    def test_text_normalization_and_empty_reference(self):
        self.assertEqual(normalize_text("  ДВЕ   строки\n текста "), "две строки текста")
        self.assertEqual(character_error_rate("", ""), 0.0)
        self.assertEqual(character_error_rate("", "лишнее"), 1.0)

    def test_ctc_greedy_removes_blanks_and_repeated_runs(self):
        import torch
        # blank, а, а, blank, а, б, б -> "ааб"
        indices = torch.tensor([0, 1, 1, 0, 1, 2, 2])
        logits = torch.nn.functional.one_hot(indices, num_classes=3).float()
        self.assertEqual(greedy_ctc_decode(logits, ["а", "б"]), "ааб")

    def test_ctc_decoder_rejects_class_index_outside_alphabet(self):
        import torch
        logits = torch.nn.functional.one_hot(torch.tensor([3]), num_classes=4).float()
        with self.assertRaisesRegex(ValueError, "outside blank\+alphabet range"):
            greedy_ctc_decode(logits, ["а", "б"])

    def test_mask_iou_converts_training_logits_to_probabilities_before_thresholding(self):
        import torch
        logits = torch.tensor([-0.1, 0.1]).reshape(1, 1, 2)
        target = torch.tensor([[[0.0, 1.0]]])
        self.assertEqual(binary_mask_iou(torch.sigmoid(logits), target), 1.0)

    def test_mask_iou_handles_overlap_and_empty_union(self):
        self.assertEqual(binary_mask_iou([[1, 0], [1, 0]], [[1, 1], [0, 0]]), 1 / 3)
        self.assertEqual(binary_mask_iou([[0, 0]], [[0, 0]]), 1.0)

    def test_training_collate_preserves_sample_ids_for_ctc_errors(self):
        import torch
        batch = [(torch.zeros(3, 4, 4), torch.zeros(1, 4, 4), torch.tensor(0), torch.tensor([1, 2]), torch.tensor(0), torch.tensor(0), "page-a-region-1"), (torch.zeros(3, 4, 4), torch.zeros(1, 4, 4), torch.tensor(0), torch.tensor([1]), torch.tensor(0), torch.tensor(0), "page-b-region-2")]
        result = collate(batch)
        self.assertEqual(result[-1], ["page-a-region-1", "page-b-region-2"])

    def test_ctc_length_validation_rejects_impossible_targets(self):
        validate_ctc_lengths([4, 12], 16, ["short", "long"])
        with self.assertRaisesRegex(ValueError, "sample-too-long"):
            validate_ctc_lengths([17], 16, ["sample-too-long"])

    def test_ctc_length_validation_counts_required_blanks_between_repeated_labels(self):
        validate_ctc_lengths([3], 4, ["repeated-valid"], [1, 1, 2])
        with self.assertRaisesRegex(ValueError, "repeated-too-long"):
            validate_ctc_lengths([3], 4, ["repeated-too-long"], [1, 1, 1])

    def test_transcript_encoding_rejects_silent_character_loss(self):
        encoded = encode_transcript("Ёж, кот!", "sample-ru")
        self.assertEqual("".join(next(key for key, value in CHAR.items() if value == index) for index in encoded), "ёж, кот!")
        with self.assertRaisesRegex(ValueError, "sample-latin"):
            encode_transcript("hello", "sample-latin")

    def test_accuracy_reports_count_and_correct(self):
        self.assertEqual(accuracy([1, 2, 2], [1, 1, 2]), (2, 3))
        with self.assertRaises(ValueError):
            accuracy([1], [1, 2])


if __name__ == "__main__":
    unittest.main()
