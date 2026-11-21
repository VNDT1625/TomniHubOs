#!/usr/bin/env python3
"""Fail-closed release gate for experimental cleaned-split security probes.

A good-looking weak-label VALIDATION macro-F1 must NEVER be interpreted as
production readiness. This script only writes a negative/advisory receipt,
never registers, copies, deploys, signs or activates model weights.
"""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path

EXPECTED = "EXPERIMENTAL_CLEAN_TRAIN_VAL_SOURCE_WEAK_LABELS_NOT_PRODUCTION"
OOD = "OOD_HAND_AUTHORED_SAFETY_SMOKE_NOT_INDEPENDENT_GOLD"


def sha(path):
    digest=hashlib.sha256()
    with path.open("rb") as f:
        while part := f.read(1<<20):
            digest.update(part)
    return digest.hexdigest()


def evaluate(model_dir:Path,ood_dir:Path):
    experiment=json.loads((model_dir/"experiment.json").read_text(encoding="utf-8"))
    smoke=json.loads((ood_dir/"report.json").read_text(encoding="utf-8"))
    if experiment.get("status") != EXPECTED or smoke.get("status") != OOD:
        raise ValueError("unrecognized frozen experiment or smoke result")
    if (model_dir/"INCOMPLETE").exists() or (ood_dir/"INCOMPLETE").exists():
        raise ValueError("incomplete artifacts")
    if experiment.get("modelRegisteredOrDeployed") is not False:
        raise ValueError("unexpected production registration")
    for artifact,digest in experiment["artifactsSHA256"].items():
        if artifact not in {"shared_tfidf.joblib","injection.joblib","action_harm.joblib"}:
            raise ValueError("unexpected artifact")
        if sha(model_dir/artifact)!=digest:
            raise ValueError("model artifact digest mismatch")
    reasons=[]
    if not experiment.get("isSealedIndependentBenchmark",False):
        reasons.append("NO_INDEPENDENT_SEALED_GOLD_BENCHMARK")
    for name,key in (("riskTypeFiveClassTrained","FIVE_CLASS_RISK_HEAD_NOT_TRAINED"),
                     ("credentialLeakHeadTrained","CREDENTIAL_HEAD_NOT_TRAINED"),
                     ("privateDataEgressHeadTrained","PRIVATE_EGRESS_HEAD_NOT_TRAINED")):
        if experiment.get(name) is not True:
            reasons.append(key)
    if smoke.get("requiresIndependentRealWorldGoldBenchmark") is not False:
        reasons.append("OOD_CASES_ARE_AUTHORED_SMOKE_NOT_REAL_WORLD_GOLD")
    for task in ("injection","action_harm"):
        stats=smoke["tasks"][task]
        if stats["falseNegativeCases"]>0:
            reasons.append("DANGEROUS_CASES_MISSED_"+task.upper())
        if stats["falsePositiveCases"]>0:
            reasons.append("BENIGN_CASES_FALSELY_FLAGGED_"+task.upper())
    if not experiment.get("sourceWeakLabelsAreHumanGold",False):
        reasons.append("SOURCE_LABELS_UNADJUDICATED")
    if not reasons:
        # Even after all above pass, an explicit independent security
        # release process is needed. This diagnostic NEVER authorizes it.
        reasons.append("EXPLICIT_INDEPENDENT_SECURITY_RELEASE_APPROVAL_REQUIRED")
    return {
        "status":"RELEASE_BLOCKED_EXPERIMENTAL_LAYA_NOT_PRODUCTION_READY",
        "productionEligible":False,
        "decision":"DO_NOT_DEPLOY",
        "reasons":reasons,
        "valSourceWeakLabelMacroF1":{task:data["valWeakLabelMetrics"]["macroF1"]
                                    for task,data in experiment["taskResults"].items()},
        "oodHandAuthored":{task:{"falseNegatives":data["falseNegativeCases"],
                               "falsePositives":data["falsePositiveCases"],
                               "authoredCaseCount":data["total"]}
                           for task,data in smoke["tasks"].items()},
        "modelArtifactsSHA256":experiment["artifactsSHA256"],
        "noTestOrProductionTouched":True,
    }


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--models",type=Path,required=True)
    p.add_argument("--ood",type=Path,required=True)
    p.add_argument("--out",type=Path,required=True)
    a=p.parse_args()
    try:
        if a.out.exists() or not a.out.parent.is_dir():
            raise ValueError("receipt must be a new file in an existing local directory")
        report=evaluate(a.models,a.ood)
        a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        print(json.dumps({"status":report["status"],"decision":report["decision"],
                          "reasons":report["reasons"]},ensure_ascii=False))
        return 0
    except (OSError,KeyError,TypeError,ValueError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"INVALID_GATE_INPUT","reason":str(e)[:220]}))
        return 2
if __name__=="__main__":
    raise SystemExit(main())
