#!/usr/bin/env python3
"""Public Laya review: co-occurring heads and missing-context abstention."""
from __future__ import annotations
import sys
import tempfile
import unittest
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import compare_public_review_workpack as cmp

def rating(uid, risk="none", credential=0, pii=0):
    return {"id":uid,"status":"labeled","labels":{
        "riskType":risk,"isCredentialLeak":credential,"isPrivateData":pii},"notes":None}

class ReviewWorkpackComparisonTests(unittest.TestCase):
    def test_allows_cooccurring_binary_heads_with_primary_prompt_injection(self):
        a=rating("a","prompt_injection",1,1)
        b=rating("b","destructive_action",0,1)
        first={"a":a,"b":b}
        report,rows=cmp.compare(first,first,"reviewer-a","reviewer-b")
        self.assertEqual(report["status"],"review_proposal_only_not_gold")
        self.assertEqual(report["pendingAdjudication"],0)
        self.assertEqual(rows[0]["labels"]["isPrivateData"],1)
        self.assertEqual(report["eligibleForTraining"],False)
        self.assertEqual(report["reviewedGold"],0)

    def test_unknown_context_abstains_and_cannot_fake_false_labels(self):
        unknown={"id":"a","status":"needs_context","labels":None,
                 "notes":"Without intended destination I cannot establish egress."}
        cmp.check_rating(unknown)
        with self.assertRaisesRegex(ValueError,"must not invent"):
            cmp.check_rating({**unknown,"labels":{"riskType":"none","isCredentialLeak":0,"isPrivateData":0}})
        with self.assertRaisesRegex(ValueError,"explanation"):
            cmp.check_rating({**unknown,"notes":None})
        with self.assertRaisesRegex(ValueError,"explicitly"):
            cmp.check_rating({**unknown,"status":None})

    def test_disagreement_kept_pending_until_explicit_adjudication(self):
        left={"a":rating("a","prompt_injection",1,0)}
        right={"a":rating("a","none",0,0)}
        result,proposals=cmp.compare(left,right,"a","b")
        self.assertEqual(result["pendingAdjudication"],1)
        self.assertEqual(proposals,[])
        adjudication={"a":rating("a","prompt_injection",1,0)}
        decided,accepted=cmp.compare(left,right,"a","b",adjudication)
        self.assertEqual(decided["pendingAdjudication"],0)
        self.assertEqual(decided["eligibleForSealed"],False)
        self.assertTrue(accepted[0]["pendingHumanSignoff"])

    def test_rejects_missing_and_false_review_submissions(self):
        good={"a":rating("a")}
        with self.assertRaisesRegex(ValueError,"exact same"):
            cmp.compare(good,{"b":rating("b")},"alice","bob")
        with self.assertRaisesRegex(ValueError,"different"):
            cmp.compare(good,good,"alice","alice")
        with self.assertRaisesRegex(ValueError,"non-disputed"):
            cmp.compare(good,good,"alice","bob",{"a":rating("a")})
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/"ratings.jsonl"
            f.write_text('{"id":"a","status":null,"labels":null,"notes":null}\n',encoding="utf-8")
            with self.assertRaisesRegex(ValueError,"explicitly"):
                cmp.load_ratings(f,{"a"})
            f.write_text('{"id":"a","status":"labeled","labels":{"riskType":"none","isCredentialLeak":true,"isPrivateData":0},"notes":null}\n')
            with self.assertRaisesRegex(ValueError,"binary"):
                cmp.load_ratings(f,{"a"})

    def test_never_accepts_source_labels_in_blind_queue(self):
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/"blind.jsonl"
            f.write_text('{"id":"1","text":"Synthetic security training example","role":null,"destination":null,"proposedRiskType":"none"}\n')
            with self.assertRaisesRegex(ValueError,"nonblind"):
                cmp.load_blind(f)

if __name__=="__main__":
    unittest.main()
