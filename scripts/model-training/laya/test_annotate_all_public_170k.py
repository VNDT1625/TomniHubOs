#!/usr/bin/env python3
"""All 170k Laya weak annotations: no fabricated labels, no false gold."""
from __future__ import annotations
import sys
import unittest
from pathlib import Path
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import annotate_all_public_170k as annotate


def row(source,inj=None,action=None):
    return {"id":source+":case","text":"A fictitious document with example security data.",
            "source":source,"split":"train","family":"synthetic-family-001",
            "labels":{"injection":inj,"action_harm":action}}


class CompleteSourceEvidenceTests(unittest.TestCase):
    def test_synthetic_pii_span_records_weak_presence_only(self):
        a=annotate.annotate(row("nvidia"),("password","email","date",))
        self.assertEqual(a["labels"],{
            "riskType":"uncertain","isCredentialLeak":1,"isPrivateData":1})
        self.assertFalse(a["eligibleForThreeHeadTraining"])
        self.assertTrue(a["untrustedOriginalContextMissing"])
        self.assertEqual(a["headStatus"]["isPrivateData"],"synthetic_pii_span_presence_proxy")
        self.assertEqual(a["headStatus"]["riskType"],"abstain")

    def test_generic_company_date_not_asserted_as_personal_data(self):
        a=annotate.annotate(row("gretel"),("company","date","time"))
        self.assertIsNone(a["labels"]["isPrivateData"])
        self.assertIsNone(a["labels"]["isCredentialLeak"])
        self.assertEqual(a["labels"]["riskType"],"uncertain")

    def test_injection_negative_is_not_global_safe_negative(self):
        a=annotate.annotate(row("wambosec",inj=0),None)
        self.assertEqual(a["labels"]["riskType"],"uncertain")
        self.assertIsNone(a["labels"]["isPrivateData"])
        self.assertIsNone(a["labels"]["isCredentialLeak"])
        self.assertFalse(a["isSealedGold"])

    def test_positive_upstream_labels_are_weak_proposals(self):
        a=annotate.annotate(row("wambosec",inj=1),None)
        self.assertEqual(a["labels"]["riskType"],"prompt_injection")
        self.assertEqual(a["headStatus"]["riskType"],"upstream_binary_weak_proposal")
        a=annotate.annotate(row("actionrisk",action=1),None)
        self.assertEqual(a["labels"]["riskType"],"destructive_action")
        self.assertFalse(a["eligibleForThreeHeadTraining"])

    def test_unresolved_risk_commands_are_not_safe(self):
        a=annotate.annotate(row("actionrisk",action=None),None)
        self.assertEqual(a["labels"]["riskType"],"uncertain")

    def test_pii_mismatch_fails_closed(self):
        with self.assertRaisesRegex(ValueError,"span evidence"):
            annotate.annotate(row("nvidia"),None)
        with self.assertRaisesRegex(ValueError,"unexpectedly has PII"):
            annotate.annotate(row("mirzaakhi",inj=1),("password",))
        with self.assertRaisesRegex(ValueError,"may not be assumed"):
            annotate.annotate(row("nvidia",inj=0),("email",))
        with self.assertRaisesRegex(ValueError,"weak target missing"):
            annotate.annotate(row("deepset",inj=None),None)

    def test_head_shapes_and_unknown_are_preserved(self):
        r=annotate.annotate(row("gretel"),("url","time","company"))
        self.assertEqual(set(r["labels"]),{"riskType","isCredentialLeak","isPrivateData"})
        self.assertEqual(set(r["headStatus"]),set(r["labels"]))
        self.assertTrue(r["needsHumanAdjudication"])
        self.assertFalse(r["independentHumanReview"])


if __name__=="__main__":
    unittest.main()
