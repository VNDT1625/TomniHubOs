#!/usr/bin/env python3
"""Unattended one-shot QA runner does not bypass gold / deployment blocks."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(HERE))
import run_unattended_qa as qa


class UnattendedQATests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = REPO / ".training-data" / "laya" / "synthetic-ap20-typed-inert-v1" / "dataset.json"
        cls.receipt = REPO / ".training-data" / "laya" / "training-pilot-typed-inert-2step-same-dev" / "receipt.json"

    def test_untrusted_input_source_is_refused(self):
        with self.assertRaisesRegex(ValueError, "synthetic dataset"):
            qa.run(REPO / "scripts" / "model-training" / "laya" / "DATA_PIPELINE.md",
                   REPO / ".training-data" / "not-created-review", self.receipt, None, False)

    def test_refuses_missing_gpu_evidence(self):
        with self.assertRaisesRegex(ValueError, "exactly one"):
            qa.run(self.data, REPO / ".training-data" / "not-created-review", None, None, False)

    def test_refuses_fake_gpu_checkpoint(self):
        with self.assertRaisesRegex(ValueError, "compatible local checkpoint"):
            qa.run(self.data, REPO / ".training-data" / "not-created-review",
                   None, REPO / "missing-base-checkpoint", True)

    def test_refuses_internal_repo_report_output(self):
        with self.assertRaisesRegex(ValueError, "ignored"):
            qa.run(self.data, REPO / "scripts" / "model-training" / "laya" / "invalid",
                   self.receipt, None, False)

    def test_no_second_run_overwrites_existing_report(self):
        with self.assertRaisesRegex(ValueError, "fresh"):
            qa.run(self.data, REPO / ".training-data",
                   self.receipt, None, False)

    def test_machine_report_remains_blocked_and_inactive(self):
        output = REPO / ".training-data" / "laya" / "unattended-typed-qa-20261017" / "summary.json"
        if not output.is_file():
            self.skipTest("unattended diagnostic report not created on this host")
        status = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(status["status"], "BLOCKED")
        self.assertFalse(status["goldApproved"])
        self.assertFalse(status["candidateActivated"])
        self.assertTrue(status["allDiagnosticStagesExecuted"])
        self.assertTrue(all(stage["passed"] for stage in status["stages"]))
        self.assertEqual(len(status["releaseBlockers"]), 5)
        self.assertIn("independent_human_adjudicated_sealed_gold_not_verified", status["releaseBlockers"])


if __name__ == "__main__":
    unittest.main()
