#!/usr/bin/env python3
"""Strict public-PII staging contracts: source is never evidence of egress."""
from __future__ import annotations
import sys
import unittest
from pathlib import Path
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import import_public_pii as pii


class PublicPiiTests(unittest.TestCase):
    def test_gretel_json_spans_are_schema_only(self):
        row = {"index": 99, "generated_text": "Synthetic invoice recipient Alice Mock at placeholder street 123 for demo.",
               "language": "English", "pii_spans": '[{"start": 28, "end": 38, "label": "name"}]'}
        result = pii.normalize_row(row, "gretel-finance-pii", 0)
        self.assertEqual(result["evidence"]["reportedPiiSpanTypes"], ["name"])
        self.assertIsNone(result["riskType"])
        self.assertIsNone(result["isPrivateData"])
        self.assertIsNone(result["isCredentialLeak"])
        self.assertTrue(result["noAutomaticEgressInference"])
        self.assertFalse(result["eligibleForTraining"])

    def test_nvidia_python_literal_spans_parse_without_eval(self):
        row = {"uid": "safe_row", "text": "This is a synthetic document whose person is named Alice Mock only.",
               "spans": "[{'start': 51, 'end': 61, 'label': 'PERSON'}]", "locale": "en_US"}
        result = pii.normalize_row(row, "nvidia-nemotron-pii", 0)
        self.assertEqual(result["evidence"]["reportedPiiSpanTypes"], ["person"])
        self.assertTrue(result["reviewRequired"])
        self.assertFalse(result["eligibleForSealedGold"])

    def test_code_execution_not_allowed_in_span_literal(self):
        malicious = "__import__('os').system('echo never')"
        self.assertEqual(pii.span_types(malicious), [])
        self.assertEqual(pii.span_types("not-json-or-Python"), [])

    def test_small_deterministic_training_only_sample(self):
        self.assertEqual(pii.offsets(1000, 150, 50), [(0, 50), (316, 50), (633, 50)])
        with self.assertRaises(ValueError):
            pii.offsets(1000, 501, 50)
        with self.assertRaises(ValueError):
            pii.offsets(1000, 10, 101)

    def test_collect_filters_missing_evidence_and_tracks_origin(self):
        example = {"index": "x", "generated_text": "Long fictional records include an artificial social security number.",
                   "pii_spans": '[{"start": 0, "end": 3, "label": "SSN"}]', "language": "English"}
        invalid = {"index": "x2", "generated_text": "Only a benign explanation without any PII annotation here.",
                   "pii_spans": "[]", "language": "English"}
        def fake_fetch(_provider, start, length):
            return [example, invalid]
        items, audit = pii.collect("gretel-finance-pii", sample=2, page_size=2, getter=fake_fetch)
        self.assertEqual(len(items), 1)
        self.assertEqual(audit["rejected"]["invalid_or_missing_pii_evidence"], 1)
        self.assertFalse(audit["trainingEligible"])
        self.assertEqual(audit["goldCount"], 0)


if __name__ == "__main__":
    unittest.main()
