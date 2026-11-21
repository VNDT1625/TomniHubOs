#!/usr/bin/env python3
"""Fail-closed Laya leakage benchmark gate synthetic fixtures."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import gate_full170k_quality as quality


def write_rows(path,records):
    path.write_text("".join(json.dumps(record)+"\n" for record in records),encoding="utf-8")


class QualityGateTests(unittest.TestCase):
    def make_fixture(self,home:Path):
        source=home/"original";near=home/"nearcopy"
        source.mkdir();near.mkdir()
        cases={
            "train":[{"id":"a","split":"train","source":"one"},{"id":"b","split":"train","source":"one"}],
            "val":[{"id":"c","split":"val","source":"two"}],
            "test":[{"id":"d","split":"test","source":"three"}],
        }
        for part,records in cases.items():
            write_rows(source/(part+".jsonl"),records)
        (source/"manifest.json").write_text(json.dumps({
            "status":"FULL_170K_ORIGINAL_PUBLIC_TRAIN_PARTITIONED_701515_WEAK_LABELS",
            "totalRows":4,"counts":{k:len(v) for k,v in cases.items()},
        }))
        (near/"audit.json").write_text(json.dumps({
            "scannedRows":4,"allOriginalRowsScanned":True,
            "candidateMethod":"MinHash LSH 4 bands x 3 hashes, verify word 4-gram Jaccard",
            "confirmedNearCopyPairs":1,"flaggedDistinctRows":2,
            "insufficientlyScannedRowsInSaturatedBuckets":1,
            "tokenTruncatedLongRows":1,
            "signatureStats":{},
        }))
        write_rows(near/"cross_split_near_copies.jsonl",[
            {"idOne":"a","idTwo":"d","splitOne":"train","splitTwo":"test","jaccard4gram":.95}])
        write_rows(near/"saturated_unresolved_ids.jsonl",[{"id":"b","split":"train"}])
        write_rows(near/"clipped_unresolved_ids.jsonl",[{"id":"b","split":"train"}])
        return source,near

    def test_block_merged_inventory_and_counts(self):
        with tempfile.TemporaryDirectory() as d:
            split,audit=self.make_fixture(Path(d))
            report,inventory=quality.gate(split,audit,expected_total=4)
            self.assertEqual(report["potentialQuarantineDistinctRecords"],3)
            self.assertEqual(report["confirmedCrossSplitPairs"],1)
            self.assertFalse(report["safeForIndependentGoldBenchmark"])
            self.assertEqual(report["reasonCounts"]["long_text_partially_checked"],1)
            self.assertEqual({x["id"] for x in inventory},{"a","b","d"})
            b=next(x for x in inventory if x["id"]=="b")
            self.assertEqual(len(b["reasons"]),2)
            self.assertTrue(all(not r["isHumanGold"] for r in inventory))

    def test_tamper_fail_closed(self):
        with tempfile.TemporaryDirectory() as d:
            split,audit=self.make_fixture(Path(d))
            file=split/"test.jsonl"
            write_rows(file,[{"id":"a","split":"test","source":"three"}])
            with self.assertRaisesRegex(ValueError,"invalid|duplicate"):
                quality.gate(split,audit,expected_total=4)

    def test_requires_completed_provenance(self):
        with tempfile.TemporaryDirectory() as d:
            split,audit=self.make_fixture(Path(d))
            (audit/"INCOMPLETE").write_text("incomplete")
            with self.assertRaisesRegex(ValueError,"incomplete"):
                quality.gate(split,audit,expected_total=4)
            (audit/"INCOMPLETE").unlink()
            data=json.loads((audit/"audit.json").read_text())
            data["scannedRows"]=2
            (audit/"audit.json").write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError,"did not cover"):
                quality.gate(split,audit,expected_total=4)


if __name__=="__main__":
    unittest.main()
