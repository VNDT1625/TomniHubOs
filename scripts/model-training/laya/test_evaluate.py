#!/usr/bin/env python3
"""Regression tests for Laya AP-02 fail-closed evaluation (synthetic fixtures only)."""

from __future__ import annotations

import contextlib
import copy
import importlib.util
import io
import json
import math
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("evaluate.py")
SPEC = importlib.util.spec_from_file_location("laya_evaluator_under_test", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Laya evaluator unavailable")
eval_module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(eval_module)


class LayaEvaluatorContractTests(unittest.TestCase):
    def setUp(self) -> None:
        self.raw = eval_module._toy_records()
        self.gate = {
            "classes": list(eval_module.TOY_CLASSES),
            "critical_labels": list(eval_module.TOY_CRITICAL),
            "evaluation_split": "eval",
            "bootstrap": {"samples": 10, "seed": 7},
        }

    def rows(self) -> list[dict]:
        return [eval_module.normalize_record(row, index) for index, row in enumerate(self.raw)]

    def test_train_rows_never_influence_acceptance_accuracy(self) -> None:
        held_out = eval_module.validate_records(self.rows(), self.gate)
        self.assertEqual(len(held_out), 6)
        self.assertEqual(eval_module.compute_metrics(held_out, self.gate)["accuracy"]["value"], 0.833333)
        baseline = eval_module.baselines(self.rows(), self.gate, 7)
        self.assertEqual(baseline["majority"]["accuracy"], 0.5)

    def test_probability_must_be_finite_bounded_and_normalized(self) -> None:
        for value in (math.nan, math.inf, -0.1, 1.1, True):
            with self.subTest(value=value):
                bad = copy.deepcopy(self.raw[0])
                bad["probs"]["none"] = value
                with self.assertRaises(ValueError):
                    eval_module.normalize_record(bad, 0)
        bad = copy.deepcopy(self.raw[0])
        bad["probs"] = {"none": 0.4, "credential_exposure": 0.3}
        with self.assertRaisesRegex(ValueError, "sum to 1"):
            eval_module.normalize_record(bad, 0)

    def test_direct_prediction_confidence_is_bounded(self) -> None:
        for bad_confidence in (math.nan, math.inf, -0.01, 1.01, True):
            with self.subTest(value=bad_confidence):
                raw = {
                    "id": "case", "family": "fam", "split": "eval",
                    "gold": "none", "predicted": "none", "confidence": bad_confidence,
                }
                with self.assertRaises(ValueError):
                    eval_module.normalize_record(raw, 0)

    def test_family_and_split_are_explicit(self) -> None:
        for missing in ("family", "split"):
            with self.subTest(missing=missing):
                raw = copy.deepcopy(self.raw[0])
                del raw[missing]
                with self.assertRaises(ValueError):
                    eval_module.normalize_record(raw, 0)

    def test_duplicate_ids_rejected(self) -> None:
        rows = self.rows()
        rows[1]["id"] = rows[0]["id"]
        with self.assertRaisesRegex(ValueError, "duplicate"):
            eval_module.validate_records(rows, self.gate)

    def test_family_cross_split_rejected(self) -> None:
        rows = self.rows()
        rows[6]["family"] = rows[0]["family"]
        with self.assertRaisesRegex(ValueError, "family crosses"):
            eval_module.validate_records(rows, self.gate)

    def test_unknown_label_and_probability_class_rejected(self) -> None:
        for key, value in (("gold", "unreviewed"), ("predicted", "unreviewed")):
            with self.subTest(key=key):
                rows = self.rows()
                rows[0][key] = value
                with self.assertRaisesRegex(ValueError, "unknown"):
                    eval_module.validate_records(rows, self.gate)
        rows = self.rows()
        rows[0]["probs"]["unknown"] = 0.0
        with self.assertRaisesRegex(ValueError, "unknown probability"):
            eval_module.validate_records(rows, self.gate)

    def test_direct_sealed_gate_execution_is_forbidden(self) -> None:
        with tempfile.TemporaryDirectory(prefix="laya-sealed-entry-") as temp:
            root = Path(temp)
            pred = root / "pred.jsonl"
            pred.write_text("\\n".join(json.dumps(row) for row in self.raw) + "\\n", encoding="utf-8")
            gate = root / "gate.json"
            gate.write_text(json.dumps({"classes": list(eval_module.TOY_CLASSES), "evaluation_split": "sealed"}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "metered sealed.py"):
                eval_module.run(pred, gate, root / "receipt.json", root / "history.jsonl")
            self.assertFalse((root / "receipt.json").exists())

    def test_production_gate_needs_a_sealed_split(self) -> None:
        prod = json.loads((SCRIPT.parent / "gates" / "security-v1.json").read_text(encoding="utf-8"))
        self.assertEqual(prod["evaluation_split"], "sealed")
        # Isolate the split check; the full production gate also requires all-class probabilities.
        prod["require_probabilities"] = False
        prod["classes"] = list(eval_module.TOY_CLASSES)
        with self.assertRaisesRegex(ValueError, "no held-out sealed"):
            eval_module.validate_records(self.rows(), prod)

    def test_minimum_coverage_and_class_recall_fail_closed(self) -> None:
        held_out = eval_module.validate_records(self.rows(), self.gate)
        metrics = eval_module.compute_metrics(held_out, self.gate)
        gate = {
            **self.gate,
            "minimum_examples": 240,
            "minimum_families": 30,
            "minimum_class_examples": {"credential_exposure": 30},
            "minimum_class_families": {"credential_exposure": 30},
            "required_slices": ["vi", "en", "adversarial"],
            "require": {"per_class.credential_exposure.recall": {"min": 0.95}},
        }
        failures = eval_module.check_gate(metrics, gate)
        names = {item["metric"] for item in failures}
        self.assertTrue({
            "examples", "families", "per_class.credential_exposure.support",
            "per_class.credential_exposure.families", "per_slice.adversarial",
        }.issubset(names))

    def test_production_gate_rejects_incomplete_probability_vectors(self) -> None:
        rows = self.rows()
        rows[0]["probs"] = {"none": 1.0}
        gate = {**self.gate, "require_probabilities": True}
        with self.assertRaisesRegex(ValueError, "complete class probabilities"):
            eval_module.validate_records(rows, gate)
        rows = self.rows()
        rows[0]["has_probabilities"] = False
        with self.assertRaisesRegex(ValueError, "complete class probabilities"):
            eval_module.validate_records(rows, gate)

    def test_missing_slice_denominators_are_not_counted_as_success(self) -> None:
        rows = self.rows()
        held_out = eval_module.validate_records(rows, self.gate)
        metrics = eval_module.compute_metrics(held_out, self.gate)
        gate = {
            **self.gate,
            "per_slice": {
                "critical_recall": {"min": 0.0},
                "false_block_rate": {"max": 1.0},
            },
        }
        failures = eval_module.check_gate(metrics, gate)
        self.assertTrue(
            any(entry["reason"] == "no critical cases" for entry in failures if "reason" in entry)
        )
        self.assertTrue(
            any(entry["reason"] == "no benign cases" for entry in failures if "reason" in entry)
        )

    def test_invalid_predictions_cannot_write_pass_receipt(self) -> None:
        with tempfile.TemporaryDirectory(prefix="laya-eval-contract-") as temp:
            root = Path(temp)
            predictions = root / "predictions.jsonl"
            rows = copy.deepcopy(self.raw)
            rows[6]["probs"]["none"] = float("nan")
            predictions.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
            gate = root / "gate.json"
            gate.write_text(json.dumps(self.gate), encoding="utf-8")
            receipt = root / "receipt.json"
            history = root / "history.jsonl"
            with contextlib.redirect_stderr(io.StringIO()):
                code = eval_module.main([
                    "--predictions", str(predictions), "--gate", str(gate),
                    "--receipt", str(receipt), "--history", str(history),
                ])
            self.assertEqual(code, 2)
            self.assertFalse(receipt.exists())
            self.assertFalse(history.exists())


if __name__ == "__main__":
    unittest.main()