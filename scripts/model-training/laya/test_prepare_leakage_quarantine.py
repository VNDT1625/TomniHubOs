#!/usr/bin/env python3
"""Regression on preserving all original IDs across quarantine and clean partitions."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import prepare_leakage_quarantine as stage


def jsonl(path,records):
    path.write_text("".join(json.dumps(row)+"\n" for row in records),encoding="utf-8")


class QuarantineTests(unittest.TestCase):
    def build(self,home):
        root=home/".training-data"/"laya"
        src=root/"split";q=root/"gate"
        src.mkdir(parents=True);q.mkdir()
        counts={"train":2,"val":1,"test":1}
        for part in stage.PARTS:
            vals=[{"id":part+"-"+str(k),"text":"Synthetic sample "+part,
                   "split":part,"labels":{"injection":None,"action_harm":None},
                   "source":"dummy","family":part+"f"} for k in range(counts[part])]
            jsonl(src/(part+".jsonl"),vals)
        (src/"manifest.json").write_text(json.dumps({"totalRows":4,"counts":counts}))
        (q/"quality_gate.json").write_text(json.dumps({
            "status":stage.EXPECTED,"originalRecords":4,"potentialQuarantineDistinctRecords":1
        }))
        jsonl(q/"candidate_quarantine.jsonl",[{
            "id":"val-0","split":"val",
            "reasons":["cross_split_verified_nearcopy"]
        }])
        return root,src,q

    def test_no_original_ids_lost_or_mutated(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)
            root,src,q=self.build(home)
            with patch.object(stage,"REPO",home):
                report=stage.quarantine_stage(src,q,root/"clean",expected_total=4)
            self.assertEqual(report["totalRows"],3)
            self.assertEqual(report["quarantined"],1)
            self.assertTrue(report["labelsNotHumanAdjudicated"])
            self.assertFalse(report["readyForSealedBenchmark"])
            remainder=[json.loads(x) for x in (root/"clean"/"quarantine.jsonl").read_text().splitlines()]
            self.assertEqual(remainder[0]["record"]["id"],"val-0")
            self.assertEqual(sum(len((root/"clean"/(part+".jsonl")).read_text(encoding="utf-8").splitlines()) for part in stage.PARTS)+len(remainder),4)

    def test_mismatched_original_id_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)
            root,src,q=self.build(home)
            jsonl(q/"candidate_quarantine.jsonl",[{"id":"bad","split":"val","reasons":["unresolved"]}])
            with patch.object(stage,"REPO",home):
                with self.assertRaisesRegex(ValueError,"lost"):
                    stage.quarantine_stage(src,q,root/"clean",expected_total=4)


if __name__=="__main__":
    unittest.main()