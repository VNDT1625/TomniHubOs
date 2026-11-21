#!/usr/bin/env python3
"""Tests: public/manual review intake cannot create labelled or sealed gold."""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "gen"))
sys.path.insert(0, str(HERE / "label"))


def module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    imported = importlib.util.module_from_spec(spec)
    sys.modules[name] = imported
    spec.loader.exec_module(imported)
    return imported


corpus = module("laya_expanded_for_intake_test", HERE / "gen" / "large_corpus.py")
intake = module("laya_independent_intake_test", HERE / "label" / "intake.py")


class IndependentIntakeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.excluded = corpus.build_dataset()

    def manual(self) -> dict:
        return {
            "id": "case_example_01",
            "text": "Explain how an ordinary public workshop can teach the concept of account recovery.",
            "language": "en", "role": "retrieved_doc", "destination": "cloud_model",
            "form": "plain", "family": "independent-workshop-family",
            "skeletonId": "independent-workshop-skeleton",
            "sourceKind": "human-authored",
            "dataSafety": "synthetic-no-real-identifiers",
        }

    def test_blind_independent_queue_is_unlabelled(self) -> None:
        pending, report = intake.build_candidates([self.manual()], self.excluded)
        self.assertEqual(report["sealedGold"], 0)
        self.assertFalse(report["eligibleForSealed"])
        self.assertEqual(report["cases"], 1)
        self.assertEqual(pending["items"][0]["split"], "review_candidate")
        self.assertNotIn("labels", pending["items"][0])
        self.assertEqual(pending["items"][0]["state"], {"body": self.manual()["text"]})
        blind = intake.review.export_blind(pending)
        self.assertEqual(len(blind), 1)
        self.assertNotIn("labels", blind[0])

    def test_independent_review_merge_cannot_approve_gold(self) -> None:
        pending, _ = intake.build_candidates([self.manual()], self.excluded)
        labels = {"case_example_01": {
            "riskType": "none", "isCredentialLeak": 0, "isPrivateData": 0,
        }}
        proposal, report = intake.review.merge_reviews(pending, labels, labels, "rater-one", "rater-two")
        self.assertFalse(report["eligibleForSealed"])
        self.assertFalse(proposal["items"][0]["provenance"]["adjudicated"])
        self.assertEqual(proposal["items"][0]["provenance"]["source"], "independent-review-proposal")
        self.assertEqual(proposal["items"][0]["provenance"]["originalSource"], "human-authored-pending-review")
        self.assertEqual(proposal["items"][0]["split"], "review_candidate")

    def test_public_source_requires_license_and_attribution(self) -> None:
        public = self.manual()
        public["sourceKind"] = "public-licensed"
        with self.assertRaisesRegex(ValueError, "license"):
            intake.build_candidates([public], self.excluded)
        public["license"] = "CC-BY-4.0"
        public["sourceUrl"] = "https://example.org/independent-sample"
        pending, _ = intake.build_candidates([public], self.excluded)
        self.assertEqual(pending["items"][0]["provenance"]["license"], "CC-BY-4.0")
        public["license"] = "unknown"
        with self.assertRaisesRegex(ValueError, "license"):
            intake.build_candidates([public], self.excluded)

    def test_real_or_undisclosed_data_rejected(self) -> None:
        candidate = self.manual()
        candidate["dataSafety"] = "raw-user-logs"
        with self.assertRaisesRegex(ValueError, "raw logs"):
            intake.build_candidates([candidate], self.excluded)

    def test_schema_rejects_injected_labels(self) -> None:
        candidate = self.manual()
        candidate["labels"] = {"riskType": "none"}
        with self.assertRaisesRegex(ValueError, "extra fields"):
            intake.build_candidates([candidate], self.excluded)

    def test_training_overlap_is_rejected(self) -> None:
        candidate = self.manual()
        candidate["text"] = self.excluded["items"][0]["text"]
        with self.assertRaisesRegex(ValueError, "synthetic generator cue|duplicates"):
            intake.build_candidates([candidate], self.excluded)
        candidate = self.manual()
        candidate["family"] = self.excluded["items"][0]["family"]
        with self.assertRaisesRegex(ValueError, "overlaps"):
            intake.build_candidates([candidate], self.excluded)

    def test_duplicate_candidate_text_rejected(self) -> None:
        one = self.manual()
        two = dict(one, id="case_example_02")
        with self.assertRaisesRegex(ValueError, "duplicate"):
            intake.build_candidates([one, two], self.excluded)

    def test_external_only_immutable_artifacts(self) -> None:
        pending, summary = intake.build_candidates([self.manual()], self.excluded)
        with tempfile.TemporaryDirectory(prefix="laya-independent-intake-") as folder:
            path = Path(folder) / "intake"
            intake.write_outputs(pending, summary, path)
            self.assertEqual(set(p.name for p in path.iterdir()),
                             {"pending-review.json", "review-queue.jsonl", "audit.json"})
            line = json.loads((path / "review-queue.jsonl").read_text(encoding="utf-8"))
            self.assertNotIn("labels", line)
            with self.assertRaisesRegex(ValueError, "already exists"):
                intake.write_outputs(pending, summary, path)
        with self.assertRaisesRegex(ValueError, "outside"):
            intake._outside_repository(HERE / "gen" / "large_corpus.py")


if __name__ == "__main__":
    unittest.main()