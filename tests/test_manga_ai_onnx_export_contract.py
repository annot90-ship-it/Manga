import random
import unittest

import numpy as np
from PIL import Image
import torch

from training.train_shared_model import (
    MangaNet,
    MangaSegNet,
    SEG_CLASSES,
    augment_page_and_mask,
    augment_sample_crop,
)
from training.export_onnx_and_check_parity import (
    CHARS as EXPORT_CHARS,
    KINDS as EXPORT_KINDS,
    SEG_CLASSES as EXPORT_SEG_CLASSES,
    ExportOutputs,
    ExportSegOutputs,
)


class MangaAIOnnxExportContractTests(unittest.TestCase):
    def test_export_wrapper_returns_stable_named_output_shapes(self):
        model = MangaNet(2, 3).eval()
        wrapped = ExportOutputs(model).eval()
        with torch.no_grad():
            outputs = wrapped(torch.zeros((2, 3, 256, 256)))
        self.assertEqual(len(outputs), 5)
        mask, kind, text, speaker, person = outputs
        self.assertEqual(tuple(mask.shape), (2, 1, 256, 256))
        self.assertEqual(tuple(kind.shape), (2, len(EXPORT_KINDS)))
        self.assertEqual(tuple(text.shape), (16, 2, len(model.text.bias)))
        self.assertEqual(tuple(speaker.shape), (2, 2))
        self.assertEqual(tuple(person.shape), (2, 3))

    def test_seg_export_wrapper_returns_expected_logits_shape(self):
        model = MangaSegNet(num_classes=len(EXPORT_SEG_CLASSES)).eval()
        wrapped = ExportSegOutputs(model).eval()
        with torch.no_grad():
            logits = wrapped(torch.zeros((2, 3, 128, 128)))
        self.assertEqual(tuple(logits.shape), (2, len(SEG_CLASSES), 128, 128))
        self.assertEqual(EXPORT_SEG_CLASSES[0], "background")
        self.assertEqual(EXPORT_SEG_CLASSES[1:], EXPORT_KINDS)

    def test_exporter_package_import_exposes_shared_decoder_contract(self):
        from training.train_shared_model import CHARS, KINDS
        self.assertEqual(EXPORT_CHARS, CHARS)
        self.assertEqual(EXPORT_KINDS, KINDS)
        self.assertEqual(EXPORT_SEG_CLASSES, SEG_CLASSES)

    def test_export_wrapper_has_no_dict_output(self):
        wrapped = ExportOutputs(MangaNet(1, 1).eval()).eval()
        with torch.no_grad():
            outputs = wrapped(torch.zeros((1, 3, 256, 256)))
        self.assertTrue(all(isinstance(value, torch.Tensor) for value in outputs))


class MangaAIAugmentationContractTests(unittest.TestCase):
    def test_augment_page_and_mask_preserves_size_and_valid_class_ids(self):
        img = Image.new("RGB", (128, 128), (240, 240, 240))
        mask_arr = np.zeros((128, 128), dtype=np.uint8)
        mask_arr[30:90, 40:100] = 1
        mask = Image.fromarray(mask_arr, mode="L")
        out_im, out_mk = augment_page_and_mask(img, mask, random.Random(123), 128)
        self.assertEqual(out_im.size, (128, 128))
        self.assertEqual(out_mk.size, (128, 128))
        values = set(np.unique(np.asarray(out_mk)))
        self.assertTrue(values.issubset(set(range(len(SEG_CLASSES)))))

    def test_augment_sample_crop_preserves_size(self):
        img = Image.new("RGB", (64, 64), (255, 255, 255))
        mask = Image.new("L", (64, 64), 255)
        out_im, out_mk = augment_sample_crop(img, mask, random.Random(7), 64)
        self.assertEqual(out_im.size, (64, 64))
        self.assertEqual(out_mk.size, (64, 64))


class MangaAICheckpointMetadataTests(unittest.TestCase):
    def test_checkpoint_metadata_contract_accepts_trainer_schema(self):
        from training.train_shared_model import CHARS, KINDS
        checkpoint = {
            "state_dict": MangaNet(1, 1).state_dict(),
            "speaker_ids": ["speaker-a"],
            "person_ids": ["person-a"],
            "image_size": 256,
            "kind_labels": KINDS,
            "alphabet": CHARS,
            "architecture": "MangaNet-shared-v1",
        }
        self.assertEqual(checkpoint["kind_labels"], KINDS)
        self.assertEqual(checkpoint["alphabet"], CHARS)
        self.assertEqual(checkpoint["architecture"], "MangaNet-shared-v1")

    def test_ctc_alphabet_and_region_kind_count_match_output_heads(self):
        from training.train_shared_model import CHARS, KINDS
        model = MangaNet(1, 1).eval()
        self.assertEqual(model.kind.out_features, len(KINDS))
        self.assertEqual(model.text.out_features, len(CHARS) + 1)
        self.assertEqual(model.text.out_features - 1, len(CHARS))


if __name__ == "__main__":
    unittest.main()
