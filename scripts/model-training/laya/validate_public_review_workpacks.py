#!/usr/bin/env python3
"""Verify every immutable blind review workpack and reviewer blank sheet.

No gold or approval transitions: this audit checks only structural integrity,
family grouping, source-heldout review plan, and label blindness.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
from prepare_public_review_workpacks import load_assignments, validate_queue_item  # noqa: E402

def check(root:Path,family_audit:Path)->dict:
    manifest=json.loads((root/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status")!="awaiting_two_independent_human_reviewers_not_gold":
        raise ValueError("invalid blind review workpack")
    if (root/"INCOMPLETE").exists() or (family_audit/"INCOMPLETE").exists():
        raise ValueError("unfinished public review workpacks/audit")
    assignments=load_assignments(family_audit/"provisional_review_split.jsonl")
    actual=collections.Counter()
    seen=set()
    fam_pack={}
    by_batch=[]
    for batch in manifest["batches"]:
        name=batch["batch"]
        if not isinstance(name,str) or not name.startswith("batch-"):
            raise ValueError("invalid workpack name")
        folder=root/name
        meta=json.loads((folder/"manifest.json").read_text(encoding="utf-8"))
        if (meta.get("status")!=manifest["status"] or
            meta.get("cases")!=batch["cases"] or
            meta.get("reviewSplitPlan")!=batch["reviewSplitPlan"]):
            raise ValueError("batch manifest mismatch")
        files=[]
        for filename in ("blind-review-queue.jsonl","reviewer-one.blank.jsonl","reviewer-two.blank.jsonl"):
            with (folder/filename).open(encoding="utf-8") as handle:
                data=[json.loads(line) for line in handle if line.strip()]
            files.append(data)
        queue,one,two=files
        if len(queue)!=batch["cases"] or len(one)!=len(queue) or len(two)!=len(queue):
            raise ValueError("batch file row counts disagree")
        ids=[]
        families=set()
        for i,row in enumerate(queue):
            validate_queue_item(row)
            uid=row.get("id")
            if uid not in assignments or uid in seen:
                raise ValueError("missing or duplicate global blind review ID")
            seen.add(uid);ids.append(uid)
            assigned=assignments[uid]
            if assigned["reviewSplitPlan"]!=meta["reviewSplitPlan"]:
                raise ValueError("source review split inconsistency")
            group=assigned["suspectedFamily"]
            if group in fam_pack and fam_pack[group]!=name:
                raise ValueError("suspected scenario family split across reviewer workpacks")
            fam_pack[group]=name
            families.add(group)
            for blank in (one[i],two[i]):
                if blank!={"id":uid,"status":None,"labels":None,"notes":None}:
                    raise ValueError("reviewer sheets include source labels or prefilled answers")
            actual[meta["reviewSplitPlan"]]+=1
        if len(families)!=meta["suspectedFamilies"]:
            raise ValueError("family count mismatch")
        by_batch.append({"batch":name,"cases":len(ids),"families":len(families)})
    if seen!=set(assignments) or len(seen)!=manifest["totalRows"]:
        raise ValueError("workpacks missed or duplicated original cases")
    if dict(actual)!=manifest["recordsByReviewSplit"]:
        raise ValueError("review split quotas do not match canonical manifest")
    return {
        "status":"VALIDATED_BLIND_REVIEW_WORKPACKS_NOT_GOLD",
        "cases":len(seen),
        "batchCount":len(by_batch),
        "suspectedFamiliesIntact":len(fam_pack),
        "byReviewSplitPlan":dict(actual),
        "reviewerSubmissionsEmpty":True,
        "sourceLabelsHidden":True,
        "humanReviewCompleted":0,
        "trainEligible":0,
        "sealedGold":0,
        "onlyStructurallyAuditedNotSemanticallyIndependent":True,
    }

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--workpacks",type=Path,required=True)
    p.add_argument("--family-audit",type=Path,required=True)
    args=p.parse_args()
    try:
        root=args.workpacks.resolve()
        if not root.is_dir() or not root.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("workpack directory must be ignored repository staging")
        report=check(root,args.family_audit)
        (root/"workpacks-validation.json").open("x",encoding="utf-8").write(json.dumps(report,indent=2)+"\n")
        print(json.dumps(report))
        return 0
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError) as ex:
        print(json.dumps({"status":"blocked","reason":str(ex)[:240]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
