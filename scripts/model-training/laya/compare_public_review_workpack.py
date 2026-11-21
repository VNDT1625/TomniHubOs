#!/usr/bin/env python3
"""Compare two public-security blind review submissions, never claim gold.

Status 'needs_context' is first class: original source has no trustworthy
role/destination so a reviewer must NOT invent private-data egress labels.
Reviewer IDs and independence cannot be verified by a program.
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
sys.path.insert(0,str(HERE/"label"))
import review  # noqa:E402

STATUS=frozenset(("labeled","needs_context","out_of_scope"))
VERSION="public-security-independent-review-comparison-v1"

def jsonl(path:Path):
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                value=json.loads(line)
                if not isinstance(value,dict):
                    raise ValueError("non-object row in review")
                yield value

def check_rating(row:dict)->None:
    if set(row)!={"id","status","labels","notes"}:
        raise ValueError("review rows must have id/status/labels/notes only")
    if not isinstance(row["id"],str) or not row["id"]:
        raise ValueError("review id invalid")
    status=row["status"]
    if status not in STATUS:
        raise ValueError("reviewer must explicitly label, request context or mark out of scope")
    notes=row["notes"]
    if notes is not None and (not isinstance(notes,str) or len(notes)>1000):
        raise ValueError("review notes must be null or <=1000 chars")
    if status=="labeled":
        review.validate_review_labels(row["labels"])
    elif row["labels"] is not None:
        raise ValueError("unresolved/out-of-scope rows must not invent labels")
    elif not isinstance(notes,str) or not notes.strip():
        raise ValueError("unresolved/out-of-scope cases require a reviewer explanation")

def load_ratings(path:Path, ids:set[str])->dict[str,dict]:
    records={}
    for row in jsonl(path):
        check_rating(row)
        uid=row["id"]
        if uid in records:
            raise ValueError("duplicate review id")
        records[uid]=row
    if set(records)!=ids:
        raise ValueError("reviewer did not complete exactly the assigned case IDs")
    return records

def load_blind(path:Path)->dict[str,str]:
    cases={}
    for case in jsonl(path):
        uid=case.get("id")
        if not isinstance(uid,str) or uid in cases:
            raise ValueError("duplicate/invalid blind id")
        if (not isinstance(case.get("text"),str) or
            case.get("role") is not None or case.get("destination") is not None or
            any(k in case for k in ("labels","proposedRiskType","reportedPiiTypes","source"))):
            raise ValueError("nonblind public review packet")
        cases[uid]=hashlib.sha256(case["text"].encode()).hexdigest()
    if not cases:
        raise ValueError("empty blind review packet")
    return cases

def compare(first:dict[str,dict],second:dict[str,dict],
            name_one:str,name_two:str, adjudication:dict[str,dict]|None=None)->tuple[dict,list[dict]]:
    if not name_one.strip() or not name_two.strip() or name_one.strip()==name_two.strip():
        raise ValueError("two different human reviewer identifiers required")
    if set(first)!=set(second) or not first:
        raise ValueError("raters must complete exact same nonempty case IDs")
    for row in list(first.values())+list(second.values()):
        check_rating(row)
    disputes=[]
    proposals=[]
    stats=collections.Counter()
    paired={key:([],[]) for key in review.HEADS}
    for uid in sorted(first):
        a,b=first[uid],second[uid]
        if a["id"]!=uid or b["id"]!=uid:
            raise ValueError("review ID mismatched")
        if a["status"]=="labeled" and b["status"]=="labeled":
            for key in review.HEADS:
                paired[key][0].append(a["labels"][key])
                paired[key][1].append(b["labels"][key])
        conflict=a["status"]!=b["status"] or (a["status"]=="labeled" and a["labels"]!=b["labels"])
        if conflict:
            disputes.append({"id":uid,"reviewerOneStatus":a["status"],"reviewerTwoStatus":b["status"],
                             "needsAdjudication":True})
            stats["disputes"]+=1
            continue
        stats[a["status"]]+=1
        proposals.append({"id":uid,"status":a["status"],"labels":a["labels"] if a["status"]=="labeled" else None,
                          "pendingHumanSignoff":True})
    adjudication=adjudication or {}
    if set(adjudication)-{x["id"] for x in disputes}:
        raise ValueError("adjudicator supplied a non-disputed case")
    for uid, row in adjudication.items():
        check_rating(row)
        if row["id"]!=uid:
            raise ValueError("adjudication ID mismatch")
        proposals.append({"id":uid,"status":row["status"],
                          "labels":row["labels"] if row["status"]=="labeled" else None,
                          "pendingHumanSignoff":True})
        stats["adjudicatedDisputes"]+=1
    disagreements=len(disputes)-len(adjudication)
    agreements={}
    for key,(a,b) in paired.items():
        # Sparse classes can make kappa undefined/unstable; disclose denominator.
        agreements[key]={"pairedLabeledCases":len(a),
                         "kappa":round(review.kappa(a,b),6) if len(a)>1 else None}
    result={
        "status":"review_proposal_only_not_gold" if disagreements==0 else "awaiting_independent_adjudication",
        "schemaVersion":VERSION,
        "caseCount":len(first),"bothReviewersSubmitted":True,
        "ratersSelfReported":[name_one,name_two],
        "reviewerIdentityVerified":False,"reviewerIndependenceVerified":False,
        "agreementsByHead":agreements,
        "summary":dict(stats),
        "pendingAdjudication":disagreements,
        "proposedCasesIncludingResolvedDisagreements":len(proposals),
        "reviewedGold":0,"eligibleForTraining":False,"eligibleForSealed":False,
        "warning":"Two submissions and kappa do not attest real reviewer identity, provenance, consent or quality.",
    }
    return result,sorted(proposals,key=lambda x:x["id"])

def main(argv=None)->int:
    parser=argparse.ArgumentParser()
    parser.add_argument("--batch",type=Path,required=True)
    parser.add_argument("--reviewer-one",type=Path,required=True)
    parser.add_argument("--reviewer-two",type=Path,required=True)
    parser.add_argument("--name-one",required=True)
    parser.add_argument("--name-two",required=True)
    parser.add_argument("--adjudication",type=Path)
    parser.add_argument("--out-dir",type=Path,required=True)
    args=parser.parse_args(argv)
    try:
        batch=args.batch.resolve()
        out=args.out_dir.resolve()
        if out.exists() or not out.parent.is_dir() or not out.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("new immutable output must be in ignored .training-data/laya")
        if not batch.is_relative_to((REPO/".training-data"/"laya"/"public-security-review-workpacks-20261026").resolve()):
            raise ValueError("comparison must use an exact public review batch")
        manifest=json.loads((batch/"manifest.json").read_text(encoding="utf-8"))
        if manifest.get("status")!="awaiting_two_independent_human_reviewers_not_gold":
            raise ValueError("unsupported review batch")
        blind=load_blind(batch/"blind-review-queue.jsonl")
        if len(blind)!=manifest["cases"]:
            raise ValueError("batch manifest case count mismatches queue")
        a=load_ratings(args.reviewer_one,set(blind))
        b=load_ratings(args.reviewer_two,set(blind))
        adj={}
        if args.adjudication:
            for row in jsonl(args.adjudication):
                check_rating(row)
                if row["id"] in adj: raise ValueError("duplicate adjudicated case")
                adj[row["id"]]=row
        report,proposed=compare(a,b,args.name_one,args.name_two,adj)
        report["batchManifestSHA256"]=hashlib.sha256((batch/"manifest.json").read_bytes()).hexdigest()
        report["blindSourceSHA256"]=hashlib.sha256((batch/"blind-review-queue.jsonl").read_bytes()).hexdigest()
        out.mkdir(exist_ok=False)
        (out/"audit.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
        with (out/"human-review-proposal-not-gold.jsonl").open("x",encoding="utf-8") as file:
            for row in proposed:
                file.write(json.dumps(row,ensure_ascii=False)+"\n")
        print(json.dumps(report,ensure_ascii=False))
        return 0 if report["pendingAdjudication"]==0 else 2
    except (ValueError,KeyError,TypeError,OSError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:250]}),file=sys.stderr)
        return 3

if __name__=="__main__":
    raise SystemExit(main())
