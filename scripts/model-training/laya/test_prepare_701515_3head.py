#!/usr/bin/env python3
"""Source-owned 70/15/15 synthetic three-head fixtures, no weak-label gold."""
from __future__ import annotations
import json,sys,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT/"gen"))
import prepare_701515_3head as trial
from train_and_evaluate import load_fixture

class TestRealLayaSynthetic(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source=json.loads((ROOT.parents[2]/".training-data"/"laya"/"synthetic-ap20-typed-inert-v1"/"dataset.json").read_text(encoding="utf-8"))

    def test_split_balances_all_security_heads_by_family(self):
        fixture,receipt=trial.select(self.source)
        self.assertEqual(receipt["examplesBySplit"],{"train":1120,"dev":240,"eval":240})
        self.assertEqual(receipt["uniqueFamiliesBySplit"],{"train":280,"dev":60,"eval":60})
        self.assertEqual(receipt["ratios"],{"train":.7,"dev":.15,"eval":.15})
        self.assertTrue(receipt["noHumanAdjudicatedGold"])
        self.assertTrue(receipt["noPublicWeakLabelTraining"])
        for split in ("train","dev","eval"):
            self.assertEqual(len({r["family"] for r in fixture[split]})*4,len(fixture[split]))
            self.assertEqual({key:sum(r["labels"]["riskType"]==key for r in fixture[split]) for key in (
                "none","credential_exposure","private_data_egress","prompt_injection","destructive_action"
            )},{key:len(fixture[split])//5 for key in (
                "none","credential_exposure","private_data_egress","prompt_injection","destructive_action"
            )})

    def test_fails_closed_when_one_split_lacks_sufficient_independent_families(self):
        with self.assertRaisesRegex(ValueError,"insufficient split-owned"):
            trial.select(self.source,{"train":91,"dev":6,"eval":6})
        with self.assertRaisesRegex(ValueError,"invalid number of forms"):
            trial.select(self.source,forms=5)

if __name__=="__main__":
    unittest.main()
