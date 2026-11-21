#!/usr/bin/env python3
"""Quarantine integrity and blinded second-rater priority tests."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))
import verify_full170k_quarantine_integrity as verify
import prepare_quarantine_review_priority as priority


def output(path,records):
    path.write_text("".join(json.dumps(r)+"\n" for r in records),encoding="utf-8")


def make(uid,part,source="synthetic-source",family=None):
    return {"id":uid,"split":part,"source":source,"family":family or uid,
            "text":"Synthetic scenario "+uid,
            "labels":{"injection":None,"action_harm":None},
            "sourceLicenseClaim":"test_only"}


class QuarantineSafetyTests(unittest.TestCase):
    def setup(self,home):
        original=home/"original";clean=home/"clean"
        original.mkdir();clean.mkdir()
        original_cases={
            "train":[make("a","train"),make("b","train"),make("c","train")],
            "val":[make("d","val")],"test":[make("e","test")],
        }
        for part,cases in original_cases.items():
            output(original/(part+".jsonl"),cases)
        (original/"manifest.json").write_text(json.dumps({
            "totalRows":5,"counts":{k:len(v) for k,v in original_cases.items()}
        }),encoding="utf-8")
        for part,cases in original_cases.items():
            output(clean/(part+".jsonl"),
                   [x for x in cases if x["id"]!="b"])
        output(clean/"quarantine.jsonl",[
            {"record":original_cases["train"][1],"reasons":["long_text_partially_checked"],
             "neverPromoteWithoutReview":True}
        ])
        (clean/"manifest.json").write_text(json.dumps({
            "status":"QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD",
            "originalRows":5,"totalRows":4,"quarantined":1,
            "counts":{"train":2,"val":1,"test":1},
            "quarantinedByPart":{"train":1,"val":0,"test":0}
        }),encoding="utf-8")
        return original,clean

    def test_all_original_rows_preserved_including_quarantine(self):
        with tempfile.TemporaryDirectory() as tmp:
            orig,clean=self.setup(Path(tmp))
            receipt=verify.verify(orig,clean,expected_total=5)
            self.assertTrue(receipt["allTextsAndSourceLabelsUnmodified"])
            self.assertEqual(receipt["quarantined"],1)
            self.assertFalse(receipt["productionReady"])

    def test_tampered_quarantine_text_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            orig,clean=self.setup(Path(tmp))
            file=clean/"quarantine.jsonl"
            changed=list(verify.rows(file))
            changed[0]["record"]["text"]="secretly modified content"
            output(file,changed)
            with self.assertRaisesRegex(ValueError,"mismatched"):
                verify.verify(orig,clean,expected_total=5)

    def test_blind_review_queue_hides_origin_and_is_unreviewed(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)
            root=home/".training-data"/"laya"
            root.mkdir(parents=True)
            _,clean=self.setup(root)
            record=next(verify.rows(clean/"quarantine.jsonl"))
            record["record"]["family"]="f1"
            output(clean/"quarantine.jsonl",[record])
            metadata=json.loads((clean/"manifest.json").read_text(encoding="utf-8"))
            metadata["originalRows"]=170890
            (clean/"manifest.json").write_text(json.dumps(metadata),encoding="utf-8")
            with patch.object(priority,"REPO",home):
                receipt=priority.build(clean,root/"review",max_cases=40)
            self.assertEqual(receipt["records"],1)
            self.assertEqual(receipt["goldCases"],0)
            batch=root/"review"/receipt["batches"][0]["name"]
            blind=list(priority.rows(batch/"blind-review-queue.jsonl"))
            self.assertNotIn("labels",blind[0])
            self.assertNotIn("source",blind[0])
            self.assertEqual(list(priority.rows(batch/"reviewer-one.blank.jsonl"))[0]["labels"],None)
            self.assertFalse((root/"review"/"INCOMPLETE").exists())

if __name__=="__main__":
    unittest.main()
