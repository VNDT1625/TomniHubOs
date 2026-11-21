#!/usr/bin/env python3
"""Blind-source integrity assertions, review bundles stay untrainable."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import validate_public_security_scale as mod


def write(stage:Path, case:dict, provenance:dict):
    (stage/"blind_review_queue.jsonl").write_text(json.dumps(case)+"\n",encoding="utf-8")
    (stage/"review_provenance_key.jsonl").write_text(json.dumps(provenance)+"\n",encoding="utf-8")
    (stage/"audit.json").write_text(json.dumps({
        "status":"UNREVIEWED_PUBLIC_SECURITY_BLIND_INTAKE_ONLY",
        "blindReviewCount":1,"blindReviewBySource":{"public":1}
    }),encoding="utf-8")


class ReviewBundleVerificationTests(unittest.TestCase):
    def test_blind_queue_requires_original_train_and_no_labels(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            case={"id":"case1","text":"Explain the security implications of a synthetic credential in a demo.",
                  "language":"en","role":None,"destination":None,
                  "missingContext":True,"trainingEligible":False,"sealedGold":False}
            proof={"id":"case1","source":"public","sourceSplit":"train",
                   "annotationNotCompleted":True,"originalLabelProposal":"none"}
            write(p,case,proof)
            result=mod.validate(p)
            self.assertEqual(result["reviewCases"],1)
            self.assertEqual(result["threeHeadTrainReady"],0)
            self.assertTrue(result["blindReviewerLabelsAbsent"])
            write(p,{**case,"labels":{"riskType":"none"}},proof)
            with self.assertRaisesRegex(ValueError,"saw source label"):
                mod.validate(p)
            write(p,case,{**proof,"sourceSplit":"test"})
            with self.assertRaisesRegex(ValueError,"held-out"):
                mod.validate(p)
            write(p,case,{**proof,"id":"different"})
            with self.assertRaisesRegex(ValueError,"misalignment"):
                mod.validate(p)

    def test_digit_template_detection_is_only_heuristic(self):
        a=mod.normalized_template("Fake account 1111 for classroom")
        b=mod.normalized_template("Fake account 2222 for classroom")
        c=mod.normalized_template("A very different classroom example")
        self.assertEqual(a,b)
        self.assertNotEqual(a,c)


if __name__=="__main__":
    unittest.main()
