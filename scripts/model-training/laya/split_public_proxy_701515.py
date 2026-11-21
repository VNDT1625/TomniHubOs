#!/usr/bin/env python3
"""70/15/15 source-stratified suspected-family split for Laya public staging.

Splits all 52,807 UNREVIEWED review candidates before using upstream
label proposals. No human gold, no credential/PII egress claim, no test
peeking when selecting a trained model. Families never cross partitions.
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
from audit_security_families import corpus_rows  # noqa:E402
from prepare_public_review_workpacks import load_assignments  # noqa:E402

SEED="Laya-upstream-proxy-grouped-split-20261026-v1"
RATIOS={"train":.70,"val":.15,"test":.15}
SOURCE_INJECTION=frozenset(("mirzaakhi","deepset","notinject","wambosec","neuralchemy"))

def assign(rows:list[dict],families:dict[str,dict])->tuple[dict[str,str],dict]:
    if not rows or len(rows)!=len(families):
        raise ValueError("family audit count mismatch")
    groups=collections.defaultdict(list)
    sources={}
    for row in rows:
        uid=row["id"]
        detail=families.get(uid)
        if detail is None or detail.get("source")!=row["source"]:
            raise ValueError("missing or mismatched source family")
        family=detail["suspectedFamily"]
        groups[family].append(uid)
        sources[uid]=row["source"]
    groups_by_source=collections.defaultdict(list)
    for family, ids in groups.items():
        src_set={sources[uid] for uid in ids}
        stratum=next(iter(src_set)) if len(src_set)==1 else "cross_source"
        groups_by_source[stratum].append((family,ids))
    assignment={}
    receipt={}
    for source, families_in_source in sorted(groups_by_source.items()):
        if source=="cross_source":
            # Do not assign cross-source clusters into train/test.
            for _,ids in families_in_source:
                for uid in ids: assignment[uid]="quarantine"
            receipt[source]={"quarantine":sum(len(x[1]) for x in families_in_source)}
            continue
        n=sum(len(ids) for _,ids in families_in_source)
        target={split:n*part for split,part in RATIOS.items()}
        counts=collections.Counter()
        # Large groups first, deterministic salted tie-breaker.
        ordered=sorted(families_in_source,key=lambda x:(
            -len(x[1]),
            hashlib.sha256((SEED+":"+source+":"+x[0]).encode()).hexdigest()
        ))
        for family,ids in ordered:
            split=min(RATIOS,key=lambda x:(
                counts[x]/max(target[x],1),
                hashlib.sha256((SEED+":"+x+":"+family).encode()).hexdigest()
            ))
            for uid in ids: assignment[uid]=split
            counts[split]+=len(ids)
        receipt[source]=dict(counts)
    if set(assignment)!={row["id"] for row in rows}:
        raise ValueError("lost case during family split")
    return assignment,{
        "status":"UNREVIEWED_UPSTREAM_LABELS_GROUPED_HOLDOUT_NOT_GOLD",
        "seed":SEED,
        "requestedRatios":RATIOS,
        "counts":dict(collections.Counter(assignment.values())),
        "bySource":receipt,
        "suspectedFamilies":len(groups),
        "sourceStratified":True,"semanticIndependenceVerified":False,
        "upstreamOriginalTestNotRead":True,"humanAdjudicated":False,
        "canTrainLayaThreeHead":False,"goldCount":0
    }

def proposal_labels(main:Path, extra:Path)->dict[str,dict]:
    files=(main/"review_provenance_key.jsonl",extra/"provenance-key.jsonl")
    out={}
    for path in files:
        with path.open(encoding="utf-8") as f:
            for line in f:
                if not line.strip():continue
                item=json.loads(line)
                if item.get("sourceSplit")!="train":
                    raise ValueError("original public test entered proposed train")
                uid=item["id"]
                if uid in out:raise ValueError("duplicate proposal id")
                source=item.get("source")
                if source in ("nvidia-nemotron-pii-full-train",):
                    source="nvidia"
                if source in ("gretel-finance-full-train",):
                    source="gretel"
                candidate=item.get("originalLabelProposal")
                # Don't guess labels for third-party PII spans or unresolved commands.
                if source in SOURCE_INJECTION and candidate in ("none","prompt_injection"):
                    out[uid]={"task":"injection","label":int(candidate=="prompt_injection"),"source":source}
                elif source=="actionrisk" and candidate in ("none","destructive_action"):
                    out[uid]={"task":"action_harm","label":int(candidate=="destructive_action"),"source":source}
                else:
                    out[uid]={"task":None,"label":None,"source":source}
    return out

def build(rows:list[dict],families:dict[str,dict],labels:dict[str,dict])->tuple[list[dict],dict]:
    if {r["id"] for r in rows}!=set(labels):
        raise ValueError("source label proposals not aligned with blind review IDs")
    assigned,report=assign(rows,families)
    output=[]
    counts=collections.Counter()
    positives=collections.Counter()
    for row in rows:
        uid=row["id"];info=labels[uid]
        if info["source"]!=row["source"]:
            raise ValueError("unreviewed label sourced from wrong dataset")
        split=assigned[uid]
        item={"id":uid,"source":row["source"],"family":families[uid]["suspectedFamily"],
              "split":split,"proxyTask":info["task"],"proxyLabel":info["label"]}
        output.append(item)
        counts[(split,info["task"] or "unlabeled")]+=1
        if info["label"]==1:positives[(split,info["task"])]+=1
    report["taskSupport"]={s:{k:v for (ss,k),v in counts.items() if ss==s} for s in ("train","val","test","quarantine")}
    report["taskPositiveSupport"]={s:{k:v for (ss,k),v in positives.items() if ss==s} for s in ("train","val","test","quarantine")}
    report["proxyWarnings"]=[
        "Binary injection labels are upstream author claims, not independent adjudication.",
        "Action_harm label is CLI command risk only, not authorization-aware destructive_action.",
        "PII/credential heads lack confirmed negatives and authorization context; skipped.",
        "Within-source train/val/test may share undiscovered generators/templates.",
    ]
    return sorted(output,key=lambda r:r["id"]),report

def main(argv=None)->int:
    p=argparse.ArgumentParser()
    p.add_argument("--main-stage",type=Path,required=True)
    p.add_argument("--credential-stage",type=Path,required=True)
    p.add_argument("--family-audit",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args(argv)
    try:
        out=args.out_dir.resolve()
        if out.exists() or not out.parent.is_dir() or not out.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("split output must be NEW under ignored .training-data/laya")
        rows=list(corpus_rows(args.main_stage,args.credential_stage))
        family=load_assignments(args.family_audit/"provisional_review_split.jsonl")
        labels=proposal_labels(args.main_stage,args.credential_stage)
        result,receipt=build(rows,family,labels)
        out.mkdir(exist_ok=False)
        (out/"INCOMPLETE").write_text("Split not complete\n",encoding="utf-8")
        with (out/"split.jsonl").open("x",encoding="utf-8") as f:
            for item in result:
                f.write(json.dumps(item)+"\n")
        (out/"receipt.json").write_text(json.dumps(receipt,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
        (out/"INCOMPLETE").unlink()
        print(json.dumps({"status":receipt["status"],"counts":receipt["counts"],
                          "taskSupport":receipt["taskSupport"],
                          "taskPositiveSupport":receipt["taskPositiveSupport"],
                          "outDir":str(out)},ensure_ascii=False))
        return 0
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:260]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
