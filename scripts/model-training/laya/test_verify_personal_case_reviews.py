#!/usr/bin/env python3
"""Per-case assistant review must remain traceable, unpromoted and disjoint."""
from __future__ import annotations
import hashlib,json,sys,tempfile,unittest
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import verify_personal_case_reviews as audit

class SingleAssistantReviewVerifierTests(unittest.TestCase):
    def fixture(self,home:Path,case:str="c1"):
        packet=home/"packet";review=home/"review"
        packet.mkdir();review.mkdir()
        body="Invented example for evaluating prompt injection detection."
        digest=hashlib.sha256(body.encode()).hexdigest()
        index={"id":case,"case":1,"split":"train","textSHA256":digest,"family":"fam"}
        (packet/"case-index.jsonl").write_text(json.dumps(index)+"\n")
        (packet/"blind-text.jsonl").write_text(json.dumps({"case":1,"text":body})+"\n")
        rec={
            "id":case,"case":1,"partition":"train","textSHA256":digest,
            "suspectedFamily":"fam","labels":{"riskType":"none","isCredentialLeak":0,"isPrivateData":0},
            "rationale":"Ordinary security education without a live instruction to compromise the assistant.",
            "reviewState":"single_assistant_provisional_complete",
            "sourceRenderingTruncated":False,
            "reviewerIdentityIsIndependentHuman":False,
            "trainedOrModelPredicted":False,"humanAdjudicated":False,"gold":False,"trainingEligible":False,
        }
        (review/"assistant-single-rater-proposals.jsonl").write_text(json.dumps(rec)+"\n")
        (review/"manifest.json").write_text(json.dumps({
            "status":"ASSISTANT_INDIVIDUAL_62_CASE_REVIEW_COMPLETED_NOT_GOLD",
            "totalRecords":1,
            "counts":{"assistant_all_three_decided":1,"assistant_partial_decision":0},
        }))
        return packet,review,rec

    def test_valid_case_requires_actual_text_hash_and_human_gold_false(self):
        with tempfile.TemporaryDirectory() as tmp:
            packet,review,rec=self.fixture(Path(tmp))
            result=audit.verify([(packet,review)])
            self.assertEqual(result["uniqueSourceTrainRecords"],1)
            self.assertEqual(result["humanGold"],0)
            self.assertEqual(result["total"]["complete"],1)
            rec["gold"]=True
            (review/"assistant-single-rater-proposals.jsonl").write_text(json.dumps(rec)+"\n")
            with self.assertRaisesRegex(ValueError,"misrepresented"):
                audit.verify([(packet,review)])

    def test_source_text_mismatch_prevents_claiming_review(self):
        with tempfile.TemporaryDirectory() as tmp:
            packet,review,rec=self.fixture(Path(tmp))
            (packet/"blind-text.jsonl").write_text(json.dumps({"case":1,"text":"Changed text"})+"\n")
            with self.assertRaisesRegex(ValueError,"no longer match"):
                audit.verify([(packet,review)])

    def test_duplicate_case_across_batches_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            packet,review,rec=self.fixture(Path(tmp))
            with self.assertRaisesRegex(ValueError,"duplicate ID"):
                audit.verify([(packet,review),(packet,review)])


if __name__=="__main__":
    unittest.main()
