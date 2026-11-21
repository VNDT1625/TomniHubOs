#!/usr/bin/env python3
"""Three-head disagreement checks: no personal data, no unreviewed labels."""
from __future__ import annotations
import importlib.util
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from joint_security_diagnostic import summarize_joint_security as analyze

spec = importlib.util.spec_from_file_location("laya_joint_gate_under_test", HERE / "train_and_evaluate.py")
assert spec and spec.loader
trainer = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = trainer
spec.loader.exec_module(trainer)


def make_rows():
    return {
        "riskType": [
            "credential_exposure", "credential_exposure",
            "private_data_egress", "private_data_egress", "none"
        ],
        "isCredentialLeak": [1, 1, 0, 0, 0],
        "isPrivateData": [0, 0, 1, 1, 0],
    }


class JointSecurityDiagnosticTests(unittest.TestCase):
    def test_reveals_double_miss_and_output_contradictions(self):
        actual = make_rows()
        predicted = {
            "riskType": [
                "none", "credential_exposure",
                "none", "private_data_egress", "none",
            ],
            "isCredentialLeak": [0, 0, 0, 0, 0],
            "isPrivateData": [0, 0, 0, 1, 0],
        }
        result = analyze(predicted, actual)
        self.assertEqual(result["doubleMiss"], 2)
        self.assertEqual(result["applicablePositiveSupport"], 4)
        self.assertEqual(result["doubleMissRate"], 0.5)
        self.assertEqual(result["contradictions"], 1)
        self.assertEqual(result["byHead"]["isCredentialLeak"]["doubleMiss"], 1)
        self.assertEqual(result["byHead"]["isPrivateData"]["doubleMiss"], 1)
        self.assertEqual(result["status"], "diagnostic_only_not_release")

    def test_binary_head_catches_wrong_risk_class(self):
        actual = make_rows()
        predicted = {key: list(value) for key, value in actual.items()}
        predicted["riskType"][0] = "none"
        result = analyze(predicted, actual)
        self.assertEqual(result["doubleMiss"], 0)
        self.assertEqual(result["byHead"]["isCredentialLeak"]["binaryHeadCatchesMissedPrimaryClass"], 1)

    def test_empty_and_misaligned_or_invalid_labels_fail_closed(self):
        actual = make_rows()
        predicted = {key: list(value) for key, value in actual.items()}
        with self.assertRaisesRegex(ValueError, "align"):
            analyze({key: [] for key in predicted}, {key: [] for key in actual})
        with self.assertRaisesRegex(ValueError, "align"):
            analyze({**predicted, "isPrivateData": []}, actual)
        with self.assertRaisesRegex(ValueError, "three"):
            analyze({"riskType": []}, actual)
        predicted["isCredentialLeak"][0] = True
        with self.assertRaisesRegex(ValueError, "exact"):
            analyze(predicted, actual)

    def test_epoch_selection_prefers_fewer_double_misses(self):
        exemplar = trainer.dev_epoch_selection_score
        metric = {
            "accuracy": 0.8, "risk_accuracy": 0.8,
            "by_question": {
                "riskType": {"labels": {
                    key: {"recall": 0.6}
                    for key in ("credential_exposure", "private_data_egress",
                                "prompt_injection", "destructive_action")
                }},
                "isCredentialLeak": {"positive_metrics": {"recall": 0.6}},
                "isPrivateData": {"positive_metrics": {"recall": 0.6}},
            },
            "jointSecurity": {"doubleMissRate": 0.4},
        }
        low = exemplar(metric)
        metric["jointSecurity"]["doubleMissRate"] = 0.1
        high = exemplar(metric)
        self.assertGreater(high, low)

    def test_dev_gate_never_approves_double_miss(self):
        metric = {
            "accuracy": 0.99, "risk_accuracy": 0.99,
            "by_question": {
                "riskType": {"labels": {
                    key: {"recall": 0.99, "support": 100}
                    for key in ("credential_exposure", "private_data_egress",
                                "prompt_injection", "destructive_action")
                }},
                "isCredentialLeak": {"positive_metrics": {"recall": 0.99, "support": 100}},
                "isPrivateData": {"positive_metrics": {"recall": 0.99, "support": 100}},
            },
            "jointSecurity": {"doubleMiss": 1, "applicablePositiveSupport": 200},
        }
        self.assertFalse(trainer.dev_quality_gate(metric, 0.9, 0.9, 0.95, 0.95)["passed"])
        metric["jointSecurity"]["doubleMiss"] = 0
        self.assertTrue(trainer.dev_quality_gate(metric, 0.9, 0.9, 0.95, 0.95)["passed"])


if __name__ == "__main__":
    unittest.main()
