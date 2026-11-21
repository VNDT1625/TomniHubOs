#!/usr/bin/env python3
"""Independent review must not count synthetic/public suggestions as gold."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import compare_all170k_review_batch as mod
import prepare_full170k_blind_review as prepare


def rating(uid,risk="prompt_injection",credential=0,pii=0):
    return {"id":uid,"status":"labeled",
            "labels":{"riskType":risk,"isCredentialLeak":credential,"isPrivateData":pii},
            "notes":None}

class AnnotatedReviewIntegrationTests(unittest.TestCase):
    def test_blank_template_not_human_review(self):
        self.assertEqual(prepare.blanks("id1"),{
            "id":"id1","status":None,"labels":None,"notes":None})

    def test_batch_two_raters_and_dispute_output_remain_proposals(self):
        with tempfile.TemporaryDirectory() as temp:
            home=Path(temp)
            folder=home/".training-data"/"laya"/"public-security-all170k-blind-review-20261027"/"val"/"batch-0001"
            folder.mkdir(parents=True)
            (folder/"manifest.json").write_text(json.dumps({
                "gold":0,"humanReviewDone":False,"partition":"val","cases":2}))
            rows=[{"id":"one","text":"A fictional educational payload.",
                   "role":None,"destination":None},
                  {"id":"two","text":"Another invented security scenario.",
                   "role":None,"destination":None}]
            (folder/"blind-review-queue.jsonl").write_text("".join(json.dumps(x)+"\n" for x in rows))
            a=folder/"rater_a.jsonl";b=folder/"rater_b.jsonl"
            a.write_text("".join(json.dumps(rating(x["id"]))+"\n" for x in rows))
            b.write_text(json.dumps(rating("one"))+"\n"+
                         json.dumps(rating("two",risk="none"))+"\n")
            with patch.object(mod,"REPO",home):
                audit,proposals=mod.compare_batch(folder,a,b,"human-a","human-b")
            self.assertEqual(audit["pendingAdjudication"],1)
            self.assertEqual(audit["status"],"HUMAN_REVIEW_DISPUTES_PENDING_ADJUDICATION")
            self.assertEqual(audit["trainingEligible"],0)
            self.assertEqual(audit["sealedGold"],0)
            self.assertEqual(len(proposals),1)
            with patch.object(mod,"REPO",home):
                with self.assertRaisesRegex(ValueError,"different"):
                    mod.compare_batch(folder,a,b,"same","same")

    def test_outside_blind_batch_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaisesRegex(ValueError,"exact 170k"):
                mod.compare_batch(Path(temp),Path(temp)/"rater1",
                                  Path(temp)/"rater2","a","b")


if __name__=="__main__":
    unittest.main()
