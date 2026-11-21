#!/usr/bin/env python3
"""Blind human review priority queues for quarantined Laya Security cases.

All blocked samples are retained. One source family remains in one queue
batch. Source provenance and weak labels NEVER enter blind reviewer files.
Each queue has two blank sheets for independent humans; this tool does not
perform independent adjudication nor promote any record to gold.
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
VERSION="laya-quarantine-human-review-priority-20261027-v1"


def rows(path:Path):
    with path.open(encoding="utf-8") as file:
        for line in file:
            if line.strip():
                item=json.loads(line)
                if not isinstance(item,dict):
                    raise ValueError("non-object quarantine record")
                yield item


def build(source:Path,output:Path,max_cases:int=400)->dict:
    if not 40<=max_cases<=600:
        raise ValueError("review batch size 40..600 required")
    root=(REPO/".training-data"/"laya").resolve()
    if output.exists() or not output.parent.is_dir() or not output.resolve().is_relative_to(root):
        raise ValueError("new immutable ignored review directory required")
    manifest=json.loads((source/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status")!="QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD" or manifest.get("originalRows")!=170890:
        raise ValueError("unsupported quarantine population")
    if (source/"INCOMPLETE").exists():
        raise ValueError("incomplete source")
    groups=collections.defaultdict(list)
    seen=set()
    counts=collections.Counter()
    for record in rows(source/"quarantine.jsonl"):
        case=record.get("record")
        if not isinstance(case,dict) or not record.get("neverPromoteWithoutReview"):
            raise ValueError("unverified quarantine record")
        uid=case.get("id")
        if not isinstance(uid,str) or uid in seen:
            raise ValueError("duplicate quarantine ID")
        seen.add(uid)
        part=case.get("split")
        if part not in ("train","val","test"):
            raise ValueError("unsupported original partition")
        reasons=record.get("reasons")
        if not isinstance(reasons,list) or not reasons:
            raise ValueError("missing source risk reasons")
        family=case["family"]
        groups[(part,family)].append(record)
        counts[part]+=1
    if len(seen)!=manifest["quarantined"]:
        raise ValueError("quarantine manifest count mismatch")
    output.mkdir(exist_ok=False)
    (output/"INCOMPLETE").write_text("human review queue incomplete\n",encoding="utf-8")
    report={
        "status":"BLIND_QUARANTINE_REVIEW_READY_NOT_GOLD",
        "records":len(seen),"partitionCounts":dict(counts),
        "reviewBatchMax":max_cases,"batchCount":0,"batches":[],
        "bothRatersStillBlank":True,
        "noHumanJudgmentsFabricated":True,"goldCases":0,
        "sourceLabelsNotShown":True,"neverTrainOnQuarantinedCasesWithoutApproval":True,
    }
    batches=[]
    for part in ("train","val","test"):
        source_groups=[(family,items) for (p,family),items in groups.items() if p==part]
        # Highest risk of leakage (cross-split verified) first.
        source_groups.sort(key=lambda pair:(
            -int(any("cross_split_verified_nearcopy" in r["reasons"] for r in pair[1])),
            hashlib.sha256((VERSION+":"+pair[0]).encode()).hexdigest()
        ))
        group_batch=[]
        for family,items in source_groups:
            if len(items)>max_cases:
                raise ValueError("one family exceeds review batch capacity")
            if group_batch and sum(len(x[1]) for x in group_batch)+len(items)>max_cases:
                batches.append((part,group_batch))
                group_batch=[]
            group_batch.append((family,items))
        if group_batch:batches.append((part,group_batch))

    global_ids=set()
    by_split_index=collections.Counter()
    for part,group_batch in batches:
        by_split_index[part]+=1
        name=f"{part}-batch-{by_split_index[part]:04d}"
        folder=output/name
        folder.mkdir(exist_ok=False)
        with (folder/"blind-review-queue.jsonl").open("x",encoding="utf-8") as blind,(
            folder/"reviewer-one.blank.jsonl").open("x",encoding="utf-8") as reviewer_one,(
            folder/"reviewer-two.blank.jsonl").open("x",encoding="utf-8") as reviewer_two:
            n=0
            for family,items in group_batch:
                for source_record in items:
                    case=source_record["record"]
                    uid=case["id"]
                    if uid in global_ids:
                        raise ValueError("duplicate blind reviewer case")
                    global_ids.add(uid)
                    blind_case={
                        "id":uid,"text":case["text"],
                        "role":None,"destination":None,
                        "missingVerifiedContext":True,
                        "needsIndependentHumanReview":True,
                        "questions":["riskType","isCredentialLeak","isPrivateData"],
                    }
                    blind.write(json.dumps(blind_case,ensure_ascii=False)+"\n")
                    blank=json.dumps({"id":uid,"status":None,"labels":None,"notes":None})+"\n"
                    reviewer_one.write(blank);reviewer_two.write(blank)
                    n+=1
        report["batches"].append({
            "name":name,"cases":n,
            "sourcePartition":part,
            "suspectedFamilies":len(group_batch),
            "proposedLabelsNotInReviewerQueue":True,
        })
    if global_ids!=seen:
        raise ValueError("missing quarantine cases in review packet")
    report["batchCount"]=len(report["batches"])
    (output/"manifest.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    (output/"INCOMPLETE").unlink()
    return report


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--source",type=Path,required=True)
    parser.add_argument("--out-dir",type=Path,required=True)
    args=parser.parse_args()
    try:
        report=build(args.source,args.out_dir)
        print(json.dumps({
            "status":report["status"],"reviewCases":report["records"],
            "reviewBatches":report["batchCount"],"partitionCounts":report["partitionCounts"],
            "humanGold":report["goldCases"]
        },ensure_ascii=False),flush=True)
        return 0
    except (KeyError,ValueError,TypeError,OSError,json.JSONDecodeError) as ex:
        print(json.dumps({"status":"blocked","reason":str(ex)[:290]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
