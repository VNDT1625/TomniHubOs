#!/usr/bin/env python3
"""Release evidence stays fail-closed, synthetic model probes cannot ship."""
from __future__ import annotations
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "gates"))
import release_preflight as gate


def example_receipts():
    quality = {
        "status": "synthetic_diagnostic_only", "contractPassed": True,
        "reviewedGold": 0, "fullTrainingRecommended": False,
        "semanticCoreOverlap": {"trainDev": 0, "trainEval": 0, "devEval": 0},
    }
    baseline = {
        "status": "synthetic_diagnostic_only",
        "challengeIsAIAuthoredNotHumanReviewed": True,
        "results": {
            "scrubbed_artificial_identifiers": {
                "scores": {"eval": {"macroF1": 0.97}, "challenge": {"macroF1": 0.80}}
            }
        },
    }
    gpu = {
        "status": "failed_dev_quality_gate",
        "metrics": {"baseline": {"dev_quality": {"risk_accuracy": 0.2}},
                    "candidate": {"quality": {"risk_accuracy": 0.25, "accuracy": 0.27,
                                               "jointSecurity": {"doubleMiss": 3, "doubleMissRate": 0.375}}}},
        "gpu_memory": {"peak_reserved_mb": 1560},
        "elapsed_seconds": 43.0,
    }
    contract = {
        "kind": "CURRENT_SOURCE_SNAPSHOT_NOT_ACCEPTANCE",
        "stateFields": ["body"],
        "requiredStateFields": ["body", "role", "destination"],
    }
    return [quality, baseline, gpu, contract]


class PreflightTests(unittest.TestCase):
    def test_actual_synthetic_only_diagnostics_block_release(self):
        report = gate.decide(*example_receipts())
        self.assertEqual(report["status"], "BLOCKED")
        self.assertEqual(len(report["blockers"]), 5)
        self.assertEqual(report["goldCountVerified"], 0)
        self.assertFalse(report["candidateActivated"])
        self.assertTrue(report["notAnAutomaticShipGateApproval"])

    def test_model_comparison_uses_same_dev_split(self):
        report = gate.decide(*example_receipts())
        self.assertAlmostEqual(report["gpuRiskAccuracyChangeOnSameDev"], 0.05)
        self.assertAlmostEqual(report["gpuBaselineSameDevRiskAccuracy"], 0.2)
        self.assertEqual(report["gpuPeakReservedMb"], 1560)
        self.assertEqual(report["gpuJointSecurityDiagnostic"]["doubleMiss"], 3)

    def test_perfect_synthetic_report_cannot_approve_without_sealed_parity(self):
        quality, baseline, gpu, contract = example_receipts()
        quality["reviewedGold"] = 1800
        quality["fullTrainingRecommended"] = True
        contract["stateFields"] = contract["requiredStateFields"]
        gpu["status"] = "passed_dev_only_inactive_candidate"
        gpu["checkpoint"] = {"path": "inactive-test-checkpoint"}
        report = gate.decide(quality, baseline, gpu, contract)
        self.assertEqual(report["status"], "BLOCKED")
        self.assertIn("int8_parity_and_independent_sealed_runtime_gates_unverified", report["blockers"])

    def test_bad_source_quality_is_exposed(self):
        quality, baseline, gpu, contract = example_receipts()
        quality["contractPassed"] = False
        report = gate.decide(quality, baseline, gpu, contract)
        self.assertIn("synthetic_dataset_fails_schema_or_semantic_leakage_audit", report["blockers"])

    def test_missing_off_grammar_comparison_is_refused(self):
        quality, baseline, gpu, contract = example_receipts()
        baseline["results"]["scrubbed_artificial_identifiers"]["scores"].pop("challenge")
        with self.assertRaisesRegex(ValueError, "off-grammar"):
            gate.decide(quality, baseline, gpu, contract)

    def test_spoofed_independent_human_label_flag_is_refused(self):
        quality, baseline, gpu, contract = example_receipts()
        baseline["challengeIsAIAuthoredNotHumanReviewed"] = False
        with self.assertRaisesRegex(ValueError, "incomplete"):
            gate.decide(quality, baseline, gpu, contract)

    def test_unrecognized_model_release_status_fails_closed(self):
        quality, baseline, gpu, contract = example_receipts()
        gpu["status"] = "ship_it"
        with self.assertRaisesRegex(ValueError, "incomplete"):
            gate.decide(quality, baseline, gpu, contract)

    def test_missing_candidate_checkpoint_still_blocks(self):
        quality, baseline, gpu, contract = example_receipts()
        gpu["status"] = "passed_dev_only_inactive_candidate"
        report = gate.decide(quality, baseline, gpu, contract)
        self.assertIn("candidate_checkpoint_absent_even_after_dev_status", report["blockers"])


if __name__ == "__main__":
    unittest.main()