#!/usr/bin/env python3
"""Blind human-review snapshot checks; no real human labels or secrets."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path[:0] = [str(HERE), str(HERE.parent / "gen")]
import queue_integrity as checks
import large_corpus as generator
import sample_review as sample


class SnapshotTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.dataset = generator.build_dataset()

    def prepare(self, root: Path):
        pack, _ = sample.sample_cases(self.dataset, per_class_language=2)
        paths = {
            "dataset": root / "dataset.json",
            "queue": root / "queue.jsonl",
            "rubric": ROOT / "docs" / "core" / "laya" / "accuracy-plan.md",
            "reviewer_one_blank": root / "one.blank.jsonl",
            "reviewer_two_blank": root / "two.blank.jsonl",
        }
        paths["dataset"].write_text(json.dumps(self.dataset, ensure_ascii=False), encoding="utf-8")
        paths["queue"].write_text(
            "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in pack["queue"]),
            encoding="utf-8",
        )
        sheet = "".join(json.dumps({"id": row["id"], "labels": None}) + "\n" for row in pack["queue"])
        for key in ("reviewer_one_blank", "reviewer_two_blank"):
            paths[key].write_text(sheet, encoding="utf-8")
        return paths

    def test_freeze_verify_no_gold(self):
        with tempfile.TemporaryDirectory(prefix="laya-review-integrity-") as root:
            folder = Path(root)
            paths = self.prepare(folder)
            created = checks.freeze(paths, folder / "snapshot")
            result = checks.verify(folder / "snapshot" / "manifest.json")
            self.assertEqual(result["cases"], 20)
            self.assertTrue(result["hashesMatch"])
            self.assertFalse(result["eligibleForSealed"])
            self.assertEqual(created["reviewedGold"], 0)
            with self.assertRaisesRegex(ValueError, "must not exist"):
                checks.freeze(paths, folder / "snapshot")

    def test_changed_queue_rejected_on_verify(self):
        with tempfile.TemporaryDirectory(prefix="laya-review-integrity-") as root:
            folder = Path(root)
            paths = self.prepare(folder)
            checks.freeze(paths, folder / "snapshot")
            with paths["queue"].open("a", encoding="utf-8") as file:
                file.write(" extra\n")
            with self.assertRaisesRegex(ValueError, "queue changed"):
                checks.verify(folder / "snapshot" / "manifest.json")

    def test_prefilled_review_is_not_a_blank_template(self):
        with tempfile.TemporaryDirectory(prefix="laya-review-integrity-") as root:
            folder = Path(root)
            paths = self.prepare(folder)
            first = paths["reviewer_one_blank"]
            record = json.loads(first.read_text(encoding="utf-8").splitlines()[0])
            record["labels"] = {"riskType": "none", "isCredentialLeak": 0, "isPrivateData": 0}
            rows = first.read_text(encoding="utf-8").splitlines()
            rows[0] = json.dumps(record)
            first.write_text("\n".join(rows) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "blank labels only"):
                checks.check_inputs(paths)

    def test_unknown_id_in_template_is_rejected(self):
        with tempfile.TemporaryDirectory(prefix="laya-review-integrity-") as root:
            folder = Path(root)
            paths = self.prepare(folder)
            first = paths["reviewer_two_blank"]
            rows = first.read_text(encoding="utf-8").splitlines()
            rows[0] = json.dumps({"id": "unrecognized", "labels": None})
            first.write_text("\n".join(rows) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "match blind queue"):
                checks.check_inputs(paths)

    def test_no_internal_review_output(self):
        with tempfile.TemporaryDirectory(prefix="laya-review-integrity-") as root:
            with self.assertRaisesRegex(ValueError, "outside"):
                checks.freeze(self.prepare(Path(root)), ROOT / "scripts" / "model-training" / "laya" / "no-review-snapshots")

    def test_changed_rubric_rejected_by_manifest(self):
        with tempfile.TemporaryDirectory(prefix="laya-review-integrity-") as root:
            folder = Path(root)
            paths = self.prepare(folder)
            # Copy the rubric to a temporary location so the real canonical doc
            # cannot be touched by the test.
            duplicate = folder / "rubric.md"
            duplicate.write_text(paths["rubric"].read_text(encoding="utf-8-sig"), encoding="utf-8")
            paths["rubric"] = duplicate
            checks.freeze(paths, folder / "snapshot")
            # Progress edits elsewhere in the accuracy plan do not change
            # the canonical label rubric itself.
            with duplicate.open("a", encoding="utf-8") as file:
                file.write("\n# unrelated implementation status\n")
            self.assertTrue(checks.verify(folder / "snapshot" / "manifest.json")["hashesMatch"])
            # Changing the actual rubric section must fail closed.
            content = duplicate.read_text(encoding="utf-8")
            content = content.replace("### 4.6 Label rubric v1", "### 4.6 Label rubric v1 (amended)")
            duplicate.write_text(content, encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "rubric changed"):
                checks.verify(folder / "snapshot" / "manifest.json")


if __name__ == "__main__":
    unittest.main()