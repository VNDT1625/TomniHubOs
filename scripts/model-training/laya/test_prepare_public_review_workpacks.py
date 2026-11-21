#!/usr/bin/env python3
"""Review packs keep heuristic scenario family intact; no inferred labels."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import prepare_public_review_workpacks as m

def sample(uid,source="wambosec"):
    return {"id":uid,"text":"An invented security case text "+uid,
            "source":source,"language":"en","sourceOriginalId":"orig_"+uid}

def group(uid, source="wambosec", family="fam_1", split="train_review_only"):
    return {"id":uid,"source":source,"suspectedFamily":family,
            "reviewSplitPlan":split,"hasNearDuplicateCluster":True}

class ReviewWorkpacksTests(unittest.TestCase):
    def test_groups_never_split_even_with_max_capacity(self):
        rows=[sample("a"),sample("b"),sample("c","gretel")]
        assigns={r["id"]:r for r in [
            group("a"),group("b"),
            group("c","gretel","devfam","dev_review_only")]}
        packs,info=m.build(rows,assigns,batch_size=40)
        self.assertEqual(len(packs),2)
        self.assertEqual(sorted(x["plan"] for x in packs),["dev_review_only","train_review_only"])
        train=next(x for x in packs if x["plan"]=="train_review_only")
        self.assertEqual(len(train["rows"]),2)
        self.assertEqual(info["humanReviewed"],0)
        self.assertEqual(info["independentGold"],0)

    def test_invalid_missing_family_or_duplicate_case_fails_closed(self):
        rows=[sample("a")]
        with self.assertRaisesRegex(ValueError,"missing"):
            m.build(rows,{},batch_size=40)
        assigns={"a":group("a")}
        with self.assertRaisesRegex(ValueError,"duplicated"):
            m.build(rows+rows,assigns,batch_size=40)
        with self.assertRaisesRegex(ValueError,"batch size"):
            m.build(rows,assigns,batch_size=10)

    def test_workpacks_blank_both_raters_and_hide_metadata(self):
        rows=[sample("a"),sample("b","gretel")]
        assigns={"a":group("a"),"b":group("b","gretel","famb","dev_review_only")}
        with tempfile.TemporaryDirectory() as temp:
            home=Path(temp)
            root=home/".training-data"/"laya"
            root.mkdir(parents=True)
            with patch.object(m,"REPO",home):
                report=m.write_workpacks(root/"review",rows,assigns,40)
            self.assertEqual(report["batchCount"],2)
            for batch in report["batches"]:
                folder=root/"review"/batch["batch"]
                queue=[json.loads(x) for x in (folder/"blind-review-queue.jsonl").read_text(encoding="utf-8").splitlines()]
                self.assertTrue(all("source" not in x and "labels" not in x for x in queue))
                self.assertTrue(all(x["role"] is None and x["destination"] is None for x in queue))
                for reviewer in ("one","two"):
                    blanks=[json.loads(x) for x in (folder/f"reviewer-{reviewer}.blank.jsonl").read_text(encoding="utf-8").splitlines()]
                    self.assertTrue(all(x["status"] is None and x["labels"] is None for x in blanks))
            self.assertFalse((root/"review"/"INCOMPLETE").exists())

if __name__=="__main__":
    unittest.main()
