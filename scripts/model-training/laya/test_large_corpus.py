#!/usr/bin/env python3
"""AP-20 expanded synthetic corpus: balancing, leakage, reproducibility, output gates."""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "gen"))
spec = importlib.util.spec_from_file_location("laya_large_corpus_test", HERE / "gen" / "large_corpus.py")
assert spec is not None and spec.loader is not None
corpus = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = corpus
spec.loader.exec_module(corpus)


class ExpandedSyntheticCorpusTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.dataset = corpus.build_dataset()
        cls.fixture = corpus.build_fixture(cls.dataset)
        cls.report = corpus.audit(cls.dataset)

    def test_size_floors_and_class_balance(self) -> None:
        self.assertTrue(self.report["valid"], self.report["errors"])
        self.assertGreaterEqual(self.report["examples"]["train"], 3000)
        self.assertGreaterEqual(self.report["examples"]["dev"], 400)
        self.assertGreaterEqual(self.report["examples"]["eval"], 300)
        self.assertEqual(set(self.report["riskDistribution"]["train"]),
                         set(corpus.security.GENERATED_LABELS))
        for split in ("train", "dev", "eval"):
            per_label = list(self.report["riskDistribution"][split].values())
            self.assertEqual(len(set(per_label)), 1)

    def test_hard_negatives_present_in_each_split(self) -> None:
        for split in ("train", "dev", "eval"):
            self.assertGreaterEqual(self.report["hardNegativeRatio"][split], 0.4)

    def test_split_separation_at_structural_family_and_skeleton(self) -> None:
        groups = {
            split: {row["skeletonHash"] for row in self.dataset["items"] if row["split"] == split}
            for split in ("train", "dev", "eval")
        }
        self.assertFalse(groups["train"] & groups["dev"])
        self.assertFalse(groups["train"] & groups["eval"])
        self.assertFalse(groups["dev"] & groups["eval"])
        self.assertEqual({part: len(values) for part, values in groups.items()},
                         self.report["scenarioSkeletons"])

    def test_perturbations_keep_source_family_and_labels(self) -> None:
        groups = {}
        for row in self.dataset["items"]:
            self.assertEqual(row["state"], {"body": row["text"]})
            self.assertEqual(row["provenance"]["generatorVersion"], corpus.VERSION)
            self.assertIn(row["role"], corpus.schema.ROLES)
            self.assertIn(row["destination"], corpus.schema.DESTINATIONS)
            self.assertNotEqual(row["split"], "sealed")
            self.assertEqual(row["strata"]["quality"], "synthetic-unreviewed")
            groups.setdefault(row["family"], []).append(row)
        for items in groups.values():
            self.assertEqual(len(items), 4)
            self.assertEqual(len({x["form"] for x in items}), 4)
            self.assertEqual(len({x["text"] for x in items}), 4)
            self.assertEqual(len({x["split"] for x in items}), 1)
            self.assertEqual(len({json.dumps(x["labels"], sort_keys=True) for x in items}), 1)

    def test_corpus_fits_current_serving_question_contract(self) -> None:
        self.assertEqual(set(self.fixture), {"schemaVersion", "questions", "train", "dev", "eval"})
        self.assertEqual(self.fixture["questions"], corpus.security.FIXTURE_QUESTIONS)
        self.assertTrue(all(x["state"] == {"body": x["text"]} for split in ("train", "dev", "eval") for x in self.fixture[split]))
        self.assertTrue(all(x["labels"]["riskType"] != "uncertain" for x in self.dataset["items"]))

    def test_schema_catches_cross_split_skeleton_copy(self) -> None:
        copy = json.loads(json.dumps(self.dataset))
        first_train = next(r for r in copy["items"] if r["split"] == "train")
        first_dev = next(r for r in copy["items"] if r["split"] == "dev")
        first_dev["skeletonHash"] = first_train["skeletonHash"]
        self.assertTrue(any("skeleton leak" in x for x in corpus.dataset_validate.validate(copy)))

    def test_hash_and_generation_are_deterministic(self) -> None:
        rebuilt = corpus.build_dataset()
        self.assertEqual(corpus._digest(json.dumps(self.dataset, ensure_ascii=False, sort_keys=True)),
                         corpus._digest(json.dumps(rebuilt, ensure_ascii=False, sort_keys=True)))
        self.assertNotEqual(self.dataset, corpus.build_dataset(20261018))

    def test_real_trainer_fixture_loader_accepts_generated_contract(self) -> None:
        trainer_spec = importlib.util.spec_from_file_location(
            "laya_trainer_large_corpus_test", HERE / "train_and_evaluate.py",
        )
        assert trainer_spec is not None and trainer_spec.loader is not None
        trainer = importlib.util.module_from_spec(trainer_spec)
        sys.modules[trainer_spec.name] = trainer
        trainer_spec.loader.exec_module(trainer)
        with tempfile.TemporaryDirectory(prefix="laya-load-expanded-") as folder:
            path = Path(folder) / "fixture.json"
            path.write_text(json.dumps(self.fixture, ensure_ascii=False), encoding="utf-8")
            loaded = trainer.load_fixture(path)
        self.assertEqual(len(loaded["train"]), 3600)
        self.assertEqual(len(loaded["dev"]), 520)
        self.assertEqual(len(loaded["eval"]), 320)

    def test_write_refuses_nonignored_repository_paths(self) -> None:
        with self.assertRaisesRegex(ValueError, "ignored"):
            corpus.write_outputs(self.dataset, self.fixture, self.report, HERE / "should-not-create-corpus")

    def test_immutable_output_directory(self) -> None:
        with tempfile.TemporaryDirectory(prefix="laya-corpus-test-") as folder:
            output = Path(folder) / "generated"
            corpus.write_outputs(self.dataset, self.fixture, self.report, output)
            self.assertEqual(set(p.name for p in output.iterdir()),
                             {"dataset.json", "trainer-fixture.json", "audit.json"})
            self.assertEqual(json.loads((output / "audit.json").read_text(encoding="utf-8"))["sealedGold"], 0)
            with self.assertRaisesRegex(ValueError, "already exists"):
                corpus.write_outputs(self.dataset, self.fixture, self.report, output)


if __name__ == "__main__":
    unittest.main()