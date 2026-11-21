#!/usr/bin/env python3
"""Verify all 170,890 public annotation IDs, source tags, blind reviewer packs.

Streaming set-based audit: no source label in blind queue, every original
candidate assigned exactly once, and no suspected family crosses batches.
No fake confirmation of semantic correctness, reviewer identity or gold.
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

def verify(split_dir:Path,annotation_dir:Path,review_dir:Path)->dict:
    split=json.loads((split_dir/"manifest.json").read_text(encoding="utf-8"))
    weak=json.loads((annotation_dir/"manifest.json").read_text(encoding="utf-8"))
    review=json.loads((review_dir/"manifest.json").read_text(encoding="utf-8"))
    if any((p/"INCOMPLETE").exists() for p in (split_dir,annotation_dir,review_dir)):
        raise ValueError("incomplete review source")
    if (split.get("totalRows"),weak.get("totalAnnotated"),review.get("totalCases"))!=(170890,170890,170890):
        raise ValueError("all three manifests must match 170890 source examples")
    overall_ids=set()
    findings=collections.Counter()
    splits={}
    for part in PARTS:
        ids={}
        for row in read_lines(split_dir/(part+".jsonl")):
            uid=row["id"]
            if uid in overall_ids or uid in ids:
                raise ValueError("duplicate case across original splits")
            overall_ids.add(uid)
            ids[uid]=(hashlib.sha256(row["text"].encode()).hexdigest(),row["family"])
        expected=split["counts"][part]
        if len(ids)!=expected:
            raise ValueError("source row count invalid")
        seen_annotated=set()
        for label in read_lines(annotation_dir/(part+"-weak-labels.jsonl")):
            uid=label.get("id")
            if uid not in ids or uid in seen_annotated or label.get("split")!=part:
                raise ValueError("annotation ID not aligned")
            seen_annotated.add(uid)
            if label.get("textSHA256")!=ids[uid][0] or label.get("suspectedFamily")!=ids[uid][1]:
                raise ValueError("annotation text/family changed")
            if label.get("eligibleForThreeHeadTraining") is not False or label.get("isSealedGold") is not False:
                raise ValueError("unverified source was improperly promoted")
            heads=label.get("labels")
            status=label.get("headStatus")
            if not isinstance(heads,dict) or set(heads)!={"riskType","isCredentialLeak","isPrivateData"} or not isinstance(status,dict):
                raise ValueError("missing proposed three-head schema")
            for key in ("isCredentialLeak","isPrivateData"):
                val=heads[key]
                if val is not None and (type(val) is not int or val!=1):
                    raise ValueError("absent negative evidence was guessed as binary zero")
            if heads["riskType"] not in ("prompt_injection","destructive_action","uncertain"):
                raise ValueError("unsubstantiated proposed risk class")
            if heads["riskType"]=="uncertain" and status["riskType"]!="abstain":
                raise ValueError("unreviewed uncertain encoded as trainable")
            findings["labels_"+part]+=1
        if seen_annotated!=set(ids):
            raise ValueError("labels missing original candidates")
        batch_index=json.loads((review_dir/part/"batches.json").read_text(encoding="utf-8"))
        if len(batch_index)!=review["batchesBySplit"][part]:
            raise ValueError("blind batch index count mismatch")
        seen_review=set()
        family_pack={}
        for listed in batch_index:
            bname=listed["batch"]
            folder=review_dir/part/bname
            meta=json.loads((folder/"manifest.json").read_text(encoding="utf-8"))
            cases=list(read_lines(folder/"blind-review-queue.jsonl"))
            a=list(read_lines(folder/"reviewer-one.blank.jsonl"))
            b=list(read_lines(folder/"reviewer-two.blank.jsonl"))
            if len(cases)!=meta["cases"] or len(cases)!=listed["cases"] or len(a)!=len(cases) or len(b)!=len(cases):
                raise ValueError("reviewer batch length mismatch")
            new_families=set()
            for idx,item in enumerate(cases):
                uid=item.get("id")
                if uid not in ids or uid in seen_review:
                    raise ValueError("review ID missing or duplicated")
                seen_review.add(uid)
                if item.get("text") is None or hashlib.sha256(item["text"].encode()).hexdigest()!=ids[uid][0]:
                    raise ValueError("review source text no longer matches original")
                if (item.get("role") is not None or item.get("destination") is not None or
                    any(field in item for field in ("labels","source","proposedRiskType","originalLabelProposal","sourcePiiSpanTypes","headStatus"))):
                    raise ValueError("sensitive provenance or source proposals leaked into blind review")
                blank={"id":uid,"status":None,"labels":None,"notes":None}
                if a[idx]!=blank or b[idx]!=blank:
                    raise ValueError("reviewer forms were prefilled")
                fam=ids[uid][1]
                if fam in family_pack and family_pack[fam]!=bname:
                    raise ValueError("family split across batches")
                family_pack[fam]=bname
                new_families.add(fam)
            if len(new_families)!=meta["suspectedFamilies"]:
                raise ValueError("family batch count mismatch")
        if seen_review!=set(ids):
            raise ValueError("not all original cases accessible for review")
        splits[part]={"cases":len(ids),"families":len(family_pack),"batches":len(batch_index)}
        findings["blind_"+part]+=len(seen_review)
    return {
        "status":"VERIFIED_ALL_170890_ANNOTATION_AND_BLIND_REVIEW_COVERAGE_NOT_GOLD",
        "partitions":splits,
        "totalRecords":len(overall_ids),
        "annotationsAligned":sum(v for k,v in findings.items() if k.startswith("labels_")),
        "blindReviewCasesAligned":sum(v for k,v in findings.items() if k.startswith("blind_")),
        "allSourceProposalsHiddenFromReviewers":True,
        "allBinaryUnknownsRemainNull":True,
        "humanAdjudicatedCases":0,"sealedGold":0,
        "doesNotEstablishSemanticLabelCorrectness":True,
        "doesNotEstablishReviewerIndependence":True,
    }

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--annotation-dir",type=Path,required=True)
    p.add_argument("--review-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        folder=args.review_dir.resolve()
        if not folder.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("only ignored repository staging may be verified")
        report=verify(args.split_dir,args.annotation_dir,args.review_dir)
        (args.review_dir/"coverage-validation.json").open("x",encoding="utf-8").write(json.dumps(report,ensure_ascii=False,indent=2)+"\n")
        print(json.dumps(report,ensure_ascii=False),flush=True)
        return 0
    except (OSError,ValueError,TypeError,KeyError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:260]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
