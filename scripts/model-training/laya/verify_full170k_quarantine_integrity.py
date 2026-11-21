#!/usr/bin/env python3
"""Conservation-of-corpus proof for staged Laya quarantine remediation.

Verify that every one of the original 170,890 examples survives either in
the same train/validation/test partition or a quarantined record, with
unchanged complete source text, source, label, and family. Does not inspect
data sources other than the already staged original. No human gold claim.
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
SPLITS=("train","val","test")


def rows(path):
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                value=json.loads(line)
                if not isinstance(value,dict):
                    raise ValueError("expected JSON object")
                yield value


def fingerprint(row:dict)->str:
    # Byte-for-byte semantic fields; excludes JSON key order/newlines.
    return hashlib.sha256(json.dumps({
        "id":row["id"],"split":row["split"],"text":row["text"],
        "source":row["source"],"family":row["family"],
        "labels":row["labels"],
        "sourceLicenseClaim":row.get("sourceLicenseClaim"),
    },sort_keys=True,ensure_ascii=False).encode("utf-8")).hexdigest()


def verify(original:Path,clean:Path,*,expected_total:int=170890)->dict:
    if (original/"INCOMPLETE").exists() or (clean/"INCOMPLETE").exists():
        raise ValueError("cannot audit incomplete source")
    manifest=json.loads((original/"manifest.json").read_text(encoding="utf-8"))
    fixed=json.loads((clean/"manifest.json").read_text(encoding="utf-8"))
    if (manifest.get("totalRows"),fixed.get("originalRows"))!=(expected_total,expected_total):
        raise ValueError("original population must be exactly 170890")
    original_ids={}
    original_counts=collections.Counter()
    for part in SPLITS:
        for r in rows(original/(part+".jsonl")):
            uid=r["id"]
            if uid in original_ids or r["split"]!=part:
                raise ValueError("duplicate original case ID or split")
            original_ids[uid]=(part,fingerprint(r))
            original_counts[part]+=1
    if len(original_ids)!=expected_total or dict(original_counts)!=manifest["counts"]:
        raise ValueError("source split record count mismatch")
    current=set()
    current_counts=collections.Counter()
    quarantine_counts=collections.Counter()
    for part in SPLITS:
        for r in rows(clean/(part+".jsonl")):
            uid=r["id"]
            if uid in current or original_ids.get(uid)!=(part,fingerprint(r)):
                raise ValueError("mismatched changed or duplicated cleaned case")
            current.add(uid)
            current_counts[part]+=1
    for entry in rows(clean/"quarantine.jsonl"):
        r=entry.get("record")
        if not isinstance(r,dict) or entry.get("neverPromoteWithoutReview") is not True:
            raise ValueError("unsafe or invalid quarantine object")
        uid=r["id"]
        part=r["split"]
        if uid in current or original_ids.get(uid)!=(part,fingerprint(r)):
            raise ValueError("mismatched quarantined ID, split, text or label")
        current.add(uid)
        quarantine_counts[part]+=1
        if not entry.get("reasons"):
            raise ValueError("missing quarantine reason")
    if set(original_ids)!=current:
        raise ValueError("lost original public records")
    for part in SPLITS:
        if current_counts[part]!=fixed["counts"][part] or quarantine_counts[part]!=fixed["quarantinedByPart"][part]:
            raise ValueError("clean/quarantine split count mismatch")
        if current_counts[part]+quarantine_counts[part]!=original_counts[part]:
            raise ValueError("original split membership not preserved")
    return {
        "status":"VERIFIED_ALL_170890_UNCHANGED_ORIGINAL_CASES_PRESERVED",
        "originalTotal":len(original_ids),
        "retainedTrainValTest":sum(current_counts.values()),
        "quarantined":sum(quarantine_counts.values()),
        "retainedBySplit":dict(current_counts),
        "quarantinedBySplit":dict(quarantine_counts),
        "everyOriginalIDAccountedExactlyOnce":True,
        "allTextsAndSourceLabelsUnmodified":True,
        "originalSplitMembershipPreserved":True,
        "reviewGoldCount":0,
        "productionReady":False,
    }


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--original",type=Path,required=True)
    p.add_argument("--cleaned",type=Path,required=True)
    p.add_argument("--out-file",type=Path,required=True)
    args=p.parse_args()
    try:
        root=(REPO/".training-data"/"laya").resolve()
        output=args.out_file.resolve()
        if output.exists() or not output.parent.is_dir() or not output.is_relative_to(root):
            raise ValueError("new ignored audit output file required")
        report=verify(args.original,args.cleaned)
        output.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        print(json.dumps(report,ensure_ascii=False),flush=True)
        return 0
    except (ValueError,KeyError,TypeError,OSError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"blocked","reason":str(e)[:300]}),file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
