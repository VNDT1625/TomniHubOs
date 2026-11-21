#!/usr/bin/env python3
"""Export independent blind human-adjudication workpacks for ALL 170,890 cases.

Keep source-origin 70/15/15 partitions separate; keep all cases in one
suspected family inside one pack. Two blank reviewer sheets; original-source
labels, model guesses and span metadata remain in the private annotation
directory and never appear in the blinded review queue.

This does NOT impersonate human review. Some records need role/destination
context supplied legitimately before reviewer can decide three-head labels.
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
from prepare_full_public_170k import PARTS,read_lines

STATE="AWAITING_TWO_INDEPENDENT_HUMAN_REVIEWERS"
VERSION="laya-full170890-independent-blind-human-review-v1"

def blanks(uid:str)->dict:
    return {"id":uid,"status":None,"labels":None,"notes":None}

def prepare(split_dir:Path,annotations:Path,destination:Path,batch_size:int=400)->dict:
    if not 40<=batch_size<=1000:
        raise ValueError("review batch size 40..1000 required")
    root=(REPO/".training-data"/"laya").resolve()
    if destination.exists() or not destination.parent.is_dir() or not destination.resolve().is_relative_to(root):
        raise ValueError("new ignored immutable workpack directory required")
    split_manifest=json.loads((split_dir/"manifest.json").read_text(encoding="utf-8"))
    label_manifest=json.loads((annotations/"manifest.json").read_text(encoding="utf-8"))
    if split_manifest.get("totalRows")!=170890 or label_manifest.get("totalAnnotated")!=170890:
        raise ValueError("cannot review a partial corpus under full-coverage name")
    if any((path/"INCOMPLETE").exists() for path in (split_dir,annotations)):
        raise ValueError("source split or proposed annotations incomplete")
    destination.mkdir(exist_ok=False)
    (destination/"INCOMPLETE").write_text("Blind review packets incomplete.\n",encoding="utf-8")
    report={
        "status":STATE,"schemaVersion":VERSION,"batchSizeMaximum":batch_size,
        "partitionCounts":{},"batchesBySplit":{},"totalCases":0,"batchCount":0,
        "allOriginLabelsHiddenFromReviewers":True,
        "verifiedRoleDestinationMissingMustAbstain":True,
        "humanReviewed":0,"goldCases":0,"releaseAllowed":False,
        "noForeignToolCallsRecreated":True,
    }
    for part in PARTS:
        rows=list(read_lines(split_dir/(part+".jsonl")))
        if len(rows)!=split_manifest["counts"][part]:
            raise ValueError("source split row count mismatch")
        # Validate proposed-label row IDs without ever embedding the
        # private source annotations into the reviewer packet.
        annotations_by_id=set()
        for meta in read_lines(annotations/(part+"-weak-labels.jsonl")):
            if meta.get("split")!=part or meta.get("id") in annotations_by_id:
                raise ValueError("duplicate/misaligned private proposed label")
            annotations_by_id.add(meta["id"])
        if {r["id"] for r in rows}!=annotations_by_id:
            raise ValueError("reviewer batch IDs do not align with private labels")
        by_family=collections.defaultdict(list)
        for row in rows:
            by_family[row["family"]].append(row)
        groups=sorted(by_family.items(),key=lambda obj:
            hashlib.sha256((VERSION+":"+part+":"+obj[0]).encode()).hexdigest())
        packs=[]
        current=[]
        n_families=0
        for family,group in groups:
            if len(group)>batch_size:
                raise ValueError("one suspected family exceeds max batch size")
            if current and len(current)+len(group)>batch_size:
                packs.append((current,n_families))
                current=[];n_families=0
            current.extend(group);n_families+=1
        if current:packs.append((current,n_families))
        where=destination/part
        where.mkdir(exist_ok=False)
        directory_listing=[]
        for i,(cases,family_count) in enumerate(packs,1):
            folder=where/f"batch-{i:04d}"
            folder.mkdir(exist_ok=False)
            blind_file=folder/"blind-review-queue.jsonl"
            ra_file=folder/"reviewer-one.blank.jsonl"
            rb_file=folder/"reviewer-two.blank.jsonl"
            with blind_file.open("x",encoding="utf-8") as q, (
                 ra_file.open("x",encoding="utf-8")) as first, (
                 rb_file.open("x",encoding="utf-8")) as second:
                for row in cases:
                    q.write(json.dumps({
                        "id":row["id"],"text":row["text"],
                        "language":"unknown","role":None,"destination":None,
                        "missingContext":True,"needsHumanJudgment":True,
                        "labelQuestions":["riskType","isCredentialLeak","isPrivateData"],
                    },ensure_ascii=False)+"\n")
                    line=json.dumps(blanks(row["id"]))+"\n"
                    first.write(line);second.write(line)
            mini={
                "batch":folder.name,"partition":part,"cases":len(cases),
                "suspectedFamilies":family_count,
                "sourceProposalsHidden":True,"gold":0,"humanReviewDone":False,
            }
            (folder/"manifest.json").write_text(json.dumps(mini,indent=2)+"\n",encoding="utf-8")
            directory_listing.append({
                "batch":folder.name,"cases":len(cases),"families":family_count,
            })
        total=sum(x["cases"] for x in directory_listing)
        if total!=len(rows):
            raise ValueError("family-based batching dropped review cases")
        (where/"batches.json").write_text(json.dumps(directory_listing,indent=2)+"\n",encoding="utf-8")
        report["partitionCounts"][part]=total
        report["batchesBySplit"][part]=len(directory_listing)
        report["totalCases"]+=total
        report["batchCount"]+=len(directory_listing)
    if report["totalCases"]!=170890:
        raise ValueError("full public security review pipeline must cover all 170890")
    (destination/"manifest.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    (destination/"INCOMPLETE").unlink()
    return report

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--split-dir",type=Path,required=True)
    parser.add_argument("--annotations",type=Path,required=True)
    parser.add_argument("--out-dir",type=Path,required=True)
    parser.add_argument("--batch-size",type=int,default=400)
    args=parser.parse_args()
    try:
        report=prepare(args.split_dir,args.annotations,args.out_dir,args.batch_size)
        print(json.dumps(report,ensure_ascii=False))
        return 0
    except (OSError,ValueError,TypeError,KeyError,json.JSONDecodeError) as ex:
        print(json.dumps({"status":"blocked","reason":str(ex)[:300]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
