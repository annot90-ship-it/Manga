import unittest

from training.train_shared_model import build_label_maps


class MangaAITrainingSplitTests(unittest.TestCase):
    def test_speaker_and_person_classes_are_built_from_training_rows_only(self):
        train_rows = [
            {
                "speaker": {"id": "speaker-train", "status": "confirmed"},
                "person": {"id": "person-train", "status": "confirmed"},
            },
            {
                "speaker": {"id": "speaker-train", "status": "confirmed"},
                "person": {"id": "person-train", "status": "confirmed"},
            },
        ]
        validation_and_test_rows = [
            {
                "speaker": {"id": "speaker-held-out", "status": "confirmed"},
                "person": {"id": "person-held-out", "status": "confirmed"},
            }
        ]

        speaker_ids, person_ids = build_label_maps(train_rows)

        self.assertEqual(speaker_ids, ["speaker-train"])
        self.assertEqual(person_ids, ["person-train"])
        self.assertNotIn(validation_and_test_rows[0]["speaker"]["id"], speaker_ids)
        self.assertNotIn(validation_and_test_rows[0]["person"]["id"], person_ids)

    def test_unconfirmed_identity_labels_are_not_added(self):
        rows = [
            {
                "speaker": {"id": "speaker-review", "status": "needs_review"},
                "person": {"id": "person-review", "status": "needs_review"},
            }
        ]
        self.assertEqual(build_label_maps(rows), ([], []))


if __name__ == "__main__":
    unittest.main()
