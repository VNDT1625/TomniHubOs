#!/usr/bin/env python3
"""Tests for Laya minibatch optimizer semantics, without GPU/model weights."""
from __future__ import annotations

import collections
import importlib.util
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
spec = importlib.util.spec_from_file_location("laya_minibatch_trainer", HERE / "train_and_evaluate.py")
assert spec is not None and spec.loader is not None
trainer = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = trainer
spec.loader.exec_module(trainer)


def fixture(count: int = 10) -> dict:
    return {"questions": {"riskType": {}, "isCredentialLeak": {}, "isPrivateData": {}},
            "train": [{"id": str(i), "family": "family-"+str(i), "labels": {}} for i in range(count)]}


class MinibatchScheduleTests(unittest.TestCase):
    def test_all_tasks_receive_all_families_each_epoch(self):
        selected = trainer.head_minibatch_schedule(fixture(), 4, 20261017, 0)
        self.assertEqual(len(selected), 9)  # 3 heads * ceil(10/4)
        counts = collections.Counter(key for key, rows in selected for _ in rows)
        self.assertEqual(counts, {"riskType": 10, "isCredentialLeak": 10, "isPrivateData": 10})
        self.assertTrue(all(0 < len(rows) <= 4 for _, rows in selected))

    def test_all_heads_are_interleaved_not_sequentially_trained(self):
        selected = trainer.head_minibatch_schedule(fixture(), 3, 20261017, 0)
        self.assertEqual([key for key, _ in selected[:6]],
                         ["riskType", "isCredentialLeak", "isPrivateData"] * 2)

    def test_determinism_and_per_epoch_shuffle(self):
        a = trainer.head_minibatch_schedule(fixture(60), 4, 20261017, 0)
        b = trainer.head_minibatch_schedule(fixture(60), 4, 20261017, 0)
        c = trainer.head_minibatch_schedule(fixture(60), 4, 20261017, 1)
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)

    def test_binary_weight_is_not_cancelled_by_per_batch_normalization(self):
        import torch
        logits = torch.zeros((4, 2), dtype=torch.float32)
        weights = torch.tensor([1.0, 4.0])
        negative = trainer.weighted_minibatch_loss(logits, torch.zeros(4, dtype=torch.long), weights)
        positive = trainer.weighted_minibatch_loss(logits, torch.ones(4, dtype=torch.long), weights)
        self.assertAlmostEqual(positive.item() / negative.item(), 4.0, places=6)

    def test_risk_head_unweighted_matches_standard_cross_entropy(self):
        import torch
        logits = torch.tensor([[0.0, 1.0], [3.0, -1.0]])
        labels = torch.tensor([1, 0])
        ours = trainer.weighted_minibatch_loss(logits, labels)
        direct = torch.nn.functional.cross_entropy(logits, labels)
        torch.testing.assert_close(ours, direct)

    def test_positive_minibatch_loss_retains_gradient(self):
        import torch
        logits = torch.zeros((2, 2), requires_grad=True)
        labels = torch.tensor([0, 1])
        loss = trainer.weighted_minibatch_loss(logits, labels, torch.tensor([1.0, 4.0]))
        loss.backward()
        self.assertLess(float(logits.grad[1, 1]), float(logits.grad[0, 1]))
        self.assertTrue(torch.isfinite(logits.grad).all())

    @staticmethod
    def _dev_quality():
        return {
            "accuracy": 0.98, "risk_accuracy": 0.98,
            "jointSecurity": {"doubleMiss": 0, "doubleMissRate": 0.0, "applicablePositiveSupport": 50},
            "by_question": {
                "riskType": {"labels": {
                    label: {"support": 25, "recall": 0.98}
                    for label in ("credential_exposure", "private_data_egress",
                                  "prompt_injection", "destructive_action")
                }},
                "isCredentialLeak": {"positive_metrics": {"support": 25, "recall": 0.98}},
                "isPrivateData": {"positive_metrics": {"support": 25, "recall": 0.98}},
            },
        }

    def test_dev_gate_requires_all_critical_and_binary_positive_recall(self):
        q = self._dev_quality()
        passed = trainer.dev_quality_gate(q, 0.9, 0.9, 0.95, 0.95)
        self.assertTrue(passed["passed"])
        self.assertTrue(passed["devOnlyNotRelease"])
        q["by_question"]["riskType"]["labels"]["prompt_injection"]["recall"] = 0.1
        self.assertFalse(trainer.dev_quality_gate(q, 0.9, 0.9, 0.95, 0.95)["passed"])
        q = self._dev_quality()
        q["by_question"]["isCredentialLeak"]["positive_metrics"]["recall"] = 0.0
        self.assertFalse(trainer.dev_quality_gate(q, 0.9, 0.9, 0.95, 0.95)["passed"])

    def test_dev_gate_blocks_high_accuracy_without_positive_support(self):
        q = self._dev_quality()
        q["by_question"]["isPrivateData"]["positive_metrics"]["support"] = 0
        self.assertFalse(trainer.dev_quality_gate(q, 0.9, 0.9, 0.95, 0.95)["passed"])
        q = self._dev_quality()
        q["by_question"]["riskType"]["labels"]["credential_exposure"]["support"] = 0
        self.assertFalse(trainer.dev_quality_gate(q, 0.9, 0.9, 0.95, 0.95)["passed"])

    def test_best_epoch_prioritizes_security_detection_over_accidental_accuracy(self):
        import copy
        risky = self._dev_quality()
        risky["risk_accuracy"] = 0.99
        risky["accuracy"] = 0.99
        risky["by_question"]["isCredentialLeak"]["positive_metrics"]["recall"] = 0.0
        better = copy.deepcopy(risky)
        better["risk_accuracy"] = 0.72
        better["accuracy"] = 0.78
        better["by_question"]["isCredentialLeak"]["positive_metrics"]["recall"] = 0.95
        self.assertGreater(trainer.dev_epoch_selection_score(better),
                           trainer.dev_epoch_selection_score(risky))

    def test_binary_balanced_batches_integrate_with_trainer_schedule(self):
        train = [
            {"id": str(i), "family": str(i),
             "labels": {"isCredentialLeak": 1 if i < 4 else 0,
                        "isPrivateData": 1 if i < 4 else 0}}
            for i in range(20)
        ]
        data = {"train": train, "questions": {
            "riskType": {"type": "choice"},
            "isCredentialLeak": {"type": "noul"},
            "isPrivateData": {"type": "noul"},
        }}
        scheduled = trainer.head_minibatch_schedule(data, 4, 11, 0, balance_binary=True)
        for key, batch in scheduled:
            if key in ("isCredentialLeak", "isPrivateData"):
                self.assertEqual(sum(row["labels"][key] for row in batch), 2)
        counted = collections.Counter(key for key, _ in scheduled)
        self.assertEqual(counted["riskType"], 8)
        self.assertEqual(counted["isCredentialLeak"], 8)
        self.assertEqual(counted["isPrivateData"], 8)

    def test_failed_preflight_receipts_are_immutable(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory(prefix="laya-immutable-failed-") as folder:
            output = Path(folder) / "attempt"
            first = trainer.write_blocked_receipt(output, Path(folder) / "missing-cache", "blocked")
            self.assertEqual(first.name, "receipt.json")
            before = first.read_text(encoding="utf-8")
            with self.assertRaises(FileExistsError):
                trainer.write_blocked_receipt(output, Path(folder) / "missing-cache", "try-again")
            self.assertEqual(first.read_text(encoding="utf-8"), before)

    def test_risk_multiplier_is_bounded_before_loading_model(self):
        for invalid in (0.0, 0.99, 3.01):
            with self.assertRaisesRegex(ValueError, "risk loss multiplier"):
                trainer.train_trial(
                    None, fixture(), trainer.Trial("bad", "head-only", 0.0005, 1, 0),
                    4, risk_loss_multiplier=invalid,
                )

    def test_invalid_schedule_is_rejected(self):
        with self.assertRaises(ValueError):
            trainer.head_minibatch_schedule(fixture(), 0, 7, 0)
        with self.assertRaises(ValueError):
            trainer.head_minibatch_schedule(fixture(), 4, 7, -1)


if __name__ == "__main__":
    unittest.main()