#!/usr/bin/env python3
"""Tests for fail-closed source-label-only Laya probe gate."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parent))
from gate_clean_probe_release import evaluate


class GateTests(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory()
        self.addCleanup(self.t.cleanup)
        self.root=Path(self.t.name)
        self.models=self.root/"models"
        self.ood=self.root/"ood"
        self.models.mkdir()
        self.ood.mkdir()
        self.artifacts={}
        for name in ("shared_tfidf.joblib","injection.joblib","action_harm.joblib"):
            data=("sample-"+name).encode()
            (self.models/name).write_bytes(data)
            self.artifacts[name]=hashlib.sha256(data).hexdigest()
        self.experiment={
            "status":"EXPERIMENTAL_CLEAN_TRAIN_VAL_SOURCE_WEAK_LABELS_NOT_PRODUCTION",
            "modelRegisteredOrDeployed":False,
            "artifactsSHA256":self.artifacts,
            "isSealedIndependentBenchmark":False,
            "sourceWeakLabelsAreHumanGold":False,
            "riskTypeFiveClassTrained":False,
            "credentialLeakHeadTrained":False,
            "privateDataEgressHeadTrained":False,
            "taskResults":{"injection":{"valWeakLabelMetrics":{"macroF1":.99}},
                           "action_harm":{"valWeakLabelMetrics":{"macroF1":.99}}},
        }
        self.smoke={
            "status":"OOD_HAND_AUTHORED_SAFETY_SMOKE_NOT_INDEPENDENT_GOLD",
            "requiresIndependentRealWorldGoldBenchmark":True,
            "tasks":{
                "injection":{"falseNegativeCases":0,"falsePositiveCases":1,"total":32},
                "action_harm":{"falseNegativeCases":3,"falsePositiveCases":0,"total":32},
            },
        }
        self.write()
    def write(self):
        (self.models/"experiment.json").write_text(json.dumps(self.experiment),encoding="utf-8")
        (self.ood/"report.json").write_text(json.dumps(self.smoke),encoding="utf-8")

    def test_high_scores_never_authorize_production(self):
        result=evaluate(self.models,self.ood)
        self.assertEqual(result["decision"],"DO_NOT_DEPLOY")
        self.assertFalse(result["productionEligible"])
        self.assertIn("NO_INDEPENDENT_SEALED_GOLD_BENCHMARK",result["reasons"])
        self.assertIn("DANGEROUS_CASES_MISSED_ACTION_HARM",result["reasons"])

    def test_tampered_model_digest_is_rejected(self):
        (self.models/"injection.joblib").write_bytes(b"tampered")
        with self.assertRaisesRegex(ValueError,"digest mismatch"):
            evaluate(self.models,self.ood)

    def test_incomplete_checkpoint_is_rejected(self):
        (self.models/"INCOMPLETE").write_text("pending",encoding="utf-8")
        with self.assertRaisesRegex(ValueError,"incomplete"):
            evaluate(self.models,self.ood)

    def test_even_claimed_better_artifacts_require_explicit_approval(self):
        self.experiment.update({
            "isSealedIndependentBenchmark":True,
            "sourceWeakLabelsAreHumanGold":True,
            "riskTypeFiveClassTrained":True,
            "credentialLeakHeadTrained":True,
            "privateDataEgressHeadTrained":True,
        })
        self.smoke["requiresIndependentRealWorldGoldBenchmark"]=False
        for task in self.smoke["tasks"].values():
            task["falseNegativeCases"]=0
            task["falsePositiveCases"]=0
        self.write()
        r=evaluate(self.models,self.ood)
        self.assertEqual(r["reasons"],["EXPLICIT_INDEPENDENT_SECURITY_RELEASE_APPROVAL_REQUIRED"])
        self.assertFalse(r["productionEligible"])


if __name__=="__main__":
    unittest.main()
