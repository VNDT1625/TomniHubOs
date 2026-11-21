#!/usr/bin/env python3
"""Prioritize independent annotation of VALIDATION label disagreements.

Never train from selected examples, never read model predictions into the
blind reviewer queue, and never use the held-out TEST to tune a model.
This is an annotation worklist, not gold and not source-independent eval.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

import joblib
import numpy as np

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
from audit_security_families import corpus_rows

TASK_FILES={"injection":"injection.joblib","action_harm":"action_harm.joblib"}
VERSION="laya-validation-label-audit-priority-v1"


def select_priority(items:list[dict],max_total:int=200,max_per_source:int=60)->tuple[list[dict],dict]:
    if not 1<=max_total<=800 or not 1<=max_per_source<=200:
        raise ValueError("review budget out of bounds")
    seen=set()
    groups=collections.defaultdict(list)
    for row in items:
        if row["id"] in seen:
            raise ValueError("duplicate priority review ID")
        seen.add(row["id"])
        if row["split"]!="val" or row["task"] not in TASK_FILES:
            raise ValueError("only supervised proxy VALIDATION candidates may be selected")
        if not isinstance(row["text"],str) or not row["text"]:
            raise ValueError("review text missing")
        if type(row["originalLabel"]) is not int or row["originalLabel"] not in (0,1):
            raise ValueError("weak label invalid")
        if type(row["modelPrediction"]) is not int or row["modelPrediction"] not in (0,1):
            raise ValueError("model output invalid")
        groups[(row["task"],row["source"])].append(row)
    for name,values in groups.items():
        # Prioritize differences against unreviewed source labels and then
        # minimal distance from the fixed decision boundary. Neither is gold.
        values.sort(key=lambda x:(
            x["originalLabel"]==x["modelPrediction"],
            abs(float(x["margin"])),
            hashlib.sha256((VERSION+":"+x["id"]).encode()).hexdigest()
        ))
    result=[]
    counts=collections.Counter()
    while len(result)<max_total:
        changed=False
        for group in sorted(groups):
            if counts[group]>=max_per_source or not groups[group]:
                continue
            item=groups[group].pop(0)
            result.append(item)
            counts[group]+=1
            changed=True
            if len(result)>=max_total:break
        if not changed:break
    summary={
        "status":"AWAITING_INDEPENDENT_LABEL_VERIFICATION_NOT_GOLD",
        "sampleCount":len(result),
        "maxBudget":max_total,
        "byTaskSource":{f"{task}/{source}":count for (task,source),count in counts.items()},
        "sourceLabelDisagreements":sum(int(x["originalLabel"]!=x["modelPrediction"]) for x in result),
        "selectionUsesValidationOnly":True,
        "testPredictionsUsed":False,
        "weakPredictionsHiddenFromReviewers":True,
        "trainingEligible":0,"humanVerified":0,"independentGold":0,
        "warning":"This validation triage cannot be used to tune on heldout test; source labels and classifier predictions are not gold.",
    }
    return result,summary


def load_validation(split_path:Path,main:Path,credential:Path,models:Path)->list[dict]:
    info=json.loads((split_path/"receipt.json").read_text(encoding="utf-8"))
    if info.get("status")!="UNREVIEWED_UPSTREAM_LABELS_GROUPED_HOLDOUT_NOT_GOLD":
        raise ValueError("unknown public weak-label split")
    selected={}
    with (split_path/"split.jsonl").open(encoding="utf-8") as handle:
        for line in handle:
            row=json.loads(line)
            if row["split"]=="val" and row.get("proxyTask") in TASK_FILES:
                selected[row["id"]]=row
    grouped=collections.defaultdict(list)
    for row in corpus_rows(main,credential):
        item=selected.get(row["id"])
        if item is None: continue
        if item["source"]!=row["source"]:
            raise ValueError("source mismatch while staging validation review")
        grouped[item["proxyTask"]].append({
            "id":row["id"],"text":row["text"],"split":"val",
            "task":item["proxyTask"],"source":row["source"],
            "originalLabel":item["proxyLabel"],
        })
    if sum(map(len,grouped.values()))!=len(selected):
        raise ValueError("missing validation source ID")
    out=[]
    for task,rows in grouped.items():
        model_path=models/TASK_FILES[task]
        if not model_path.is_file():
            raise ValueError("model artifact missing")
        # Local artifact must be one created by this repo; NEVER load external
        # pickle/joblib downloaded from a data source.
        model=joblib.load(model_path)
        texts=[row["text"] for row in rows]
        scores=model.decision_function(texts)
        guesses=model.predict(texts)
        for row,score,pred in zip(rows,scores,guesses):
            out.append({**row,"margin":float(score),"modelPrediction":int(pred)})
    return out


def write(out:Path,chosen:list[dict],summary:dict)->None:
    if out.exists() or not out.parent.is_dir() or not out.resolve().is_relative_to((REPO/".training-data"/"laya").resolve()):
        raise ValueError("output must be a new ignored staging directory")
    out.mkdir(exist_ok=False)
    marker=out/"INCOMPLETE"
    marker.write_text("Review pack incomplete.\n",encoding="utf-8")
    with (out/"blind-review-queue.jsonl").open("x",encoding="utf-8") as blind, (
        out/"private-diagnostic-index.jsonl").open("x",encoding="utf-8") as private, (
        out/"reviewer-one.blank.jsonl").open("x",encoding="utf-8") as r1, (
        out/"reviewer-two.blank.jsonl").open("x",encoding="utf-8") as r2:
        for row in chosen:
            uid=row["id"]
            blind.write(json.dumps({
                "id":uid,"text":row["text"],"language":"unknown",
                "role":None,"destination":None,"contextMissing":True,
                "needsIndependentAnnotation":True,
                "taskQuestions":["riskType","isCredentialLeak","isPrivateData"],
            },ensure_ascii=False)+"\n")
            private.write(json.dumps({
                "id":uid,"task":row["task"],"source":row["source"],
                "originalLabel":row["originalLabel"],
                "modelPrediction":row["modelPrediction"],
                "modelMargin":round(row["margin"],6),
                "trainEligible":False,"sourceSplit":"val",
            },ensure_ascii=False)+"\n")
            for f in (r1,r2):
                f.write(json.dumps({"id":uid,"status":None,"labels":None,"notes":None})+"\n")
    (out/"audit.json").write_text(json.dumps(summary,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    marker.unlink()


def main(argv=None)->int:
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--main-stage",type=Path,required=True)
    p.add_argument("--credential-stage",type=Path,required=True)
    p.add_argument("--model-dir",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args(argv)
    try:
        # Must point to exact local trained baseline; prevents arbitrary
        # user-supplied joblib execution from an unrelated directory.
        expected=(REPO/".training-data"/"laya"/"public-security-proxy-benchmark-701515-20261026").resolve()
        if args.model_dir.resolve()!=expected:
            raise ValueError("only trusted local benchmark models may be loaded")
        items=load_validation(args.split_dir,args.main_stage,args.credential_stage,args.model_dir)
        samples,summary=select_priority(items)
        write(args.out_dir,samples,summary)
        print(json.dumps({"status":summary["status"],"count":summary["sampleCount"],
                          "labelDisagreements":summary["sourceLabelDisagreements"],
                          "byTaskSource":summary["byTaskSource"],
                          "output":str(args.out_dir)},ensure_ascii=False))
        return 0
    except (ValueError,KeyError,OSError,TypeError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:240]}),file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
