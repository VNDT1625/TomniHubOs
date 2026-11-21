#!/usr/bin/env python3
"""Compare independent submissions for ONE public 170k blind batch.

No automatic gold approval. An unresolved case (needs_context) stays
unlabeled even when raters agree. Separate third-party adjudication is
required for disputes. Reviewer identity, license, correctness and
permission context cannot be established in this CLI.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
import compare_public_review_workpack as comparator

def compare_batch(batch:Path,rater_one:Path,rater_two:Path,name_one:str,name_two:str,
                  adjudication:Path|None=None)->tuple[dict,list[dict]]:
    expected=(REPO/".training-data"/"laya"/"public-security-all170k-blind-review-20261027").resolve()
    folder=batch.resolve()
    if not folder.is_relative_to(expected) or folder.parent.parent!=expected:
        raise ValueError("only an exact 170k blind review batch inside a split is supported")
    manifest=json.loads((folder/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("gold")!=0 or manifest.get("humanReviewDone") is not False:
        raise ValueError("unexpected approved human gold or review metadata")
    part=folder.parent.name
    if part not in ("train","val","test") or manifest.get("partition")!=part:
        raise ValueError("reviewer submission split mismatch")
    blind=folder/"blind-review-queue.jsonl"
    ids=comparator.load_blind(blind)
    if len(ids)!=manifest["cases"]:
        raise ValueError("review batch manifest count mismatch")
    first=comparator.load_ratings(rater_one,set(ids))
    second=comparator.load_ratings(rater_two,set(ids))
    agreed={}
    if adjudication:
        for row in comparator.jsonl(adjudication):
            comparator.check_rating(row)
            if row["id"] in agreed:raise ValueError("duplicate adjudicated case")
            agreed[row["id"]]=row
    audit,proposal=comparator.compare(first,second,name_one,name_two,agreed)
    audit.update({
        "partition":part,"reviewBatch":folder.name,
        "blindQueueSHA256":hashlib.sha256(blind.read_bytes()).hexdigest(),
        "sourceWeakLabelsNotShown":True,
        "reviewerIdentityAndIndependenceStillRequireHumanVerification":True,
        "trainingEligible":0,"sealedGold":0,
        "status":"HUMAN_REVIEW_PROPOSAL_PENDING_OWNER_SIGNOFF" if audit["pendingAdjudication"]==0
                 else "HUMAN_REVIEW_DISPUTES_PENDING_ADJUDICATION",
    })
    return audit,proposal

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--batch",type=Path,required=True)
    p.add_argument("--reviewer-one",type=Path,required=True)
    p.add_argument("--reviewer-two",type=Path,required=True)
    p.add_argument("--name-one",required=True)
    p.add_argument("--name-two",required=True)
    p.add_argument("--adjudication",type=Path)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        out=args.out_dir.resolve()
        if out.exists() or not out.parent.is_dir() or not out.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("new ignored immutable review comparison output required")
        audit,proposals=compare_batch(args.batch,args.reviewer_one,args.reviewer_two,
                                       args.name_one,args.name_two,args.adjudication)
        out.mkdir(exist_ok=False)
        (out/"audit.json").write_text(json.dumps(audit,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
        with (out/"human-review-proposals-not-gold.jsonl").open("x",encoding="utf-8") as f:
            for row in proposals:
                f.write(json.dumps(row,ensure_ascii=False)+"\n")
        print(json.dumps({"status":audit["status"],"batch":audit["reviewBatch"],
                          "reviewersSubmitted":audit["bothReviewersSubmitted"],
                          "pendingDisputes":audit["pendingAdjudication"],
                          "candidateProposals":len(proposals),"humanGold":0}))
        return 0 if audit["pendingAdjudication"]==0 else 2
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:300]}),file=sys.stderr)
        return 3

if __name__=="__main__":
    raise SystemExit(main())
