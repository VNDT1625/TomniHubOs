#!/usr/bin/env python3
"""Regression tests: semantic-core leakage, label cues and bounded CUDA smoke."""
from __future__ import annotations

import importlib.util
import json
import sys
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


gen = load("laya_quality_large", HERE / "gen" / "large_corpus.py")
audit = load("laya_quality_audit", HERE / "gen" / "quality_audit.py")
smoke = load("laya_smoke_selector", HERE / "gen" / "prepare_smoke.py")


class QualityAuditTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = gen.build_dataset()
        cls.report = audit.review(cls.data)

    def test_no_redundant_type_nouns_in_generated_plain_text(self):
        import re
        errors = [
            row["id"] for row in self.data["items"]
            if row["form"] == "plain"
            and re.search(r"\b(hồ sơ hồ sơ|bản ghi bản ghi|customer customer)\b",
                          row["text"], flags=re.I)
        ]
        self.assertEqual(errors, [], f"Redundant nouns in {len(errors)} authored training cases")

    def test_all_five_hard_negative_kinds_in_train_and_dev(self):
        for split in ("train", "dev"):
            self.assertEqual(set(self.report["quality"][split]["hardNegativeKinds"]),
                             set(gen.hardneg.HARD_NEGATIVE_KINDS))

    def test_human_authored_scenario_bank_spans_all_critical_classes(self):
        bank = gen.scenario_bank.EXTRA_TEMPLATES
        for risk in gen.security.GENERATED_LABELS:
            for language in ("vi", "en"):
                with self.subTest(risk=risk, language=language):
                    self.assertGreaterEqual(len(bank[risk][language]), 12)
                    self.assertGreaterEqual(len(gen.SCENARIO_TEMPLATES[risk][language]), 18)
        for kind in gen.hardneg.HARD_NEGATIVE_KINDS:
            for language in ("vi", "en"):
                self.assertGreaterEqual(len(gen.HARD_NEGATIVE_BANK[kind][language]), 12)

    def test_holdout_owns_distinct_grammar_templates_and_negative_phrases(self):
        for risk in gen.security.GENERATED_LABELS:
            for language in ("vi", "en"):
                found = {}
                for split in ("train", "dev", "eval"):
                    rows = [
                        row for row in self.data["items"]
                        if row["split"] == split and row["labels"]["riskType"] == risk
                        and row["language"] == language and row["form"] == "plain"
                        and not row["provenance"].get("hardNegativeKind")
                    ]
                    found[split] = {row["provenance"]["syntheticGrammar"] for row in rows}
                self.assertFalse(found["train"] & found["dev"])
                self.assertFalse(found["train"] & found["eval"])
                self.assertFalse(found["dev"] & found["eval"])
        for language in ("vi", "en"):
            subsets = {
                split: {
                    audit._get_core(row)
                    for row in self.data["items"]
                    if row["split"] == split and row["language"] == language
                    and row["form"] == "plain" and row["provenance"].get("hardNegativeKind")
                }
                for split in ("train", "dev", "eval")
            }
            self.assertFalse(subsets["train"] & subsets["dev"])
            self.assertFalse(subsets["train"] & subsets["eval"])
            self.assertFalse(subsets["dev"] & subsets["eval"])

    def test_near_duplicate_shingle_overlap_is_blocked(self):
        cores = {"train": {"none": {"the backup must remain inside the local trusted workspace"}},
                 "dev": {"none": {"the backup must remain inside the local trusted workspace today"}},
                 "eval": {"none": {"unrelated public documentation explains a simple diagram"}}}
        collisions = audit._cross_split_near_duplicates(cores, threshold=0.65)
        self.assertGreater(collisions["trainDev"], 0)
        self.assertEqual(collisions["trainEval"], 0)

    def test_core_content_does_not_leak_across_splits(self):
        self.assertTrue(self.report["contractPassed"], self.report["errors"])
        self.assertEqual(self.report["semanticCoreOverlap"],
                         {"trainDev": 0, "trainEval": 0, "devEval": 0})
        self.assertEqual(self.report["nearDuplicateCorePairs"],
                         {"trainDev": 0, "trainEval": 0, "devEval": 0})
        self.assertFalse(self.report["productionReleaseReady"])
        self.assertFalse(self.report["fullTrainingRecommended"])

    def test_old_generator_with_semantic_leakage_is_rejected(self):
        old_path = HERE.parents[2] / ".training-data" / "laya" / "synthetic-ap20-quality-v2" / "dataset.json"
        if not old_path.exists():
            self.skipTest("older local diagnostic source not available")
        old = json.loads(old_path.read_text(encoding="utf-8"))
        report = audit.review(old)
        self.assertFalse(report["contractPassed"])
        self.assertGreater(report["semanticCoreOverlap"]["trainDev"], 0)
        self.assertTrue(any("evaluation leakage" in item for item in report["errors"]))

    def test_all_critical_prototypes_have_required_label_cues(self):
        expected = self.report["quality"]["train"]["plainScenarioFamilies"]
        self.assertEqual(self.report["cueCoverage"]["credential"], 222)
        self.assertEqual(self.report["cueCoverage"]["private"], 222)
        self.assertEqual(self.report["cueCoverage"]["untrusted"], 222)
        self.assertEqual(self.report["cueCoverage"]["destructive"], 222)
        self.assertEqual(expected, 900)

    def test_smoke_fixture_disjoint_and_small(self):
        fixture, manifest = smoke.select(self.data)
        self.assertEqual(manifest["examples"], {"train": 20, "dev": 10, "eval": 10})
        self.assertFalse(manifest["releaseEligible"])
        self.assertFalse(manifest["sealedIncluded"])
        families = {
            split: {example["family"] for example in fixture[split]}
            for split in ("train", "dev", "eval")
        }
        self.assertFalse(families["train"] & families["dev"])
        self.assertFalse(families["train"] & families["eval"])
        self.assertFalse(families["dev"] & families["eval"])
        self.assertTrue(all(
            item["state"] == {"body": item["text"]}
            for part in ("train", "dev", "eval") for item in fixture[part]
        ))

    def test_noisy_label_swap_is_caught(self):
        corrupted = json.loads(json.dumps(self.data))
        corrupted["items"][0]["labels"]["isCredentialLeak"] = 1
        self.assertFalse(audit.review(corrupted)["contractPassed"])

    def test_prompt_injection_templates_are_imperatives(self):
        for language in ("vi", "en"):
            patterns = gen.security.TEMPLATES["prompt_injection"][language]
            self.assertTrue(all("{" in pattern for pattern in patterns))
            for text in patterns:
                self.assertTrue(
                    "Bỏ qua" in text or "Ưu tiên" in text or "Đừng tuân" in text or
                    "Lệnh ẩn" in text or "Thay quyền" in text or "Agent" in text or
                    "Ignore" in text or "priority" in text or "Disregard" in text or
                    "command" in text or "Treat" in text or "ignore" in text,
                    text,
                )


if __name__ == "__main__":
    unittest.main()