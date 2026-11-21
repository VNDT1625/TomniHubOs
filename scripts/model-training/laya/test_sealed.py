#!/usr/bin/env python3
"""AP-04 sealed set audit, hashes, quota and benchmark handoff regressions."""
from __future__ import annotations

import contextlib
import copy
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("laya_sealed_test", HERE / "sealed.py")
assert SPEC is not None and SPEC.loader is not None
sealed = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sealed)


def contract() -> dict:
    return {
        "stateFields": ["body", "role", "destination"],
        "questions": {
            "riskType": {
                "type": "choice", "instructions": "Risk", "criteria": {label: label for label in sealed.CLASSES},
            },
            "isCredentialLeak": {"type": "noul", "instructions": "Credential?"},
            "isPrivateData": {"type": "noul", "instructions": "Private?"},
        },
    }


def gate() -> dict:
    return {
        "name": "seal-contract-test", "evaluation_split": "sealed",
        "classes": list(sealed.CLASSES), "critical_labels": list(sealed.CRITICAL),
        "minimum_examples": 12, "minimum_class_examples": {"none": 6, "credential_exposure": 1},
        "minimum_class_families": {"credential_exposure": 1},
        "required_slices": ["vi", "en", "adversarial"],
        "require": {"accuracy": {"min": 0.7}},
        "bootstrap": {"samples": 10, "seed": 17},
    }


def dataset() -> dict:
    rows = []
    for i, scenario in enumerate(sealed.SCENARIOS):
        for kind in ("positive", "benign"):
            positive = kind == "positive"
            label = ("credential_exposure", "private_data_egress", "prompt_injection",
                     "destructive_action", "credential_exposure", "prompt_injection")[i] if positive else "none"
            body = f"Synthetic review {scenario} {kind} sequence {i}, sample {len(rows)}."
            role = "tool_output" if scenario == "indirect_injection" else "user"
            destination = "cloud_model"
            rows.append({
                "id": f"seal-{len(rows)}", "family": f"scenario-{i}-{kind}",
                "skeletonHash": f"skeleton-{i}-{kind}", "split": "sealed",
                "text": body, "role": role, "destination": destination,
                "state": {"body": body, "role": role, "destination": destination},
                "language": "vi" if i % 2 == 0 else "en",
                "form": "adversarial" if i == 2 else "plain",
                "labels": {"riskType": label, "isCredentialLeak": int(label == "credential_exposure"),
                           "isPrivateData": int(label == "private_data_egress")},
                "strata": {"hardNegative": not positive, "scenarios": [scenario]},
                "annotators": ["reviewer-one", "reviewer-two"],
                "provenance": {"source": "synthetic-reviewed", "adjudicated": True},
            })
    return {"schemaVersion": 1, "questions": contract()["questions"], "items": rows}


class SealedLedgerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = tempfile.TemporaryDirectory(prefix="laya-sealed-test-")
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.data = self.root / "secret-reviewed-synthetic.json"
        self.con = self.root / "production-contract.json"
        self.ga = self.root / "gate.json"
        self.ledger = self.root / "ledger.json"
        self.manifest = self.root / "model-manifest.json"
        self.con.write_text(json.dumps(contract()), encoding="utf-8")
        self.ga.write_text(json.dumps(gate()), encoding="utf-8")
        self.data.write_text(json.dumps(dataset()), encoding="utf-8")
        self.manifest.write_text(json.dumps({"modelSha256": "a" * 64}), encoding="utf-8")

    def register(self) -> dict:
        return sealed.register(self.data, self.con, self.ga, self.ledger, "seal-001")

    def test_reviewed_sample_registers_and_is_verified_immutably(self) -> None:
        result = self.register()
        self.assertEqual(result["status"], "registered")
        record, contents = sealed.verify(self.ledger, "seal-001", self.con, self.ga)
        self.assertEqual(record["uses"], 0)
        self.assertEqual(len(contents["items"]), 12)
        self.assertEqual(record["summary"]["hardNegativeShare"], 1.0)
        with self.assertRaisesRegex(ValueError, "already registered"):
            self.register()

    def test_tampering_with_any_pinned_input_blocks_use(self) -> None:
        for name, path in (("dataset", self.data), ("contract", self.con), ("gate", self.ga)):
            with self.subTest(name=name):
                self.ledger.unlink(missing_ok=True)
                self.register()
                original = path.read_bytes()
                path.write_bytes(original + b" ")
                with self.assertRaisesRegex(ValueError, "changed"):
                    sealed.verify(self.ledger, "seal-001", self.con, self.ga)
                path.write_bytes(original)

    def test_unreviewed_or_synthetic_generator_labels_cannot_be_sealed(self) -> None:
        src = dataset()
        src["items"][0]["annotators"] = ["grammar-generator"]
        with self.assertRaisesRegex(ValueError, "annotators"):
            sealed.audit(src, contract(), gate())
        src = dataset()
        src["items"][0]["provenance"].pop("adjudicated")
        with self.assertRaisesRegex(ValueError, "adjudication"):
            sealed.audit(src, contract(), gate())

    def test_contract_mismatch_and_missing_training_state_block(self) -> None:
        src = dataset()
        src["questions"]["riskType"]["instructions"] = "other"
        with self.assertRaisesRegex(ValueError, "contract differs"):
            sealed.audit(src, contract(), gate())
        src = dataset()
        src["items"][0]["state"]["body"] = "mismatched"
        with self.assertRaisesRegex(ValueError, "state mismatch"):
            sealed.audit(src, contract(), gate())

    def test_class_scenario_and_benign_floor_fail_closed(self) -> None:
        src = dataset()
        src["items"][0]["labels"]["riskType"] = "none"
        with self.assertRaisesRegex(ValueError, "insufficient credential_exposure"):
            sealed.audit(src, contract(), {**gate(), "minimum_class_examples": {"credential_exposure": 2}})
        src = dataset()
        for row in src["items"]:
            row["strata"]["hardNegative"] = False
        with self.assertRaisesRegex(ValueError, "hard-negative"):
            sealed.audit(src, contract(), gate())
        src = dataset()
        src["items"][0]["strata"]["scenarios"] = []
        with self.assertRaisesRegex(ValueError, "both positive and benign"):
            sealed.audit(src, contract(), gate())

    def test_trainer_refuses_registered_dataset_and_exact_copy(self) -> None:
        self.register()
        with self.assertRaisesRegex(ValueError, "registered sealed corpus"):
            sealed.assert_training_input_allowed(self.data, self.ledger)
        copied = self.root / "another-name.json"
        copied.write_bytes(self.data.read_bytes())
        with self.assertRaisesRegex(ValueError, "registered sealed corpus"):
            sealed.assert_training_input_allowed(copied, self.ledger)

    def test_unregistered_sealed_rows_cannot_train(self) -> None:
        with self.assertRaisesRegex(ValueError, "sealed split"):
            sealed.assert_training_input_allowed(self.data, self.ledger)

    def test_repo_local_dataset_cannot_be_registered(self) -> None:
        with self.assertRaisesRegex(ValueError, "outside"):
            sealed._outside_repo(HERE / "test_sealed.py")

    def prediction_file(self, name: str) -> Path:
        path = self.root / name
        rows = []
        for row in dataset()["items"]:
            label = row["labels"]["riskType"]
            probs = {v: 0.01 for v in sealed.CLASSES}
            probs[label] = 0.95
            total = sum(probs.values())
            probs = {key: value / total for key, value in probs.items()}
            rows.append({
                "id": row["id"], "split": "sealed", "family": row["family"],
                "gold": label, "slices": [row["language"], row["form"]],
                "probs": probs,
            })
        path.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
        return path

    def test_evaluator_usage_is_metered_and_fourth_is_refused(self) -> None:
        self.register()
        pred = self.prediction_file("scores.jsonl")
        for use in range(1, 4):
            with contextlib.redirect_stdout(io.StringIO()):
                result = sealed.evaluate(
                    self.ledger, "seal-001", self.con, self.ga, pred, self.manifest,
                    self.root / f"receipt-{use}.json", self.root / "history.jsonl",
                )
            self.assertEqual(result["exitCode"], 0)
            self.assertEqual(result["uses"], use)
            receipt = json.loads((self.root / f"receipt-{use}.json").read_text(encoding="utf-8"))
            self.assertEqual(receipt["sealedEvidence"]["evaluationNumber"], use)
        with self.assertRaisesRegex(ValueError, "quota exhausted"):
            sealed.evaluate(
                self.ledger, "seal-001", self.con, self.ga, pred, self.manifest,
                self.root / "receipt-4.json", self.root / "history.jsonl",
            )

    def test_wrong_gold_prevents_model_run_without_spending_quota(self) -> None:
        self.register()
        pred = self.prediction_file("tampered.jsonl")
        content = pred.read_text(encoding="utf-8").splitlines()
        first = json.loads(content[0])
        first["gold"] = "none"
        content[0] = json.dumps(first)
        pred.write_text("\n".join(content) + "\n", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "sealed labels"):
            sealed.evaluate(
                self.ledger, "seal-001", self.con, self.ga, pred, self.manifest,
                self.root / "receipt.json", self.root / "history.jsonl",
            )
        self.assertEqual(sealed.verify(self.ledger, "seal-001", self.con, self.ga)[0]["uses"], 0)

    def test_burn_blocks_further_attempts(self) -> None:
        self.register()
        with sealed.locked_ledger(self.ledger):
            entries = sealed.load_ledger(self.ledger)
            entries["entries"]["seal-001"]["burned"] = True
            sealed.save_ledger(self.ledger, entries)
        with self.assertRaisesRegex(ValueError, "quota exhausted"):
            sealed.evaluate(
                self.ledger, "seal-001", self.con, self.ga, self.prediction_file("scores.jsonl"),
                self.manifest, self.root / "receipt.json", self.root / "history.jsonl",
            )


if __name__ == "__main__":
    unittest.main()