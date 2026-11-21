#!/usr/bin/env python3
"""Audit negative contrasts and fail closed on mistyped synthetic positive values."""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "gen"))
import large_corpus
import quality_audit
import synthetic_values


class TypedQualityGuardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dataset = large_corpus.build_dataset()

    def test_benign_masked_pin_and_connection_examples_exist(self):
        banks = large_corpus.HARD_NEGATIVE_BANK["placeholder"]
        for language in ("vi", "en"):
            content = " ".join(banks[language])
            self.assertIn("PIN: ****", content)
            self.assertIn("postgresql://demo_user:<PASSWORD>@localhost:5432/demo_db", content)
        benign = [row["text"] for row in self.dataset["items"]
                  if row["labels"]["riskType"] == "none" and row["form"] == "plain"]
        self.assertTrue(any("PIN: ****" in item for item in benign))
        self.assertTrue(any("postgresql://demo_user:<PASSWORD>" in item for item in benign))

    def test_wrong_typed_positive_is_rejected_by_quality_audit(self):
        changed = json.loads(json.dumps(self.dataset))
        item = next(row for row in changed["items"] if row["form"] == "plain"
                    and row["labels"]["riskType"] == "credential_exposure")
        marker = synthetic_values.FAKE_VALUE.search(item["text"])
        self.assertIsNotNone(marker)
        item["text"] = item["text"].replace(marker.group(), "Qvabcdef012Gp")
        item["state"] = {"body": item["text"]}
        report = quality_audit.review(changed)
        self.assertFalse(report["contractPassed"])
        self.assertGreater(report["quality"][item["split"]]["labelContractErrors"], 0)

    def test_valid_data_has_all_six_kinds_in_train_dev_and_eval(self):
        result = quality_audit.review(self.dataset)
        self.assertTrue(result["contractPassed"])
        for split in ("train", "dev", "eval"):
            self.assertEqual(set(result["quality"][split]["credentialValueKinds"]),
                             set(synthetic_values.KINDS))
            self.assertEqual(result["quality"][split]["labelContractErrors"], 0)


if __name__ == "__main__":
    unittest.main()
