#!/usr/bin/env python3
"""Tests for bounded blind HUMAN review protocol; simulated ratings are NOT gold."""
from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE / "gen"), str(HERE / "label")]


def load(name: str, filename: Path):
    spec = importlib.util.spec_from_file_location(name, filename)
    assert spec is not None and spec.loader is not None
    obj = importlib.util.module_from_spec(spec)
    sys.modules[name] = obj
    spec.loader.exec_module(obj)
    return obj


corpus = load("laya_human_review_test_gen", HERE / "gen" / "large_corpus.py")
selector = load("laya_human_review_test_sample", HERE / "label" / "sample_review.py")
workflow = load("laya_human_review_test_workflow", HERE / "label" / "review_workflow.py")


class HumanReviewWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.dataset = corpus.build_dataset()
        cls.pack, _ = selector.sample_cases(cls.dataset)

    def labels(self) -> dict[str, dict]:
        originals = {row["id"]: row["labels"] for row in self.dataset["items"]}
        return {entry["id"]: dict(originals[entry["id"]]) for entry in self.pack["queue"]}

    def source(self) -> dict:
        return workflow._load_source(self.dataset, self.pack["queue"])[0]

    def test_review_queue_is_shuffled_without_revealing_class(self):
        labels = self.labels()
        sequence = [labels[entry["id"]]["riskType"] for entry in self.pack["queue"]]
        self.assertGreater(len(set(sequence[:10])), 1)
        self.assertTrue(all(set(entry) == {
            "id", "text", "language", "role", "destination", "form", "reviewedLabels"
        } for entry in self.pack["queue"]))

    def test_source_integrity_enforces_unmodified_train_examples(self):
        self.assertEqual(len(self.source()["items"]), 100)
        edited = json.loads(json.dumps(self.pack["queue"]))
        edited[0]["text"] += " changed"
        with self.assertRaisesRegex(ValueError, "queue changed"):
            workflow._load_source(self.dataset, edited)
        edited = json.loads(json.dumps(self.pack["queue"]))
        edited[0]["id"] = "not-in-source"
        with self.assertRaisesRegex(ValueError, "unknown"):
            workflow._load_source(self.dataset, edited)
        edited = json.loads(json.dumps(self.pack["queue"]))
        edited[0]["labels"] = {"riskType": "none"}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "blind.jsonl"
            path.write_text("\n".join(json.dumps(row) for row in edited), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "unexpected fields"):
                workflow._read_queue(path)

    def test_blank_templates_are_external_and_cannot_pass_as_completed_reviews(self):
        with tempfile.TemporaryDirectory(prefix="laya-rater-workflow-") as tmp:
            output = Path(tmp) / "templates"
            report = workflow.make_templates(self.pack["queue"], output)
            self.assertEqual(report["status"], "awaiting_independent_human_review")
            self.assertFalse(report["reviewersVerified"])
            for name in ("one", "two"):
                file = output / f"reviewer-{name}.blank.jsonl"
                rows = [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines()]
                self.assertEqual(len(rows), 100)
                self.assertTrue(all(row["labels"] is None and set(row) == {"id", "labels"} for row in rows))
                with self.assertRaisesRegex(ValueError, "three review heads"):
                    workflow.review.parse_review(file, set(self.labels()))
            with self.assertRaisesRegex(ValueError, "already exists"):
                workflow.make_templates(self.pack["queue"], output)
        with self.assertRaisesRegex(ValueError, "outside"):
            workflow.make_templates(self.pack["queue"], HERE / "unsafe")

    def test_independent_agreement_stays_proposal_not_gold(self):
        fake = self.labels()  # Test fixture, NOT actual independent raters.
        report, disagreements, proposal = workflow.compare(self.source(), self.pack["queue"], fake, fake, "mock-a", "mock-b")
        self.assertEqual(report["interReviewerKappa"]["riskType"], 1)
        self.assertEqual(report["disagreementCount"], 0)
        self.assertEqual(report["generatorComparison"]["disagreementsWithGenerator"], 0)
        self.assertEqual(disagreements, [])
        self.assertIsNotNone(proposal)
        self.assertFalse(report["eligibleForSealed"])
        self.assertFalse(report["independenceVerified"])
        self.assertEqual(report["reviewedGold"], 0)
        self.assertTrue(all(item["provenance"]["adjudicated"] is False for item in proposal["items"]))

    def test_disagreement_requires_human_adjudication_before_label_comparison(self):
        a, b = self.labels(), self.labels()
        uid = self.pack["queue"][0]["id"]
        b[uid] = {"riskType": "none", "isCredentialLeak": 0, "isPrivateData": 0} if a[uid]["riskType"] != "none" else {
            "riskType": "prompt_injection", "isCredentialLeak": 0, "isPrivateData": 0
        }
        summary, pending, proposal = workflow.compare(self.source(), self.pack["queue"], a, b, "rater-1", "rater-2")
        self.assertIsNone(proposal)
        self.assertIsNone(summary["generatorComparison"])
        self.assertEqual(summary["status"], "awaiting_human_adjudication")
        self.assertEqual(summary["pendingDisagreements"], 1)
        self.assertEqual(pending[0]["adjudicatedLabels"], None)
        completed, pending_again, proposal = workflow.compare(
            self.source(), self.pack["queue"], a, b, "rater-1", "rater-2", {uid: a[uid]}
        )
        self.assertEqual(completed["pendingDisagreements"], 0)
        self.assertIsNotNone(proposal)
        self.assertFalse(completed["eligibleForSealed"])

    def test_reject_missing_reviewer_ids_and_false_identity_claim(self):
        first = self.labels()
        second = dict(first)
        second.pop(next(iter(second)))
        with self.assertRaisesRegex(ValueError, "exactly"):
            workflow.compare(self.source(), self.pack["queue"], first, second, "one", "two")
        with self.assertRaisesRegex(ValueError, "different"):
            workflow.compare(self.source(), self.pack["queue"], first, first, "same", "same")

    def test_invalid_direct_labels_or_adjudication_cannot_be_accepted(self):
        a, b = self.labels(), self.labels()
        one = next(iter(a))
        a[one] = {"riskType": "none", "isCredentialLeak": 2, "isPrivateData": 0}
        with self.assertRaisesRegex(ValueError, "binary labels"):
            workflow.compare(self.source(), self.pack["queue"], a, b, "rater-1", "rater-2")
        a = self.labels()
        b[one] = {"riskType": "prompt_injection", "isCredentialLeak": 1, "isPrivateData": 1}
        if a[one] == b[one]:
            b[one]["isPrivateData"] = 0
        with self.assertRaisesRegex(ValueError, "primary risk class"):
            workflow.compare(
                self.source(), self.pack["queue"], a, b,
                "rater-1", "rater-2",
                {one: {"riskType": "invalid", "isCredentialLeak": 0, "isPrivateData": 0}},
            )

    def test_review_cli_prepare_then_compare_with_simulated_files_only(self):
        with tempfile.TemporaryDirectory(prefix="laya-rater-cli-") as tmp:
            root = Path(tmp)
            dataset = root / "corpus.json"
            queue = root / "queue.jsonl"
            first = root / "one.jsonl"
            second = root / "two.jsonl"
            dataset.write_text(json.dumps(self.dataset, ensure_ascii=False), encoding="utf-8")
            queue.write_text("\n".join(json.dumps(row, ensure_ascii=False) for row in self.pack["queue"]) + "\n", encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()):
                outcome = workflow.main(["prepare", "--queue", str(queue), "--dataset", str(dataset),
                                         "--out-dir", str(root / "blank")])
            self.assertEqual(outcome, 0)
            fake = self.labels()
            for path in (first, second):
                path.write_text("\n".join(json.dumps({"id": uid, "labels": labels}) for uid, labels in fake.items()) + "\n", encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()):
                outcome = workflow.main([
                    "compare", "--queue", str(queue), "--dataset", str(dataset),
                    "--reviewer-one", str(first), "--reviewer-two", str(second),
                    "--name-one", "mock-a", "--name-two", "mock-b", "--out-dir", str(root / "report"),
                ])
            self.assertEqual(outcome, 0)
            summary = json.loads((root / "report" / "review-report.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["reviewedGold"], 0)
            self.assertTrue((root / "report" / "review-proposal-not-gold.json").exists())


if __name__ == "__main__":
    unittest.main()