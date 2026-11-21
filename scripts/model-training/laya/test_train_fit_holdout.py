#!/usr/bin/env python3
"""Contract tests: training-only threshold fitting, unmodified holdout, serving temperature."""
from __future__ import annotations
import importlib.util
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
import torch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import calibration_diagnostic as cd

spec = importlib.util.spec_from_file_location("laya_training_holdout_tests", HERE / "train_and_evaluate.py")
assert spec and spec.loader
trainer = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = trainer
spec.loader.exec_module(trainer)


class TrainFitHoldoutTests(unittest.TestCase):
    def test_dev_labels_cannot_influence_fitted_train_threshold(self):
        train_scores = [0.05, 0.11, 0.40, 0.42, 0.47, 0.51]
        train_labels = [0, 0, 0, 1, 1, 1]
        dev_scores = [0.31, 0.30, 0.25, 0.18]
        left = cd.fit_threshold_on_train_only(train_scores, train_labels, dev_scores, [1, 1, 0, 0])
        right = cd.fit_threshold_on_train_only(train_scores, train_labels, dev_scores, [0, 0, 1, 1])
        self.assertEqual(left["fittedThreshold"], right["fittedThreshold"])
        self.assertEqual(left["trainAtFittedThreshold"], right["trainAtFittedThreshold"])
        self.assertTrue(left["devLabelsNotUsedForFit"])
        self.assertTrue(left["notReleaseCalibrated"])

    def test_train_threshold_can_fail_holdout_without_hidden_retuning(self):
        # Training positives are higher; holdout positives shift below train threshold.
        train_scores = [0.10, 0.20, 0.65, 0.70]
        train_labels = [0, 0, 1, 1]
        result = cd.fit_threshold_on_train_only(train_scores, train_labels,
                                               [0.48, 0.49, 0.1, 0.12], [1, 1, 0, 0])
        self.assertEqual(result["trainAtFittedThreshold"]["recall"], 1.0)
        self.assertEqual(result["devAtTrainFittedThreshold"]["recall"], 0.0)
        self.assertEqual(result["devAtDefaultThreshold"]["recall"], 0.0)

    def test_train_and_dev_must_both_contain_classes(self):
        with self.assertRaises(ValueError):
            cd.fit_threshold_on_train_only([0.3, 0.4], [0, 0], [0.2, 0.5], [0, 1])
        with self.assertRaises(ValueError):
            cd.fit_threshold_on_train_only([0.3, 0.4], [0, 1], [0.2, 0.5], [1, 1])

    def test_serving_temperature_bucket_exact(self):
        agent = SimpleNamespace(temperature=[2., 3., 6.], temperature_by_options={"noul:2": 4.})
        self.assertEqual(trainer.serving_temperature(agent, {"type": "noul"}, 2), 4.)
        self.assertEqual(trainer.serving_temperature(agent, {"type": "choice"}, 6), 2.)
        agent.temperature_by_options["noul:2"] = 0.000001
        self.assertEqual(trainer.serving_temperature(agent, {"type": "noul"}, 2), 0.001)

    def test_binary_probability_matches_inference_scaled_logits(self):
        mock_model = Mock()
        mock_model.eval.return_value = None
        agent = SimpleNamespace(
            model=mock_model, temperature=[1., 1., 2.],
            temperature_by_options={"noul:2": 3.},
        )
        rows = [{"labels": {"isCredentialLeak": 1}}, {"labels": {"isCredentialLeak": 0}}]
        dummy_batch = {"label": torch.tensor([1, 0])}
        logits = torch.tensor([[0., 3.], [3., 0.]])
        with patch.object(trainer, "make_batch", return_value=dummy_batch), patch.object(
            trainer, "forward", return_value=logits
        ) as fwd:
            scores, truth = trainer.binary_probabilities(
                agent, {"type": "noul"}, rows, "isCredentialLeak", batch_size=2
            )
        self.assertEqual(truth, [1, 0])
        self.assertAlmostEqual(scores[0], torch.sigmoid(torch.tensor(1.)).item(), places=5)
        self.assertAlmostEqual(scores[1], torch.sigmoid(torch.tensor(-1.)).item(), places=5)
        fwd.assert_called_once()

    def test_invalid_batch_size_fails_closed(self):
        with self.assertRaises(ValueError):
            trainer.binary_probabilities(SimpleNamespace(), {"type": "noul"}, [], "x", 0)
        with self.assertRaises(ValueError):
            trainer.binary_probabilities(SimpleNamespace(), {"type": "choice"}, [], "x", 2)


if __name__ == "__main__":
    unittest.main()
