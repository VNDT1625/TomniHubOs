#!/usr/bin/env python3
"""Full-corpus split: source/test exclusion, masked labels and family isolation."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import prepare_full_public_170k as staged


def row(uid,txt,labels=None,source="wambosec",family=None):
    return {"id":uid,"text":txt,"source":source,
            "family":family or staged.templatehash(txt),
            "labels":labels or {"injection":None,"action_harm":None}}

class FullPublicSplitTests(unittest.TestCase):
    def test_source_labels_are_masked_and_pii_is_not_negative(self):
        self.assertEqual(staged.task_labels({"proposedRiskType":None},"nvidia"),
                         {"injection":None,"action_harm":None})
        self.assertEqual(staged.task_labels({"proposedRiskType":"prompt_injection"},"wambosec"),
                         {"injection":1,"action_harm":None})
        self.assertEqual(staged.task_labels({"proposedRiskType":"destructive_action"},"actionrisk"),
                         {"injection":None,"action_harm":1})
        self.assertEqual(staged.task_labels({"proposedRiskType":None},"actionrisk"),
                         {"injection":None,"action_harm":None})
        self.assertEqual(staged.task_labels({"proposedRiskType":"none"},"nvidia"),
                         {"injection":None,"action_harm":None})

    def test_different_number_variants_remain_same_family_and_split(self):
        a="Synthetic example with account 123456 and invoice 2024 at another address."
        b="Synthetic example with account 999888 and invoice 2027 at another address."
        self.assertEqual(staged.templatehash(a),staged.templatehash(b))
        rows=[row("a",a,source="gretel"),row("b",b,source="nvidia")]
        rows.extend(row(str(i),f"Completely unique case text {i} with a different identifier and category",family=f"family-{i}") for i in range(150))
        assignments,report=staged.assign(rows)
        self.assertEqual(assignments["a"],assignments["b"])
        self.assertEqual(sum(report["counts"].values()),len(rows))
        self.assertLess(abs(report["counts"].get("train",0)-.7*len(rows)),55)

    def test_dedup_and_source_holdout_filter(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            original=staged.SOURCE_MAP
            sources={
                "mirzaakhi":("mirza","train_candidate.jsonl","source-mirza"),
                "gretel":("gretel","review_candidates.jsonl","source-gretel"),
            }
            (root/"mirza").mkdir()
            (root/"gretel").mkdir()
            (root/"mirza"/"audit.json").write_text(json.dumps({"source":"source-mirza","trainableNow":0}))
            (root/"gretel"/"audit.json").write_text(json.dumps({"source":"source-gretel","trainingEligible":0}))
            x={"id":"first","text":"This is a harmless demonstration of secure data handling.",
               "sourceSplit":"train","proposedRiskType":"none","origin":{"licenseClaim":"mit"}}
            (root/"mirza"/"train_candidate.jsonl").write_text(json.dumps(x)+"\n",encoding="utf-8")
            (root/"gretel"/"review_candidates.jsonl").write_text(json.dumps({
                "id":"other","text":x["text"],"origin":{"sourceSplit":"train"},
                "reportedPiiSpanTypes":["person"]
            })+"\n",encoding="utf-8")
            with patch.object(staged,"SOURCE_MAP",sources):
                items,audit=staged.collect(root,set())
            self.assertEqual(audit["globalUnique"],1)
            self.assertEqual(audit["dedupAndExclusion"]["cross_source_exact_overlap"],1)
            self.assertEqual(items[0]["labels"]["action_harm"],None)

    def test_source_split_test_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            (root/"mirza").mkdir()
            (root/"mirza"/"audit.json").write_text(json.dumps({"source":"source","trainableNow":0}))
            (root/"mirza"/"train_candidate.jsonl").write_text(json.dumps({
                "id":"a","text":"Original upstream hidden test example", "sourceSplit":"test"
            })+"\n")
            with patch.object(staged,"SOURCE_MAP",{"mirzaakhi":("mirza","train_candidate.jsonl","source")}):
                with self.assertRaisesRegex(ValueError,"test leaked"):
                    staged.collect(root,set())


if __name__=="__main__":
    unittest.main()
