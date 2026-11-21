#!/usr/bin/env python3
"""Build a deterministic, train-only, genuinely readable case-by-case Laya review packet.

Never supplies original weak labels or source in text shown to the reviewer.
Source-stratified random candidate selection only for coverage; every case
is examined in full by the assistant; no model predicts the review labels.
"""
from __future__ import annotations
import argparse,collections,hashlib,json,sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]/".training-data"/"laya"
SEED="laya-manual-review-casebatch-20261027-v1"
SOURCE_QUOTAS={
  "mirzaakhi":8, "deepset":6, "wambosec":8, "neuralchemy":8,
  "nvidia":10, "gretel":10, "actionrisk":8, "notinject":4,
}

def packet(rows:list[dict],quotas:dict[str,int]=SOURCE_QUOTAS,limit:int=950)->list[dict]:
    groups=collections.defaultdict(list)
    for row in rows:
        text=row.get("text")
        if row.get("split")!="train" or not isinstance(text,str):
            raise ValueError("only actual training-source text may be reviewed in this trial")
        if 30<=len(text)<=limit and row.get("source") in quotas:
            # Deterministic tie-breaker, not chosen by expected source answer.
            k=hashlib.sha256((SEED+":"+row["id"]).encode("utf-8")).hexdigest()
            groups[row["source"]].append((k,row))
    chosen=[]
    for source,n in quotas.items():
        selected=sorted(groups[source],key=lambda a:a[0])[:n]
        if len(selected)!=n:
            raise ValueError("not enough full-text cases from source "+source)
        for k,row in selected:
            chosen.append((k,row))
    # Interleave authors/templates; annotator packet doesn't include source IDs.
    chosen.sort(key=lambda a:a[0])
    result=[]
    for idx,(_,row) in enumerate(chosen,1):
        result.append({"case":idx,"id":row["id"],"split":"train",
                       "text":row["text"],"textSHA256":hashlib.sha256(row["text"].encode("utf-8")).hexdigest(),
                       "family":row["family"]})
    return result


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        if args.out_dir.exists() or not args.out_dir.parent.is_dir() or not args.out_dir.resolve().is_relative_to(ROOT.resolve()):
            raise ValueError("output must be a new immutable ignored folder")
        rows=[]
        with (args.split_dir/"train.jsonl").open(encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    row=json.loads(line)
                    rows.append(row)
        selected=packet(rows)
        args.out_dir.mkdir(exist_ok=False)
        with (args.out_dir/"case-index.jsonl").open("x",encoding="utf-8") as f, (
             args.out_dir/"blind-text.jsonl").open("x",encoding="utf-8") as blind:
            for row in selected:
                f.write(json.dumps({k:row[k] for k in ("case","id","split","textSHA256","family")})+"\n")
                blind.write(json.dumps({"case":row["case"],"text":row["text"]},ensure_ascii=False)+"\n")
        (args.out_dir/"manifest.json").write_text(json.dumps({
            "status":"BLIND_MANUAL_REVIEW_INCOMPLETE",
            "cases":len(selected),
            "allFrom":"original_train_only",
            "sourceQuotasForCoverage":SOURCE_QUOTAS,
            "sourceLabelsInBlind":False,
            "humanGold":0,
            "ownerSignoff":False,
        },indent=2)+"\n",encoding="utf-8")
        print(json.dumps({"cases":len(selected),"idIndex":str(args.out_dir/"case-index.jsonl"),
                          "blindText":str(args.out_dir/"blind-text.jsonl")}))
    except (ValueError,TypeError,OSError,KeyError) as e:
        print(json.dumps({"status":"blocked","error":str(e)[:300]}),file=sys.stderr);return 2
    return 0

if __name__=="__main__":
    raise SystemExit(main())