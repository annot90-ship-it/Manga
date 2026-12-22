import unittest
from unittest.mock import patch

import numpy as np
import torch

from training.train_shared_model import MangaNet
from training.export_onnx_and_check_parity import ExportOutputs


class MangaAIOnnxExportContractTests(unittest.TestCase):
    def test_export_wrapper_returns_stable_named_output_shapes(self):
        model = MangaNet(2, 3).eval()
        wrapped = ExportOutputs(model).eval()
        with torch.no_grad():
            outputs = wrapped(torch.zeros((2, 3, 256, 256)))
        self.assertEqual(len(outputs), 5)
        mask, kind, text, speaker, person = outputs
        self.assertEqual(tuple(mask.shape), (2, 1, 256, 256))
        self.assertEqual(tuple(kind.shape), (2, 7))
        self.assertEqual(tuple(text.shape[1:]), (2, len(model.text.bias)))
        self.assertEqual(tuple(speaker.shape), (2, 2))
        self.assertEqual(tuple(person.shape), (2, 3))

    def test_export_wrapper_has_no_dict_output(self):
        wrapped = ExportOutputs(MangaNet(1, 1).eval()).eval()
        with torch.no_grad():
            outputs = wrapped(torch.zeros((1, 3, 256, 256)))
        self.assertTrue(all(isinstance(value, torch.Tensor) for value in outputs))


if __name__ == "__main__":
    unittest.main()
