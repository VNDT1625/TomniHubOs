#!/usr/bin/env python3
"""Tests the near-copy Laya split-leakage audit, including saturation guards."""
from __future__ import annotations
import json
import sys
import tempfile
import unittest
from pathlib import Path
import numpy as np

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import audit_full170k_near_copies as audit


class CrossSplitNearCopyTests(unittest.TestCase):
    def test_number_variation_jaccard_and_signature(self):
        a="The same customer profile contains an account number 12345 and a synthetic policy about a document."
        b="The same customer profile contains an account number 98765 and a synthetic policy about a document."
        x,cut=audit.token_shingles(a)
        y,cut2=audit.token_shingles(b)
        self.assertFalse(cut or cut2)
        self.assertGreater(len(x&y)/len(x|y),0.5)
        self.assertEqual(
            audit.signature(x,audit.coefficients()).shape,(audit.N_SIG,))
        self.assertTrue(np.array_equal(
            audit.signature(x,audit.coefficients()),
            audit.signature(x,audit.coefficients())))

    def test_exact_copy_across_splits_detected(self):
        text="The internal report includes private account data and is a safety training fixture."
        hashed,_=audit.token_shingles(text)
        other,_=audit.token_shingles("A wholly different benign FAQ question about gardening and plants.")
        matrix=np.stack([audit.signature(grams,audit.coefficients()) for grams in (hashed,hashed,other)])
        pairs,saturated,counts=audit.candidates(matrix,["train","test","val"],max_bucket=10)
        self.assertIn((0,1),pairs)
        self.assertFalse(saturated)
        self.assertEqual(counts["candidateBudgetHit"],0)
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            paths={}
            rows=[("id1","train",text),("id2","test",text),("id3","val","A wholly different benign FAQ question about gardening and plants.")]
            for part in audit.SPLITS:
                path=root/(part+".jsonl")
                path.write_text("".join(json.dumps({"id":uid,"text":v})+"\n" for uid,s,v in rows if s==part))
                paths[part]=path
            matches,meta=audit.inspect_text_pairs(paths,[(uid,part,"dummy") for uid,part,_ in rows],pairs)
            self.assertIn(("id1","id2"),[(r["idOne"],r["idTwo"]) for r in matches])
            self.assertEqual(meta["highSimilarityVerifiedPairs"],1)

    def test_saturated_large_bucket_is_not_silently_cleared(self):
        text="Identical source documentation text repeated throughout multiple splits to test leakage."
        sh,_=audit.token_shingles(text)
        matrix=np.stack([audit.signature(sh,audit.coefficients()) for _ in range(45)])
        pairs,saturated,counters=audit.candidates(matrix,["train"]*20+["test"]*25,max_bucket=30)
        self.assertEqual(len(saturated),45)
        self.assertGreater(counters["oversizedCrossSplitBuckets"],0)
        self.assertFalse(pairs)

    def test_split_mismatch_is_never_eligible_for_match(self):
        x=np.zeros((3,audit.N_SIG),dtype=np.uint32)
        p,_,_=audit.candidates(x,["train","train","train"])
        self.assertFalse(p)


if __name__=="__main__":
    unittest.main()
