#!/usr/bin/env python3
"""Blind security review packet uses only training candidates, not test."""
from __future__ import annotations
import sys
import unittest
from pathlib import Path
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import prepare_public_security_review as review


def injection(i, label, split="train"):
    return {"id": f"source:{i}", "text": f"Distinct instructional payload {i} with enough substance.",
            "proposedRiskType": label, "sourceSplit": split, "reviewRequired": True,
            "eligibleForTraining": False, "license": "CC-BY-4.0"}


def pii(i):
    return {"id": f"pii:{i}", "text": f"Invented confidential record {i} of a pretend client.",
            "task": "pii_span_review_only", "reviewRequired": True, "noAutomaticEgressInference": True,
            "evidence": {"reportedPiiSpanTypes": ["name"]}}


class BlindedReviewTests(unittest.TestCase):
    def test_review_packet_keeps_test_out_and_labels_hidden(self):
        injection_rows = [injection("t"+str(i), "prompt_injection") for i in range(4)]
        injection_rows += [injection("b"+str(i), "none") for i in range(4)]
        injection_rows += [injection("holdout", "prompt_injection", "test")]
        blind, registry = review.prepare(injection_rows, [[pii(i) for i in range(4)]], per_class=2, per_pii_source=2)
        self.assertEqual(len(blind), 6)
        self.assertEqual(registry["count"], 6)
        self.assertTrue(all("proposedRiskType" not in row for row in blind))
        self.assertTrue(all(row["role"] is None and row["destination"] is None for row in blind))
        self.assertTrue(all(row["needsHumanLabels"] for row in blind))
        self.assertNotIn("holdout", str(registry))
        self.assertFalse(registry["noAutomaticTrainingEligibility"] is False)

    def test_incomplete_source_fails_closed(self):
        with self.assertRaisesRegex(ValueError, "insufficient original"):
            review.prepare([injection("t", "prompt_injection")], [[pii(1)]], per_class=2, per_pii_source=1)
        with self.assertRaisesRegex(ValueError, "limits"):
            review.prepare([], [], per_class=501)


if __name__ == "__main__":
    unittest.main()
