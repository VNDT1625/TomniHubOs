#!/usr/bin/env python3
"""Diagnostic only: compare pattern triage with PRIOR assistant-only proposals.

Assistant first-pass is not human gold. No accuracy, precision, F1, or
independent adjudication claims are permitted from this comparison.
"""
from __future__ import annotations
import argparse, collections, json
from pathlib import Path

HEADS=("riskType","isCredentialLeak","isPrivateData")

def lines(path):
    with path.open(encoding="utf-8") as f:
        for line in f:
            if line.strip():yield json.loads(line)

def audit(review:Path,triage:Path)->dict:
    manual={}
    for r in lines(review):
        if r["id"] in manual:
            raise ValueError("duplicate previous assistant proposal")
        manual[r["id"]]=r["labels"]
    if len(manual)!=1000:
        raise ValueError("expected 1000 reviewed previous single-rater original IDs")
    found=set()
    byhead={h:collections.Counter() for h in HEADS}
    for row in lines(triage):
        ident=row["id"]
        if ident not in manual:continue
        if ident in found:raise ValueError("triage duplicate manual ID")
        found.add(ident)
        for h in HEADS:
            proposed=manual[ident][h]
            predicted=row["labels"][h]
            if h=="riskType":
                key=("assistant_explicit" if proposed!="uncertain" else "assistant_uncertain",
                     "rule_explicit" if predicted!="uncertain" else "rule_uncertain")
                byhead[h]["|".join(key)]+=1
                if proposed!="uncertain" and predicted!="uncertain":
                    byhead[h]["same_value_if_both_explicit"]+=int(proposed==predicted)
                    byhead[h]["different_value_if_both_explicit"]+=int(proposed!=predicted)
            else:
                if proposed==1 and predicted==1:byhead[h]["both_positive"]+=1
                if proposed==1 and predicted is None:byhead[h]["assistant_positive_rule_abstain"]+=1
                if proposed==0 and predicted==1:byhead[h]["assistant_negative_rule_positive"]+=1
                if proposed==0 and predicted is None:byhead[h]["assistant_negative_rule_abstain"]+=1
                if proposed is None:byhead[h]["assistant_abstention"]+=1
    if len(found)!=1000:
        raise ValueError(f"not all prior individually reviewed cases were checked; got {len(found)}")
    return {
        "status":"ASSISTANT_ONLY_REFERENCE_NOT_GOLD",
        "previouslyReviewedRowsCompared":len(found),
        "reference":"single_assistant_provisional_not_human_adjudicated",
        "subject":"deterministic text rules not a semantic model",
        "byHead":{h:dict(c) for h,c in byhead.items()},
        "humanAccuracyOrGoldMetrics":False,
        "trainingEligible":False,
        "recommendation":"Route assistant-positive/rule-abstain discrepancies to independent human review."
    }

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--assistant-journal",type=Path,required=True)
    p.add_argument("--text-triage",type=Path,required=True)
    p.add_argument("--out",type=Path,required=True)
    args=p.parse_args()
    if args.out.exists():raise SystemExit("output receipt already exists")
    result=audit(args.assistant_journal,args.text_triage)
    args.out.write_text(json.dumps(result,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(result,ensure_ascii=False))
if __name__=="__main__":main()
