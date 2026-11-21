#!/usr/bin/env python3
"""Disjoint synthetic credential-span priority review, not credential truth labels.

Uses public PII TRAIN-only sources; excludes IDs already sampled in main 50k
blind review. Explicit span-type metadata is not proof of credential exfiltration.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]/".training-data"/"laya"
SOURCES={
    "nvidia":("public-security-nvidia-full-train-20261026",2000),
    "gretel":("public-security-gretel-full-train-20261026",600),
}
TAGS={"password","api_key"}
VERSION="laya-credential-review-priority-v1"


def lines(path):
    with path.open(encoding="utf-8") as f:
        for item in f:
            if item.strip():yield json.loads(item)


def select(excluded:set[str],source:str,rows:list[dict],limit:int)->tuple[list[dict],dict]:
    matches=[row for row in rows if row["id"] not in excluded and
             row.get("origin",{}).get("sourceSplit")=="train" and
             (set(row.get("reportedPiiSpanTypes",[]))&TAGS) and
             row.get("trainingEligible") is False]
    matches.sort(key=lambda x:hashlib.sha256((VERSION+":"+x["id"]).encode()).hexdigest())
    return matches[:limit],{"matchesOutsideMainReview":len(matches),"selected":min(limit,len(matches))}


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--main-review",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        if args.out_dir.exists() or not args.out_dir.parent.is_dir() or not args.out_dir.resolve().is_relative_to(ROOT.resolve()):
            raise ValueError("new immutable staging output required")
        if args.main_review.resolve()!= (ROOT/"public-security-review-scale-verified-v4-20261026").resolve():
            raise ValueError("priority queue must exclude exact verified main review")
        previously={row["originalId"] for row in lines(args.main_review/"review_provenance_key.jsonl")}
        selected=[]
        stats={}
        for name,(folder,cap) in SOURCES.items():
            source=list(lines(ROOT/folder/"review_candidates.jsonl"))
            portion,stat=select(previously,name,source,cap)
            stats[name]=stat
            selected.extend(portion)
        out=args.out_dir
        out.mkdir(exist_ok=False)
        marker=out/"INCOMPLETE"
        marker.write_text("review queue incomplete\n")
        with (out/"blind-review-queue.jsonl").open("x",encoding="utf-8") as blind, (out/"provenance-key.jsonl").open("x",encoding="utf-8") as key:
            for row in selected:
                id_="cred_review_"+hashlib.sha256(row["id"].encode()).hexdigest()[:24]
                blind.write(json.dumps({
                    "id":id_,"text":row["text"],
                    "language":row["language"],"role":None,"destination":None,
                    "missingContext":True,"trainingEligible":False,"sealedGold":False,
                    "questionKeys":["riskType","isCredentialLeak","isPrivateData"],
                    "needsIndependentAnnotation":True,
                },ensure_ascii=False)+"\n")
                key.write(json.dumps({
                    "id":id_,"source":row["origin"]["sourceId"],
                    "originalId":row["id"],"sourceSplit":"train",
                    "reportedSpanTypes":row["reportedPiiSpanTypes"],
                    "notAdjudicated":True,
                },ensure_ascii=False)+"\n")
        report={
            "status":"UNREVIEWED_CREDENTIAL_TAG_PRIORITIZATION_NOT_GOLD",
            "cases":len(selected),"sourceStats":stats,
            "disjointFromMainReviewByOriginalId":True,
            "sourceEvidence":"synthetic PII tags only",
            "credentialLeakTrueLabels":0,"trainEligible":0,"sealedGold":0,
            "noAutomaticEgressOrAuthLabelInference":True,
            "note":"Original PII spans 'password' and 'api_key' are annotations for reviewer triage, not actual leaked credentials.",
        }
        (out/"audit.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        marker.unlink()
        print(json.dumps(report))
        return 0
    except (ValueError,TypeError,KeyError,OSError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"blocked","reason":str(e)[:250]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
