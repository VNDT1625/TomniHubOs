#!/usr/bin/env python3
"""Select the NEXT 62 original TRAIN cases, skipping earlier case packets."""
from __future__ import annotations
import argparse,collections,json,sys
from pathlib import Path
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]/".training-data"/"laya"
sys.path.insert(0,str(HERE))
from prepare_personal_case_review import packet,SOURCE_QUOTAS

def next_packet(split:Path,prior:list[Path],output:Path)->dict:
    if output.exists() or not output.parent.is_dir() or not output.resolve().is_relative_to(ROOT.resolve()):
        raise ValueError("new immutable review packet required")
    used=set()
    for directory in prior:
        file=directory/"case-index.jsonl"
        if not file.is_file():raise ValueError("prior review index not found")
        for line in file.open(encoding="utf-8"):
            if line.strip():
                uid=json.loads(line)["id"]
                if uid in used:raise ValueError("two prior review packets duplicate same ID")
                used.add(uid)
    available=[]
    with (split/"train.jsonl").open(encoding="utf-8") as f:
        for line in f:
            if line.strip():
                row=json.loads(line)
                if row["id"] not in used:available.append(row)
    chosen=packet(available)
    if {x["id"] for x in chosen}&used:
        raise ValueError("new assistant label packet overlaps earlier reviewed IDs")
    output.mkdir(exist_ok=False)
    with (output/"case-index.jsonl").open("x",encoding="utf-8") as index,(
        output/"blind-text.jsonl").open("x",encoding="utf-8") as blind:
        for row in chosen:
            index.write(json.dumps({k:row[k] for k in ("case","id","split","textSHA256","family")})+"\n")
            blind.write(json.dumps({"case":row["case"],"text":row["text"]},ensure_ascii=False)+"\n")
    report={"status":"BLIND_MANUAL_REVIEW_PACKET_AWAITING_CASE_BY_CASE_ASSISTANT",
            "cases":len(chosen),"priorIDsExcluded":len(used),
            "noOverlapWithPriorPacket":True,"allFrom":"original_train_only",
            "sourceQuotasForCoverage":SOURCE_QUOTAS,"sourceLabelsInBlind":False,
            "humanGold":0}
    (output/"manifest.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    return report

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--prior-packet",type=Path,action="append",required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    a=p.parse_args()
    try:
        print(json.dumps(next_packet(a.split_dir,a.prior_packet,a.out_dir)))
    except (ValueError,KeyError,OSError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"blocked","reason":str(e)[:230]}),file=sys.stderr)
        return 2
    return 0
if __name__=="__main__":
    raise SystemExit(main())
