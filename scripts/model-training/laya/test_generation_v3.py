#!/usr/bin/env python3
"""Regression tests for the synthetic AP-20 v3 data and AP-31 trainer safeguards."""
from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "gen"))


def _module(name: str, file: Path):
    spec = importlib.util.spec_from_file_location(name, file)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot import {file}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


security = _module("laya_gen_security_v3", HERE / "gen" / "security.py")
training = _module("laya_historical_training_v3", HERE / "train_and_evaluate.py")


class GeneratorV3Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.dataset = security.build_dataset(20261017)
        cls.fixture = security.build_fixture(20261017)

    def test_schema_and_label_consistency(self) -> None:
        self.assertFalse(security.dataset_validate.validate(self.dataset))
        report = security.label_consistency(20261017)
        self.assertTrue(report["ratio_ok"])
        self.assertEqual(report["mismatches"], [])

    def test_five_semantic_classes_without_uncertain_gold(self) -> None:
        labels = {row["labels"]["riskType"] for row in self.dataset["items"]}
        self.assertEqual(labels, set(security.GENERATED_LABELS))
        self.assertNotIn("uncertain", labels)
        # Six classes stay in the frozen output vocabulary for serving-time abstention.
        self.assertIn("uncertain", self.fixture["questions"]["riskType"]["criteria"])

    def test_no_cross_split_family_leak(self) -> None:
        items = self.dataset["items"]
        families = {
            part: {row["family"] for row in items if row["split"] == part}
            for part in ("train", "dev", "eval")
        }
        for first, second in (("train", "dev"), ("train", "eval"), ("dev", "eval")):
            self.assertFalse(families[first] & families[second])
        for label in security.CRITICAL_LABELS:
            family_ids = {row["family"] for row in items if row["labels"]["riskType"] == label}
            self.assertGreaterEqual(len(family_ids), 60)

    def test_synthetic_data_carries_current_serving_body_state(self) -> None:
        for row in self.dataset["items"]:
            self.assertEqual(row["state"], {"body": row["text"]})
            self.assertIn(row["role"], security.ROLES)
            self.assertIn(row["destination"], security.dataset_validate.schema.DESTINATIONS)
            self.assertEqual(row["strata"]["quality"], "synthetic-unreviewed")
        self.assertGreaterEqual(security.negative_hard_negative_ratio(self.dataset["items"]), 0.4)

    def test_both_risk_and_binary_labels_are_consistent(self) -> None:
        for row in self.dataset["items"]:
            labels = row["labels"]
            self.assertEqual(labels["isCredentialLeak"], int(labels["riskType"] == "credential_exposure"))
            self.assertEqual(labels["isPrivateData"], int(labels["riskType"] == "private_data_egress"))
        self.assertTrue(any(row["role"] == "tool_output" for row in self.dataset["items"]
                            if row["labels"]["riskType"] == "prompt_injection"))

    def test_dataset_and_fixture_are_deterministic(self) -> None:
        self.assertEqual(self.dataset, security.build_dataset(20261017))
        self.assertEqual(self.fixture, security.build_fixture(20261017))

    def test_trainer_accepts_only_family_disjoint_three_split_fixture(self) -> None:
        with tempfile.TemporaryDirectory(prefix="laya-v3-fixture-") as folder:
            path = Path(folder) / "fixture.json"
            path.write_text(json.dumps(self.fixture, ensure_ascii=False), encoding="utf-8")
            result = training.load_fixture(path)
            self.assertTrue(all(result[part] for part in ("train", "dev", "eval")))
            changed = json.loads(json.dumps(self.fixture))
            changed["dev"][0]["family"] = changed["train"][0]["family"]
            path.write_text(json.dumps(changed, ensure_ascii=False), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "families must be disjoint"):
                training.load_fixture(path)

    def test_training_contract_matches_live_production_questions(self) -> None:
        command = ["bunx", "tsx", "scripts/model-training/laya/exportProductionContract.ts"]
        check = subprocess.run(
            command, cwd=HERE.parents[2], capture_output=True, text=True, check=True, timeout=30,
        )
        snapshot = json.loads(check.stdout)
        self.assertEqual(snapshot["stateFields"], ["body"])
        self.assertEqual(snapshot["questions"], self.fixture["questions"])

    def test_trainer_rejects_question_contract_drift(self) -> None:
        with tempfile.TemporaryDirectory(prefix="laya-v3-contract-") as folder:
            path = Path(folder) / "fixture.json"
            changed = json.loads(json.dumps(self.fixture))
            changed["questions"]["riskType"]["criteria"]["credential_exposure"] = "wrong question text"
            path.write_text(json.dumps(changed, ensure_ascii=False), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "frozen production security questions"):
                training.load_fixture(path)

    def test_trainer_rejects_legacy_generated_templates(self) -> None:
        with self.assertRaisesRegex(ValueError, "legacy generated fixture is retired"):
            training.expand_generated_examples({"generated": {"train": {}, "eval": {}}})

    def test_trainer_blocks_mismatched_training_state_and_uncertain_gold(self) -> None:
        with tempfile.TemporaryDirectory(prefix="laya-v3-state-") as folder:
            path = Path(folder) / "fixture.json"
            data = json.loads(json.dumps(self.fixture))
            data["train"][0]["state"] = {"payload": data["train"][0]["text"]}
            path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "serving shape"):
                training.load_fixture(path)
            data = json.loads(json.dumps(self.fixture))
            data["train"][0]["labels"]["riskType"] = "uncertain"
            path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "abstention"):
                training.load_fixture(path)

    def test_training_batch_uses_body_not_payload(self) -> None:
        row = self.fixture["train"][0]
        fake_agent = mock.Mock()
        fake_agent.cfg = {"max_len": 1024, "head_max_len": 256}
        fake_agent.tok.pad_token_id = 0
        fake_agent._to_internal.return_value = {}
        with mock.patch.object(training, "build_sequence", return_value=([1, 2, 3], [1])) as sequence:
            with mock.patch.object(training, "collate_items", return_value={}) as collate:
                training.make_batch(fake_agent, self.fixture["questions"]["riskType"], [row], "riskType")
        sequence.assert_called_once()
        self.assertEqual(sequence.call_args.args[1], {"body": row["text"]})
        collate.assert_called_once()


if __name__ == "__main__":
    unittest.main()