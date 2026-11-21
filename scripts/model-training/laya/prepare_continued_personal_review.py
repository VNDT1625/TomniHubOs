#!/usr/bin/env python3
"""Stage next blind 1000 original TRAIN records without repeating previously reviewed IDs.

Previously fixed per-source quotas may run out (notinject). Source distribution
is explicitly a coverage heuristic and NEVER model predictions, human gold,
or evidence of reviewer completion.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2] / ".training-data" / "laya"
SEED = "laya-followup-blind-review-20261028-v1"
SOURCES = ("mirzaakhi","deepset","wambosec","neuralchemy","nvidia","gretel","actionrisk","notinject")

def read_ids(folders: list[Path]) -> set[str]:
    seen = set()
    for folder in folders:
        with (folder / "case-index.jsonl").open(encoding="utf-8") as f:
            for line in f:
                if not line.strip(): continue
                uid = json.loads(line)["id"]
                if uid in seen: raise ValueError("duplicate prior ID: " + uid)
                seen.add(uid)
    return seen

def select(split:Path, excluded:set[str], count:int=1000, maxlen:int=440) -> list[dict]:
    groups: dict[str,list[tuple[str,dict]]] = collections.defaultdict(list)
    with (split/"train.jsonl").open(encoding="utf-8") as f:
        for line in f:
            if not line.strip(): continue
            row=json.loads(line)
            text=row["text"]
            if row["id"] in excluded or row["split"]!="train" or row["source"] not in SOURCES:
                continue
            if not 30 <= len(text) <= maxlen: continue
            k=hashlib.sha256((SEED+":"+row["id"]).encode("utf-8")).hexdigest()
            groups[row["source"]].append((k,row))
    for group in groups.values(): group.sort(key=lambda pair:pair[0])
    chosen = []
    # Round-robin source coverage; do not repeat or pad depleted sources.
    active=list(SOURCES)
    i=0
    while len(chosen)<count and active:
        source=active[i%len(active)]
        if groups[source]:
            _,row=groups[source].pop(0)
            chosen.append(row)
            i+=1
        else:
            active.remove(source)
            i=0
    if len(chosen)<count: raise ValueError(f"only {len(chosen)} eligible unreviewed cases")
    if len({r["id"] for r in chosen})!=count:
        raise ValueError("duplicate staged ID")
    return chosen

def stage(split:Path, prior:list[Path], out:Path, count:int, maxlen:int)->dict:
    if not out.parent.is_dir() or out.exists() or not out.resolve().is_relative_to(ROOT.resolve()):
        raise ValueError("expected a NEW immutable local .training-data/laya directory")
    excluded=read_ids(prior)
    chosen=select(split,excluded,count,maxlen)
    counts=collections.Counter(r["source"] for r in chosen)
    out.mkdir(exist_ok=False)
    with (out/"case-index.jsonl").open("x",encoding="utf-8") as idx, (out/"blind-text.jsonl").open("x",encoding="utf-8") as blind:
        for i,row in enumerate(chosen,1):
            digest=hashlib.sha256(row["text"].encode("utf-8")).hexdigest()
            idx.write(json.dumps({"case":i,"id":row["id"],"split":"train","family":row["family"],
                                  "textSHA256":digest},ensure_ascii=False)+"\n")
            blind.write(json.dumps({"case":i,"text":row["text"]},ensure_ascii=False)+"\n")
    receipt={"status":"BLIND_ASSISTANT_REVIEW_AWAITING_INDIVIDUAL_LABELS",
             "cases":len(chosen),"priorReviewedIDsExcluded":len(excluded),
             "sourceCoverageNotFixedQuotas":dict(counts),
             "maxSourceChars":maxlen,"onlyOriginalTrain":True,
             "sourceLabelsInBlind":False,"humanGold":0,
             "proposedAssistantLabelsCompleted":0,"deployable":False}
    (out/"manifest.json").write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(receipt,ensure_ascii=False))
    return receipt

def main()->int:
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--prior-packet",type=Path,action="append",required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    p.add_argument("--count",type=int,default=1000)
    p.add_argument("--max-source-length",type=int,default=440)
    a=p.parse_args()
    try:
        if a.count<1 or a.max_source_length<30: raise ValueError("invalid count/length")
        stage(a.split_dir,a.prior_packet,a.out_dir,a.count,a.max_source_length)
        return 0
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:250]}))
        return 2

if __name__=="__main__":raise SystemExit(main())
