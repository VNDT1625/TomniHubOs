#!/usr/bin/env python3
"""Safety and stratification tests for local human-review candidate handoff."""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
for folder in (HERE / "gen", HERE / "label"):
    sys.path.insert(0, str(folder))


def load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    result = importlib.util.module_from_spec(spec)
    sys.modules[name] = result
    spec.loader.exec_module(result)
    return result


generator = load("laya_sample_review_gen", HERE / "gen" / "large_corpus.py")
sampling = load("laya_sample_review_cli", HERE / "label" / "sample_review.py")


class BalancedReviewSamplingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.data = generator.build_dataset(20261017)

    def test_100_blind_balanced_train_cases(self):
        pack, meta = sampling.sample_cases(self.data)
        self.assertEqual(meta["examples"], 100)
        self.assertEqual(meta["uniqueTrainFamilies"], 100)
        self.assertEqual(meta["languageCounts"], {"vi": 50, "en": 50})
        self.assertFalse(meta["reviewedByHumans"])
        self.assertEqual(meta["sealedGold"], 0)
        self.assertEqual(len(pack["queue"]), 100)
        self.assertTrue(all("labels" not in record for record in pack["queue"]))
        self.assertTrue(all(record["reviewedLabels"] is None for record in pack["queue"]))
        by_id = {row["id"]: row for row in self.data["items"]}
        counts = {}
        none_hard = {"vi": 0, "en": 0}
        for row in pack["queue"]:
            source = by_id[row["id"]]
            self.assertEqual(source["split"], "train")
            self.assertEqual(source["form"], "plain")
            key = (source["labels"]["riskType"], source["language"])
            counts[key] = counts.get(key, 0) + 1
            if source["labels"]["riskType"] == "none" and source["strata"]["hardNegative"]:
                none_hard[source["language"]] += 1
        self.assertTrue(all(counts[(risk, language)] == 10
                            for risk in generator.security.GENERATED_LABELS
                            for language in ("vi", "en")))
        self.assertEqual(none_hard, {"vi": 5, "en": 5})

    def test_deterministic_without_exposing_review_labels(self):
        first, _ = sampling.sample_cases(self.data, seed=24)
        second, _ = sampling.sample_cases(self.data, seed=24)
        third, _ = sampling.sample_cases(self.data, seed=25)
        self.assertEqual(first, second)
        self.assertNotEqual(first["queue"], third["queue"])

    def test_reject_bad_sample_count(self):
        for count in (-1, 0, 3, 101, 200):
            with self.subTest(count=count), self.assertRaises(ValueError):
                sampling.sample_cases(self.data, per_class_language=count)

    def test_refuse_outdated_unreviewed_corpus(self):
        changed = json.loads(json.dumps(self.data))
        changed["items"][0]["provenance"]["generatorVersion"] = "outdated"
        with self.assertRaisesRegex(ValueError, "up-to-date"):
            sampling.sample_cases(changed)

    def test_reject_true_sealed_or_user_data(self):
        changed = json.loads(json.dumps(self.data))
        changed["items"][0]["split"] = "sealed"
        with self.assertRaisesRegex(ValueError, "sealed"):
            sampling.sample_cases(changed)
        changed = json.loads(json.dumps(self.data))
        changed["items"][0]["provenance"]["source"] = "user-log"
        with self.assertRaisesRegex(ValueError, "synthetic"):
            sampling.sample_cases(changed)

    def test_output_is_external_immutable_and_unlabelled(self):
        pack, _ = sampling.sample_cases(self.data, per_class_language=2)
        with tempfile.TemporaryDirectory(prefix="laya-review-sample-") as root:
            path = Path(root) / "pack"
            sampling.write_queue(pack, path)
            self.assertEqual({item.name for item in path.iterdir()},
                             {"blind-train-review.jsonl", "manifest.json"})
            records = [json.loads(line) for line in
                       (path / "blind-train-review.jsonl").read_text(encoding="utf-8").splitlines()]
            self.assertEqual(len(records), 20)
            self.assertTrue(all("labels" not in record for record in records))
            with self.assertRaisesRegex(ValueError, "already exists"):
                sampling.write_queue(pack, path)
        with self.assertRaisesRegex(ValueError, "outside"):
            sampling.write_queue(pack, HERE / "inside-repo-sample")


if __name__ == "__main__":
    unittest.main()
