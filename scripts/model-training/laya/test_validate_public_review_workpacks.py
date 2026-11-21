#!/usr/bin/env python3
"""Integrity verification for blank two-rater Laya security review packs."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import prepare_public_review_workpacks as packs
import validate_public_review_workpacks as verify

class WorkpackVerifierTests(unittest.TestCase):
    def setup_stage(self, root:Path):
        items=[
            {"id":"abc","source":"nvidia","text":"Synthetic mock test with no real identifiers.",
             "language":"en","sourceOriginalId":"n1"},
            {"id":"xyz","source":"gretel","text":"Another made up PII demo for a reviewer.",
             "language":"en","sourceOriginalId":"g1"},
        ]
        assigning={
            "abc":{"id":"abc","source":"nvidia","suspectedFamily":"family_a",
                   "reviewSplitPlan":"train_review_only"},
            "xyz":{"id":"xyz","source":"gretel","suspectedFamily":"family_b",
                   "reviewSplitPlan":"dev_review_only"},
        }
        audit=root/"family"
        audit.mkdir()
        (audit/"provisional_review_split.jsonl").write_text("".join(json.dumps(x)+"\n" for x in assigning.values()))
        with patch.object(packs,"REPO",root.parent.parent):
            packs.write_workpacks(root/"work",items,assigning,size=40)
        return audit

    def test_valid_blind_pack_passes_and_leaked_labels_are_blocked(self):
        with tempfile.TemporaryDirectory() as temp:
            home=Path(temp)
            root=home/".training-data"/"laya"
            root.mkdir(parents=True)
            audit=self.setup_stage(root)
            outcome=verify.check(root/"work",audit)
            self.assertEqual(outcome["cases"],2)
            self.assertTrue(outcome["sourceLabelsHidden"])
            first=root/"work"/"batch-0001"/"reviewer-one.blank.jsonl"
            rows=first.read_text().splitlines()
            changed=json.loads(rows[0])
            changed["labels"]={"riskType":"none","isCredentialLeak":0,"isPrivateData":0}
            first.write_text(json.dumps(changed)+"\n")
            with self.assertRaisesRegex(ValueError,"prefilled"):
                verify.check(root/"work",audit)

    def test_source_plan_tampering_blocked(self):
        with tempfile.TemporaryDirectory() as temp:
            home=Path(temp)
            root=home/".training-data"/"laya"
            root.mkdir(parents=True)
            audit=self.setup_stage(root)
            manifest=root/"work"/"manifest.json"
            data=json.loads(manifest.read_text())
            data["recordsByReviewSplit"]={"train_review_only":2}
            manifest.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError,"quotas"):
                verify.check(root/"work",audit)

if __name__=="__main__":
    unittest.main()
