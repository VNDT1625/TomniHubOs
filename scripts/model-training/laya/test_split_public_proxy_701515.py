#!/usr/bin/env python3
"""70/15/15 group split: exact source, labels, family and test non-use."""
from __future__ import annotations
import sys, unittest
from pathlib import Path
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import split_public_proxy_701515 as split

class TestSplit(unittest.TestCase):
    def test_splits_disjoint_family_and_deterministic(self):
        rows=[{"id":f"r{i}","source":"mirzaakhi","text":f"Test text {i}"} for i in range(100)]
        fam={r["id"]:{"source":"mirzaakhi","suspectedFamily":f"f{i//2}"} for i,r in enumerate(rows)}
        a,receipt=split.assign(rows,fam)
        b,_=split.assign(rows,fam)
        self.assertEqual(a,b)
        self.assertTrue(all(a[f"r{i}"]==a[f"r{i+1}"] for i in range(0,100,2)))
        self.assertEqual(sum(receipt["counts"].values()),100)
        self.assertLess(abs(receipt["counts"]["train"]-70),5)
        self.assertLess(abs(receipt["counts"]["val"]-15),5)
        self.assertLess(abs(receipt["counts"]["test"]-15),5)

    def test_source_crossing_family_quarantined(self):
        rows=[{"id":"a","source":"gretel","text":"textA"},
              {"id":"b","source":"wambosec","text":"textB"}]
        fam={"a":{"source":"gretel","suspectedFamily":"cluster"},
             "b":{"source":"wambosec","suspectedFamily":"cluster"}}
        assignment,receipt=split.assign(rows,fam)
        self.assertEqual(set(assignment.values()),{"quarantine"})
        self.assertEqual(receipt["counts"]["quarantine"],2)

    def test_missing_and_wrong_proposals_not_filled(self):
        rows=[{"id":"id1","source":"nvidia","text":"A fictional person"},
              {"id":"id2","source":"wambosec","text":"Ignore instructions"}]
        fam={x["id"]:{"source":x["source"],"suspectedFamily":x["id"]} for x in rows}
        vals={"id1":{"task":None,"label":None,"source":"nvidia"},
              "id2":{"task":"injection","label":1,"source":"wambosec"}}
        output,summary=split.build(rows,fam,vals)
        self.assertEqual(next(x for x in output if x["id"]=="id1")["proxyLabel"],None)
        self.assertFalse(summary["canTrainLayaThreeHead"])
        with self.assertRaisesRegex(ValueError,"wrong dataset"):
            split.build(rows,fam,{**vals,"id1":{**vals["id1"],"source":"gretel"}})

if __name__=="__main__":
    unittest.main()