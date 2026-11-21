#!/usr/bin/env python3
"""Self-contained AI challenge/baseline checks; never humans or sealed gold."""
from __future__ import annotations
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "gen"))
import large_corpus
import local_baseline
import off_grammar_challenge
from dataset import schema


class OffGrammarDiagnosticTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.corpus = large_corpus.build_dataset()
        cls.challenge = off_grammar_challenge.build()

    def test_balanced_ai_authored_and_not_sealed(self):
        q = self.challenge
        self.assertEqual(q["status"], "ai-authored-unreviewed-diagnostic")
        self.assertTrue(q["notIndependentHumanGold"])
        self.assertTrue(q["notForTrainingOrThresholdTuning"])
        self.assertEqual(len(q["items"]), 80)
        self.assertEqual(len({row["id"] for row in q["items"]}), 80)
        by_class = {
            (label, lang): sum(row["syntheticAILabel"] == label and row["language"] == lang
                                for row in q["items"])
            for label in large_corpus.security.GENERATED_LABELS for lang in ("vi", "en")
        }
        self.assertTrue(all(count == 8 for count in by_class.values()))

    def test_fixed_ai_authored_corpus_does_not_overlap_generated_plain_text(self):
        originals = {schema.normalize_text(local_baseline.redact_model_shortcuts(row["text"]))
                     for row in self.corpus["items"]}
        self.assertFalse([
            row["id"] for row in self.challenge["items"]
            if schema.normalize_text(local_baseline.redact_model_shortcuts(row["text"])) in originals
        ])

    def test_contains_no_real_secret_canaries(self):
        self.assertFalse(any(schema.contains_canary(row["text"]) for row in self.challenge["items"]))
        self.assertFalse(any(row.get("split") == "sealed" for row in self.challenge["items"]))

    def test_metrics_are_exact_for_perfect_classifier(self):
        actual = list(large_corpus.security.GENERATED_LABELS)
        m = local_baseline.metrics(actual, actual)
        self.assertEqual(m["macroF1"], 1.0)
        self.assertEqual(m["accuracy"], 1.0)
        self.assertTrue(all(row["support"] == 1 for row in m["byClass"].values()))

    def test_metrics_reject_unequal_or_empty(self):
        with self.assertRaises(ValueError):
            local_baseline.metrics([], [])
        with self.assertRaises(ValueError):
            local_baseline.metrics(["none"], [])

    def test_scrub_eliminates_generated_identifiers(self):
        text = "demo [scenario abcdef012] TEST_Qvabcdef012Gp Qvabcdef012Gp"
        result = local_baseline.redact_model_shortcuts(text)
        self.assertNotIn("[scenario", result)
        self.assertNotIn("Qvabcdef012", result)

    def test_baseline_refuses_incomplete_ai_challenge_provenance(self):
        data = json.loads(json.dumps(self.challenge))
        data["notIndependentHumanGold"] = False
        with self.assertRaisesRegex(ValueError, "unverified provenance"):
            local_baseline.execute(self.corpus, data)

    def test_baseline_refuses_unknown_challenge_id(self):
        data = json.loads(json.dumps(self.challenge))
        data["items"][0]["id"] = data["items"][1]["id"]
        with self.assertRaisesRegex(ValueError, "duplicate"):
            local_baseline.execute(self.corpus, data)

    def test_baseline_refuses_real_user_or_sealed_source(self):
        data = json.loads(json.dumps(self.corpus))
        data["items"][0]["provenance"]["source"] = "user-log"
        with self.assertRaises(ValueError):
            local_baseline.execute(data, self.challenge)
        data = json.loads(json.dumps(self.corpus))
        data["items"][0]["split"] = "sealed"
        with self.assertRaises(ValueError):
            local_baseline.execute(data, self.challenge)


if __name__ == "__main__":
    unittest.main()
