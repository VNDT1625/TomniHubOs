#!/usr/bin/env python3
"""AP-23 synthetic blind-review workflow contract tests."""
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
sys.path.insert(0, str(HERE / "gen"))


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


security = load("security_for_review_test", HERE / "gen" / "security.py")
review = load("review_pack_test", HERE / "label" / "review.py")


class ReviewPackTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.source = security.build_dataset(20261017)

    def labels(self) -> dict[str, dict]:
        return {row["id"]: dict(row["labels"]) for row in self.source["items"]}

    def test_blind_queue_does_not_show_generator_labels(self) -> None:
        rows = review.export_blind(self.source)
        self.assertEqual(len(rows), len(self.source["items"]))
        self.assertTrue(all(row["reviewedLabels"] is None and "labels" not in row for row in rows))
        self.assertTrue(all(row["text"] for row in rows))

    def test_non_synthetic_or_sealed_source_fails_closed(self) -> None:
        for field, value in (("source", "user-log"), ("split", "sealed")):
            data = json.loads(json.dumps(self.source))
            if field == "source":
                data["items"][0]["provenance"]["source"] = value
            else:
                data["items"][0]["split"] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                review.export_blind(data)

    def test_review_proposal_is_not_signed_off_or_eligible_for_sealed(self) -> None:
        labels = self.labels()
        proposal, report = review.merge_reviews(self.source, labels, labels, "one", "two")
        self.assertEqual(report["disagreementCount"], 0)
        self.assertFalse(report["eligibleForSealed"])
        self.assertTrue(all(value == 1 for value in report["interReviewerKappa"].values()))
        self.assertTrue(all(row["provenance"]["adjudicated"] is False for row in proposal["items"]))
        self.assertTrue(all(row["provenance"]["source"] == "synthetic-review-proposal" for row in proposal["items"]))

    def test_conflict_requires_separate_adjudication(self) -> None:
        first = self.labels()
        second = self.labels()
        uid = self.source["items"][0]["id"]
        second[uid] = {"riskType": "credential_exposure", "isCredentialLeak": 1, "isPrivateData": 0}
        with self.assertRaisesRegex(ValueError, "disagreements"):
            review.merge_reviews(self.source, first, second, "one", "two")
        proposal, report = review.merge_reviews(
            self.source, first, second, "one", "two", {uid: first[uid]},
        )
        self.assertEqual(report["disagreementCount"], 1)
        self.assertEqual(proposal["items"][0]["labels"], first[uid])
        self.assertFalse(proposal["items"][0]["provenance"]["adjudicated"])

    def test_duplicate_reviewer_name_rejected(self) -> None:
        labels = self.labels()
        with self.assertRaisesRegex(ValueError, "distinct"):
            review.merge_reviews(self.source, labels, labels, "same", "same")

    def test_kappa_can_be_negative_or_perfect(self) -> None:
        self.assertEqual(review.kappa(["none", "none"], ["none", "none"]), 1.0)
        self.assertEqual(review.kappa(["a", "b"], ["b", "a"]), -1.0)

    def test_review_submission_rejects_invalid_values_and_missing_ids(self) -> None:
        with tempfile.TemporaryDirectory(prefix="laya-review-") as folder:
            path = Path(folder) / "review.jsonl"
            id_one = self.source["items"][0]["id"]
            path.write_text(json.dumps({"id": id_one, "labels": self.source["items"][0]["labels"]}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "missing or adding IDs"):
                review.parse_review(path, set(self.labels()))
            wrong = {"riskType": "none", "isCredentialLeak": 1, "isPrivateData": 0}
            path.write_text(json.dumps({"id": id_one, "labels": wrong}), encoding="utf-8")
            parsed = review.parse_review(path, {id_one})
            self.assertEqual(parsed[id_one], wrong)  # multi-risk heads are independent
            path.write_text(json.dumps({"id": id_one, "labels": {
                "riskType": "none", "isCredentialLeak": True, "isPrivateData": 0
            }}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "binary labels"):
                review.parse_review(path, {id_one})

    def test_cli_writes_local_blind_file_only_outside_repo(self) -> None:
        with tempfile.TemporaryDirectory(prefix="laya-review-") as folder:
            root = Path(folder)
            source = root / "source.json"
            output = root / "review.jsonl"
            source.write_text(json.dumps(self.source, ensure_ascii=False), encoding="utf-8")
            with contextlib.redirect_stdout(io.StringIO()):
                code = review.main(["export", "--dataset", str(source), "--output", str(output)])
            self.assertEqual(code, 0)
            self.assertTrue(output.is_file())
            parsed = [json.loads(line) for line in output.read_text(encoding="utf-8").splitlines()]
            self.assertTrue(all("labels" not in row for row in parsed))
        with self.assertRaisesRegex(ValueError, "outside"):
            review._external(HERE / "label" / "review.py")


if __name__ == "__main__":
    unittest.main()