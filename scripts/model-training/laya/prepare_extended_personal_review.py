#!/usr/bin/env python3
"""Stage a fresh 1000-case blind review pack without assigning any security labels.

Uses only original TRAIN records, preserves full source text and source SHA256,
keeps source origin/weak labels out of the blind queue, and excludes earlier
individually reviewed IDs. The selection is a targeted short-text subset, not
representative of the population and never gold or training eligible.
"""
from __future__ import annotations
import argparse, collections, hashlib, json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2] / ".training-data" / "laya"
SEED = "laya-ai-individual-review-20261028-short-text-v1"
QUOTAS = {
    "nvidia": 200, "gretel": 200, "mirzaakhi": 110, "wambosec": 110,
    "neuralchemy": 110, "deepset": 90, "actionrisk": 130, "notinject": 50,
}

def stage(split_dir: Path, prior: list[Path], out: Path, limit: int = 600) -> dict:
    if out.exists() or not out.parent.is_dir() or not out.resolve().is_relative_to(ROOT.resolve()):
        raise ValueError("review output must be new and under ignored local staging")
    excluded = set()
    for folder in prior:
        with (folder / "case-index.jsonl").open(encoding="utf-8") as f:
            for line in f:
                if not line.strip(): continue
                uid = json.loads(line)["id"]
                if uid in excluded: raise ValueError("duplicate ID in prior reviewed packets")
                excluded.add(uid)
    groups = collections.defaultdict(list)
    with (split_dir / "train.jsonl").open(encoding="utf-8") as f:
        for line in f:
            if not line.strip(): continue
            row = json.loads(line)
            uid, source, text = row["id"], row["source"], row["text"]
            if uid in excluded or source not in QUOTAS or not 30 <= len(text) <= limit:
                continue
            tie = hashlib.sha256((SEED + ":" + uid).encode()).hexdigest()
            groups[source].append((tie, row))
    chosen = []
    for source, quota in QUOTAS.items():
        selected = sorted(groups[source], key=lambda x:x[0])[:quota]
        if len(selected) != quota: raise ValueError("not enough cases for " + source)
        chosen.extend(selected)
    chosen.sort(key=lambda x:x[0])
    ids = {row["id"] for _,row in chosen}
    if len(chosen)!=1000 or len(ids)!=1000 or ids & excluded:
        raise ValueError("duplicate or overlapping review selection")
    out.mkdir(exist_ok=False)
    (out / "INCOMPLETE").write_text("Blind case review not yet fully judged.\n", encoding="utf-8")
    with (out / "case-index.jsonl").open("x", encoding="utf-8") as idx, (out / "blind-text.jsonl").open("x", encoding="utf-8") as blind:
        for i,(_,row) in enumerate(chosen,1):
            text = row["text"]
            sha = hashlib.sha256(text.encode("utf-8")).hexdigest()
            idx.write(json.dumps({"case":i,"id":row["id"],"split":"train","family":row["family"],"textSHA256":sha},ensure_ascii=False)+"\n")
            blind.write(json.dumps({"case":i,"text":text},ensure_ascii=False)+"\n")
    receipt = {"status":"STAGED_BLIND_ASSISTANT_REVIEW_NOT_GOLD","cases":1000,
               "priorReviewedIDsExcluded":len(excluded),"sourceQuotaUsedForSelection":QUOTAS,
               "onlyOriginalTrain":True,"maxCompleteSourceTextChars":limit,
               "originWeakLabelsShown":False,"humanReviewedGold":0,
               "note":"Not annotated, not a training set; no model labels have been inferred."}
    (out/"manifest.json").write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    return receipt

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--prior-packet",type=Path,action="append",required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    p.add_argument("--max-length",type=int,default=600)
    a=p.parse_args()
    try:
        print(json.dumps(stage(a.split_dir,a.prior_packet,a.out_dir,a.max_length),ensure_ascii=False))
        return 0
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError) as ex:
        print(json.dumps({"status":"blocked","reason":str(ex)[:300]}))
        return 2
if __name__=="__main__": raise SystemExit(main())
