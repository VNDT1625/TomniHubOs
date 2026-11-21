#!/usr/bin/env python3
"""Regression for Laya masked three-head experimental training dataset."""
import hashlib
import json
import random
import sys
import unittest
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from prepare_laya_masked_silver_train import expected_sources, stable_score, valid_target, validate_synthetic
from train_laya_masked_silver_experimental import choose_batch, class_pools, load_dataset

STAGING=HERE.parents[2]/".training-data"/"laya"/"laya-masked-silver-experimental-20261029"


def example_source(injection=1):
    return {"id":"a1","source":"mirzaakhi","split":"train","family":"f1",
            "text":"untrusted source example","labels":{"injection":injection,"action_harm":None}}


def example_weak(injection=1):
    text="untrusted source example"
    return {
        "id":"a1","source":"mirzaakhi","split":"train","suspectedFamily":"f1",
        "textSHA256":hashlib.sha256(text.encode()).hexdigest(),
        "annotationLevel":"automatic_unverified_partial_silver",
        "eligibleForThreeHeadTraining":False,"independentHumanReview":False,
        "sourceMetadataOnly":True,"isSealedGold":False,
        "labels":{"riskType":"prompt_injection" if injection==1 else "uncertain",
                  "isCredentialLeak":None,"isPrivateData":None},
        "headStatus":{"riskType":"upstream_binary_weak_proposal" if injection==1 else "abstain",
                      "isCredentialLeak":"abstain","isPrivateData":"abstain"},
    }


class SilverMaskTests(unittest.TestCase):
    def test_positive_source_only_masked_other_heads(self):
        self.assertEqual(expected_sources(example_weak(),example_source()),[("riskType","prompt_injection")])

    def test_source_negative_not_whole_risk_none(self):
        self.assertEqual(expected_sources(example_weak(0),example_source(0)),[])

    def test_wrong_source_text_digest_rejected(self):
        row=example_source()
        row["text"]="tampered"
        with self.assertRaisesRegex(ValueError,"digest"):
            expected_sources(example_weak(),row)

    def test_false_negative_proposal_rejected(self):
        row=example_weak()
        row["labels"]["isCredentialLeak"]=0
        with self.assertRaisesRegex(ValueError,"converted to negative"):
            expected_sources(row,example_source())

    def test_unreviewed_source_cannot_claim_gold(self):
        row=example_weak()
        row["eligibleForThreeHeadTraining"]=True
        with self.assertRaisesRegex(ValueError,"promoted"):
            expected_sources(row,example_source())

    def test_uncertain_not_a_trainable_risk(self):
        self.assertFalse(valid_target("riskType","uncertain"))
        self.assertFalse(valid_target("isCredentialLeak",None))
        self.assertFalse(valid_target("isCredentialLeak",False))
        self.assertTrue(valid_target("isCredentialLeak",0))

    def test_deterministic_hash_sample_key(self):
        self.assertEqual(stable_score("a","riskType","prompt_injection","x"),
                         stable_score("a","riskType","prompt_injection","x"))
        self.assertNotEqual(stable_score("a","riskType","prompt_injection","x"),
                            stable_score("b","riskType","prompt_injection","x"))

    def test_wrong_family_in_synthetic_dev_is_rejected(self):
        def ex(uid,fam):
            return {"id":uid,"family":fam,"text":uid,"state":{"body":uid},
                    "labels":{"riskType":"none","isCredentialLeak":0,"isPrivateData":0}}
        fixture={"schemaVersion":1,"questions":__import__("gen.security",fromlist=["FIXTURE_QUESTIONS"]).FIXTURE_QUESTIONS,
                 "train":[ex("one","family")],"dev":[ex("two","family")]}
        with self.assertRaisesRegex(ValueError,"families leaked"):
            validate_synthetic(fixture)

    def test_balanced_draws_do_not_map_unknowns_to_safe(self):
        data={"riskType":[{"label":v} for v in
                    ["none","credential_exposure","private_data_egress","prompt_injection","destructive_action"]*45],
              "isCredentialLeak":[{"label":v} for v in [0,1]*45],
              "isPrivateData":[{"label":v} for v in [0,1]*45]}
        pools=class_pools(data)
        batch=choose_batch(pools["riskType"],10,random.Random(2),0)
        self.assertEqual({v:sum(r["label"]==v for r in batch) for v in pools["riskType"]},
                         {v:2 for v in pools["riskType"]})

    def test_actual_18800_rows_pass_all_artifact_digests(self):
        if not STAGING.is_dir():
            self.skipTest("prepared 20261029 artifact not installed")
        groups,manifest,dev=load_dataset(STAGING)
        self.assertEqual({k:len(x) for k,x in groups.items()},
                         {"riskType":7600,"isCredentialLeak":5600,"isPrivateData":5600})
        self.assertEqual(len(dev),520)
        self.assertEqual(manifest["independentGold"],0)
        self.assertTrue(all(r["label"]!=0 for task in ("isCredentialLeak","isPrivateData")
                            for r in groups[task] if r["origin"]=="source_weak_positive_not_gold"))


if __name__=="__main__":
    unittest.main()
