#!/usr/bin/env python3
"""Paired trials cannot silently compare different DEV or source checkpoint."""
from __future__ import annotations
import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import compare_gpu_trials as comp


def dev_rows():
    return {"dev": [
        {"id": f"demo{i}", "family": f"family{i}", "language": "vi",
         "state": {"body": f"synthetic item {i}"},
         "labels": {"riskType": "none", "isCredentialLeak": 0, "isPrivateData": 0}}
        for i in range(6)
    ]}


def trial(identifier, signature="good", base="same", acc=.5, binary=.75):
    return {
        "receipt_path": identifier, "dev_fingerprint": signature,
        "model_base_checkpoint_sha256": base, "dev_examples": 6,
        "dev_risk_accuracy": acc,
        "dev_binary_positive_metrics": {
            "isCredentialLeak": {"recall": binary},
            "isPrivateData": {"recall": binary},
        },
    }


class TrialComparisonTests(unittest.TestCase):
    def test_reordering_same_dev_examples_does_not_change_fingerprint(self):
        a = dev_rows()
        b = copy.deepcopy(a)
        b["dev"].reverse()
        self.assertEqual(comp._dev_signature(a), comp._dev_signature(b))

    def test_different_label_or_body_changes_fingerprint(self):
        a = dev_rows()
        b = copy.deepcopy(a)
        b["dev"][0]["labels"]["isCredentialLeak"] = 1
        self.assertNotEqual(comp._dev_signature(a), comp._dev_signature(b))
        c = copy.deepcopy(a)
        c["dev"][0]["state"]["body"] += " mismatch"
        self.assertNotEqual(comp._dev_signature(a), comp._dev_signature(c))

    def test_reject_duplicate_dev_record_id(self):
        a = dev_rows()
        a["dev"][1]["id"] = a["dev"][0]["id"]
        with self.assertRaisesRegex(ValueError, "duplicate"):
            comp._dev_signature(a)

    def test_sealed_records_are_not_diagnostic_data(self):
        a = dev_rows()
        a["dev"][0]["split"] = "sealed"
        with self.assertRaisesRegex(ValueError, "sealed"):
            comp._dev_signature(a)

    def test_paired_synthetic_comparison_no_release_authorization(self):
        a, b = trial("a", acc=.5), trial("b", acc=.6, binary=.9)
        with patch.object(comp, "read_trial", side_effect=[a, b]):
            result = comp.compare([Path("a"), Path("b")])
        self.assertEqual(result["status"], "paired_synthetic_dev_diagnostic_only")
        self.assertFalse(result["releaseAuthorized"])
        self.assertFalse(result["candidateActivated"])
        self.assertTrue(result["notSealedOrGold"])
        self.assertAlmostEqual(result["deltas_relative_to_first_trial"][0]["risk_accuracy_change"], .1)

    def test_rejects_different_dev_even_with_identical_example_count(self):
        with patch.object(comp, "read_trial", side_effect=[trial("a"), trial("b", signature="different")]):
            with self.assertRaisesRegex(ValueError, "unpaired"):
                comp.compare([Path("a"), Path("b")])

    def test_rejects_different_base_models(self):
        with patch.object(comp, "read_trial", side_effect=[trial("a"), trial("b", base="other")]):
            with self.assertRaisesRegex(ValueError, "different base"):
                comp.compare([Path("a"), Path("b")])

    def test_refuses_single_or_duplicate_receipt(self):
        for paths in ([Path("a")], [Path("a"), Path("a")]):
            with self.assertRaisesRegex(ValueError, "unique"):
                comp.compare(paths)


if __name__ == "__main__":
    unittest.main()
