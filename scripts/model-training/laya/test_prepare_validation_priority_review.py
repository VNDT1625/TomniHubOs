#!/usr/bin/env python3
"""Safety/ordering tests for validation-only, blind priority label audit."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import prepare_validation_priority_review as triage


def row(uid,source,pred,label,margin):
    return {"id":uid,"text":"Synthetic context "+uid,"split":"val",
            "task":"injection","source":source,
            "originalLabel":label,"modelPrediction":pred,"margin":margin}


class ReviewPriorityTests(unittest.TestCase):
    def test_disagreements_before_high_confidence_agreements(self):
        values=[
            row("a","src",1,1,.9),
            row("b","src",1,0,.7),
            row("c","src",0,0,.001),
            row("d","src",0,1,.9),
        ]
        selected,report=triage.select_priority(values,max_total=3,max_per_source=3)
        self.assertEqual([x["id"] for x in selected],["b","d","c"])
        self.assertEqual(report["sourceLabelDisagreements"],2)
        self.assertEqual(report["independentGold"],0)

    def test_test_and_duplicate_rejected(self):
        with self.assertRaisesRegex(ValueError,"VALIDATION"):
            triage.select_priority([{"id":"a","split":"test","task":"injection","text":"not blank"}])
        with self.assertRaisesRegex(ValueError,"duplicate"):
            triage.select_priority([row("a","src",0,1,.1)]*2)

    def test_workpack_contains_no_source_guess_or_gold_label(self):
        values=[row("a","mirzaakhi",0,1,.04)]
        chosen,summary=triage.select_priority(values)
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)
            root=home/".training-data"/"laya"
            root.mkdir(parents=True)
            with patch.object(triage,"REPO",home):
                triage.write(root/"priority",chosen,summary)
            folder=root/"priority"
            blind=[json.loads(x) for x in (folder/"blind-review-queue.jsonl").read_text().splitlines()]
            self.assertNotIn("originalLabel",blind[0])
            self.assertNotIn("modelPrediction",blind[0])
            self.assertNotIn("source",blind[0])
            private=[json.loads(x) for x in (folder/"private-diagnostic-index.jsonl").read_text().splitlines()]
            self.assertEqual(private[0]["modelPrediction"],0)
            self.assertEqual(private[0]["sourceSplit"],"val")
            self.assertFalse((folder/"INCOMPLETE").exists())


if __name__=="__main__":
    unittest.main()
