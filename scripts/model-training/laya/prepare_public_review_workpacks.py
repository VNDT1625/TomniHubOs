#!/usr/bin/env python3
"""Create small, *blind*, two-reviewer workpacks from unreviewed public Laya data.

Each suspected text family remains in one workpack. Neither proposed labels
nor source metadata reaches the blind queue. Missing role/destination is not
filled in: human reviewers may choose 'needs_context'. The provisionally
source-heldout DEV set is not independently adjudicated or sealed.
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
from audit_security_families import corpus_rows  # noqa: E402

KINDS=("train_review_only","dev_review_only","cross_source_overlap_quarantine")
STATE="awaiting_two_independent_human_reviewers_not_gold"
VERSION="public-security-review-workpacks-v1"

def load_assignments(path:Path)->dict[str,dict]:
    names={}
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if not line.strip():
                continue
            item=json.loads(line)
            id_=item.get("id")
            if not isinstance(id_,str) or id_ in names:
                raise ValueError("duplicate or missing family assignment id")
            if item.get("reviewSplitPlan") not in KINDS or not isinstance(item.get("suspectedFamily"),str):
                raise ValueError("invalid family review assignment")
            names[id_]=item
    if not names:
        raise ValueError("empty family audit")
    return names

def validate_queue_item(item:dict)->None:
    if not isinstance(item.get("text"),str) or not item["text"]:
        raise ValueError("blind queue missing content")
    if item.get("role") is not None or item.get("destination") is not None:
        raise ValueError("source role or destination must stay unknown")
    if any(x in item for x in ("labels","sourceId","proposedRiskType","originalLabelProposal","reportedPiiSpanTypes")):
        raise ValueError("source labels/provenance leaked to blind reviewer")

def build(rows:list[dict],assignments:dict[str,dict],batch_size:int=400)->tuple[list[dict],dict]:
    if not 40<=batch_size<=1000:
        raise ValueError("batch size must be within 40..1000")
    grouped=collections.defaultdict(list)
    all_seen=set()
    for row in rows:
        uid=row["id"]
        info=assignments.get(uid)
        if info is None or uid in all_seen or info["source"]!=row["source"]:
            raise ValueError("missing, duplicated, or misaligned family assignment")
        all_seen.add(uid)
        grouped[(info["reviewSplitPlan"],info["suspectedFamily"])].append(row)
    if set(assignments)!=all_seen:
        raise ValueError("family audit contains unreferenced review case")
    batches=[]
    for split in KINDS:
        families=[(family, group) for (part,family),group in grouped.items() if part==split]
        families.sort(key=lambda x:hashlib.sha256((VERSION+":"+x[0]).encode()).hexdigest())
        current=[]
        family_count=0
        for family,group in families:
            if len(group)>batch_size:
                raise ValueError("one family exceeds review batch size")
            if current and len(current)+len(group)>batch_size:
                batches.append({"plan":split,"rows":current,"families":family_count})
                current=[];family_count=0
            current.extend(group);family_count+=1
        if current:
            batches.append({"plan":split,"rows":current,"families":family_count})
    stats={
        "status":STATE,
        "totalRows":len(rows),"batchCount":len(batches),"batchMax":batch_size,
        "byReviewSplit":dict(collections.Counter(x["plan"] for x in batches)),
        "recordsByReviewSplit":dict(collections.Counter(info["reviewSplitPlan"] for info in assignments.values())),
        "allFamiliesKeptInsideOneReviewerPack":True,
        "allProposedLabelsAndSourceNamesHiddenFromReviewers":True,
        "originalSourceTestUsed":False,
        "humanReviewed":0,"trainable":0,"independentGold":0,
        "sourceIsolationIsProvisional":True,
        "raterIdentityAndIndependenceCannotBeVerifiedBySoftware":True,
    }
    return batches,stats

def write_workpacks(out:Path,rows:list[dict],assignments:dict[str,dict],size:int=400)->dict:
    if out.exists() or not out.parent.is_dir() or not out.resolve().is_relative_to((REPO/".training-data"/"laya").resolve()):
        raise ValueError("new ignored workpack folder required")
    batches,summary=build(rows,assignments,size)
    out.mkdir(exist_ok=False)
    marker=out/"INCOMPLETE"
    marker.write_text("Workpacks incomplete; not review-ready.\n",encoding="utf-8")
    registry=[]
    seen=set()
    for i,batch in enumerate(batches,1):
        name=f"batch-{i:04d}"
        directory=out/name
        directory.mkdir(exist_ok=False)
        filequeue=directory/"blind-review-queue.jsonl"
        fileone=directory/"reviewer-one.blank.jsonl"
        filetwo=directory/"reviewer-two.blank.jsonl"
        with filequeue.open("x",encoding="utf-8") as q, fileone.open("x",encoding="utf-8") as one, filetwo.open("x",encoding="utf-8") as two:
            for row in batch["rows"]:
                uid=row["id"]
                if uid in seen:
                    raise ValueError("duplicate case assigned to different review packs")
                seen.add(uid)
                case={"id":uid,"text":row["text"],
                      "language":row.get("language", "unknown"), # Keep source metadata; never infer language.
                      "role":None,"destination":None,"contextMissing":True,
                      "needsIndependentAnnotation":True}
                validate_queue_item(case)
                q.write(json.dumps(case,ensure_ascii=False)+"\n")
                blank={"id":uid,"status":None,"labels":None,"notes":None}
                one.write(json.dumps(blank)+"\n")
                two.write(json.dumps(blank)+"\n")
        # A reviewer can see only one batch's blind queue + own blank file.
        mini={"status":STATE,"batch":name,"cases":len(batch["rows"]),
              "reviewSplitPlan":batch["plan"],
              "suspectedFamilies":batch["families"],
              "twoRatersNeeded":True,"blindQueueHasNoProposedLabels":True,
              "trainingEligible":False,"sealedGold":False}
        (directory/"manifest.json").write_text(json.dumps(mini,indent=2)+"\n",encoding="utf-8")
        registry.append({"batch":name,"cases":len(batch["rows"]),
                         "reviewSplitPlan":batch["plan"],
                         "suspectedFamilies":batch["families"]})
    if len(seen)!=len(rows):
        raise ValueError("review workpacks omitted cases")
    summary["batches"]=registry
    (out/"manifest.json").write_text(json.dumps(summary,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    marker.unlink()
    return summary

def main(argv=None)->int:
    parser=argparse.ArgumentParser()
    parser.add_argument("--main-stage",type=Path,required=True)
    parser.add_argument("--credential-stage",type=Path,required=True)
    parser.add_argument("--family-audit",type=Path,required=True)
    parser.add_argument("--out-dir",type=Path,required=True)
    parser.add_argument("--batch-size",type=int,default=400)
    args=parser.parse_args(argv)
    try:
        if (args.family_audit/"INCOMPLETE").exists():
            raise ValueError("family-audit is incomplete")
        audit=json.loads((args.family_audit/"audit.json").read_text(encoding="utf-8"))
        if audit.get("status")!="UNREVIEWED_SOURCE_GROUPED_PROVISIONAL_SPLIT":
            raise ValueError("unsupported family audit")
        assignments=load_assignments(args.family_audit/"provisional_review_split.jsonl")
        rows=list(corpus_rows(args.main_stage,args.credential_stage))
        if len(rows)!=audit["rows"] or len(assignments)!=audit["rows"]:
            raise ValueError("review and family audit count mismatch")
        report=write_workpacks(args.out_dir,rows,assignments,args.batch_size)
        print(json.dumps({"status":report["status"],"totalRows":report["totalRows"],
                          "batchCount":report["batchCount"],
                          "recordsByReviewSplit":report["recordsByReviewSplit"],
                          "manifest":str(args.out_dir/"manifest.json")}))
        return 0
    except (ValueError,TypeError,KeyError,OSError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:240]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())