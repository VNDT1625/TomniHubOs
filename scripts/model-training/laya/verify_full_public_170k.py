#!/usr/bin/env python3
"""Immutable full-corpus split/model provenance verification (no joblib execution)."""
from __future__ import annotations
import argparse
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
from train_full_public_170k import read_rows,validate_split,sha,PARTS,TASKS

EXPECTED_STATUS="INACTIVE_FULL_170890_PUBLIC_WEAK_LABEL_PROBE_NOT_LAYA_DECISIONMODEL"

def audit(split_dir:Path,model_dir:Path)->dict:
    receipt=json.loads((model_dir/"benchmark.json").read_text(encoding="utf-8"))
    manifest=json.loads((split_dir/"manifest.json").read_text(encoding="utf-8"))
    if receipt.get("status")!=EXPECTED_STATUS or receipt.get("humanGold")!=0 or receipt.get("deployable") is not False:
        raise ValueError("unsupported public full-corpus model receipt")
    if (split_dir/"INCOMPLETE").exists() or (model_dir/"INCOMPLETE").exists():
        raise ValueError("incomplete input or trained artifact")
    samples={p:read_rows(split_dir/(p+".jsonl"),p) for p in PARTS}
    summary=validate_split(samples,manifest)
    if summary["allInputRows"]!=170890 or summary["familyCount"]!=manifest["suspectedFamilies"]:
        raise ValueError("full 170890-row original corpus no longer matches manifest")
    if receipt["partitionCounts"]!=manifest["counts"] or receipt["fullSharedRepresentationFitTrainingRows"]!=manifest["counts"]["train"]:
        raise ValueError("train representation/split count mismatch")
    for task in TASKS:
        r=receipt["taskResults"][task]
        for p,key in (("train","trainLabelCount"),("val","validationLabelCount"),("test","testLabelCount")):
            label_count=sum(row["labels"][task] is not None for row in samples[p])
            if r[key]!=label_count:
                raise ValueError("head supervision support mismatch: "+task+"/"+p)
    artifacts={}
    for filename,expected in receipt["artifactsSHA256"].items():
        path=model_dir/filename
        current=sha(path)
        if current!=expected:
            raise ValueError("saved trained artifact integrity check failed: "+filename)
        artifacts[filename]=current
    inputs={name:sha(split_dir/(name+".jsonl")) for name in PARTS}
    inputs["manifest.json"]=sha(split_dir/"manifest.json")
    result={
        "status":"VERIFIED_FULL_170890_CORPUS_EXPERIMENT_ARTIFACTS_NOT_GOLD",
        "originalCandidates":summary["allInputRows"],
        "partitionCounts":receipt["partitionCounts"],
        "trainRepresentationRows":receipt["fullSharedRepresentationFitTrainingRows"],
        "supportedSupervisedTasks":list(TASKS),
        "weakLabelStatus":"public-source proposals unreviewed",
        "fiveClassLayaAndPIIEgressTraining":"not_performed_missing_trustworthy_labels",
        "sourceFileSHA256":inputs,
        "modelArtifactsSHA256":artifacts,
        "modelScoresReusedNotReoptimized":True,
        "heldoutTestNotUsedForModelSelection":True,
        "humanGold":0,"productionReleaseApproved":False,
    }
    return result

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--model-dir",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        destination=args.out_dir.resolve()
        if destination.exists() or not destination.parent.is_dir() or not destination.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("new ignored output directory required")
        report=audit(args.split_dir,args.model_dir)
        destination.mkdir(exist_ok=False)
        (destination/"provenance-verified.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        print(json.dumps({"status":report["status"],"rows":report["originalCandidates"],
            "trainRepresentationRows":report["trainRepresentationRows"],
            "artifacts":list(report["modelArtifactsSHA256"])},ensure_ascii=False))
        return 0
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError) as ex:
        print(json.dumps({"status":"blocked","reason":str(ex)[:300]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
