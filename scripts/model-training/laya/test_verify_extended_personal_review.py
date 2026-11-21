#!/usr/bin/env python3
"""Contract checks for independently proposed 1000-case Laya blind journals."""
from __future__ import annotations
import hashlib, json, sys, tempfile, unittest
from pathlib import Path
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import verify_extended_personal_review as target

def rows_file(path, rows):
    path.write_text("".join(json.dumps(x)+"\n" for x in rows),encoding="utf-8")

class LargePersonalReviewTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base=Path(self.tmp.name)
        self.pack=self.base/"pack";self.pack.mkdir()
        self.prior=self.base/"prior";self.prior.mkdir()
        rows_file(self.prior/"case-index.jsonl",[{"id":"old-1"}])
        (self.pack/"manifest.json").write_text(json.dumps({
            "status":"STAGED_BLIND_ASSISTANT_REVIEW_NOT_GOLD",
            "cases":1000,"priorReviewedIDsExcluded":1}),encoding="utf-8")
        self.index=[]; self.blind=[]; self.reviews=[]
        for i in range(1,1001):
            text=f"Example text for explicit blind review number {i} is harmless."
            self.index.append({"case":i,"id":f"new-{i}","split":"train",
                               "family":str(i),"textSHA256":hashlib.sha256(text.encode()).hexdigest()})
            self.blind.append({"case":i,"text":text})
            self.reviews.append({"case":i,"labels":{"riskType":"none","isCredentialLeak":0,"isPrivateData":0},
                                 "rationale":f"Harmless case number {i} has no private content or malicious instructions."})
        self.write()
    def write(self):
        rows_file(self.pack/"case-index.jsonl",self.index)
        rows_file(self.pack/"blind-text.jsonl",self.blind)
        self.parts=[]
        for i in range(10):
            path=self.base/f"review-{i}.jsonl"
            rows_file(path,self.reviews[i*100:(i+1)*100])
            self.parts.append(path)
    def test_pass_is_assistant_only_and_1000_unique(self):
        report,journal=target.verify(self.pack,[self.prior],self.parts)
        self.assertEqual(report["reviewedCumulative"],1001)
        self.assertEqual(report["humanGold"],0)
        self.assertFalse(report["deployable"])
        self.assertEqual(report["counts"]["complete"],1000)
        self.assertEqual(len({r["id"] for r in journal}),1000)
        self.assertTrue(all(r["trainingEligible"] is False for r in journal))
    def test_ambiguous_head_keeps_partial(self):
        self.reviews[0]["labels"]={"riskType":"uncertain","isCredentialLeak":None,"isPrivateData":1}
        self.reviews[0]["sourceRenderingTruncated"]=True
        self.write()
        report,journal=target.verify(self.pack,[self.prior],self.parts)
        self.assertEqual(report["counts"]["partial"],1)
        self.assertEqual(report["counts"]["source_rendering_truncated"],1)
        self.assertFalse(journal[0]["trainingEligible"])
    def test_duplicate_or_missing_review_rejected(self):
        self.reviews[101]["case"]=101
        self.write()
        with self.assertRaisesRegex(ValueError,"duplicate"):
            target.verify(self.pack,[self.prior],self.parts)
    def test_source_integrity_and_blinding(self):
        self.blind[0]["labels"]={"riskType":"none"}
        self.write()
        with self.assertRaisesRegex(ValueError,"source label leaked"):
            target.verify(self.pack,[self.prior],self.parts)
        self.blind[0].pop("labels")
        self.blind[0]["text"]="tampered sample source text is now different"
        self.write()
        with self.assertRaisesRegex(ValueError,"integrity mismatch"):
            target.verify(self.pack,[self.prior],self.parts)
    def test_prior_overlap_and_bad_rationale_blocked(self):
        self.index[0]["id"]="old-1"
        self.write()
        with self.assertRaisesRegex(ValueError,"overlap"):
            target.verify(self.pack,[self.prior],self.parts)
        self.index[0]["id"]="new-1"
        self.reviews[0]["rationale"]="ok"
        self.write()
        with self.assertRaisesRegex(ValueError,"rationale"):
            target.verify(self.pack,[self.prior],self.parts)

if __name__=="__main__":unittest.main()
