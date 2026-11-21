#!/usr/bin/env python3
"""Generate a quarantine-isolated review candidate split from the leaked 170890.

No raw records deleted: all quarantined cases are preserved separately with
their original labels and provenance. Original train/val/test membership for
non-quarantined cases is NEVER changed, avoiding test-informed model selection.
A near-copy audit MUST be rerun on the remainder. This remains unreviewed
source data, NOT gold or ready for production.
"""
from __future__ import annotations
import argparse
import collections
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
PARTS=("train","val","test")
EXPECTED="BLOCKED_SPLIT_CONTAMINATED_OR_AUDIT_INCOMPLETE"


def quarantine_stage(original:Path,gate_dir:Path,out:Path,*,expected_total:int=170890):
    if out.exists() or not out.parent.is_dir() or not out.resolve().is_relative_to((REPO/".training-data"/"laya").resolve()):
        raise ValueError("new ignored immutable quarantine partition required")
    if any((folder/"INCOMPLETE").exists() for folder in (original,gate_dir)):
        raise ValueError("incomplete prerequisite stage")
    manifest=json.loads((original/"manifest.json").read_text(encoding="utf-8"))
    quality=json.loads((gate_dir/"quality_gate.json").read_text(encoding="utf-8"))
    if manifest.get("totalRows")!=expected_total or quality.get("originalRecords")!=expected_total or quality.get("status")!=EXPECTED:
        raise ValueError("unexpected original population or quality gate")
    excluded={}
    with (gate_dir/"candidate_quarantine.jsonl").open(encoding="utf-8") as f:
        for line in f:
            if not line.strip():continue
            row=json.loads(line)
            uid=row["id"]
            if uid in excluded or row.get("split") not in PARTS or not row.get("reasons"):
                raise ValueError("invalid duplicate quarantine ID")
            excluded[uid]=row
    if len(excluded)!=quality["potentialQuarantineDistinctRecords"]:
        raise ValueError("quality gate quarantine count differs")
    out.mkdir(exist_ok=False)
    (out/"INCOMPLETE").write_text("Quarantine split incomplete\n",encoding="utf-8")
    stats=collections.Counter()
    removed=set()
    with (out/"quarantine.jsonl").open("x",encoding="utf-8") as quarantined:
        for part in PARTS:
            with (original/(part+".jsonl")).open(encoding="utf-8") as inp,(
                 out/(part+".jsonl")).open("x",encoding="utf-8") as allowed:
                for line in inp:
                    if not line.strip():continue
                    row=json.loads(line)
                    if row.get("split")!=part:
                        raise ValueError("unexpected source split in original record")
                    uid=row.get("id")
                    stats["original_"+part]+=1
                    if uid in excluded:
                        if excluded[uid]["split"]!=part or uid in removed:
                            raise ValueError("inconsistent quarantined ID/split")
                        removed.add(uid)
                        quarantined.write(json.dumps({
                            "record":row,
                            "reasons":excluded[uid]["reasons"],
                            "neverPromoteWithoutReview":True
                        },ensure_ascii=False)+"\n")
                        stats["quarantined_"+part]+=1
                    else:
                        allowed.write(line)
                        stats[part]+=1
    if removed!=set(excluded) or sum(stats[k] for k in PARTS)+len(removed)!=expected_total:
        raise ValueError("source records lost during quarantine")
    rem=sum(stats[k] for k in PARTS)
    meta={
        "status":"QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD",
        "originalRows":expected_total,
        "totalRows":rem,
        "quarantined":len(removed),
        "counts":{part:stats[part] for part in PARTS},
        "quarantinedByPart":{part:stats["quarantined_"+part] for part in PARTS},
        "ratiosAfterQuarantine":{part:round(stats[part]/rem,6) for part in PARTS},
        "allOriginalIDsPreservedEitherInSplitOrQuarantine":True,
        "testGroupAssignmentsUnchanged":True,
        "weakSourceLabelsRemainUnreviewed":True,
        "labelsNotHumanAdjudicated":True,
        "humanGoldCount":0,
        "readyForTraining":False,
        "readyForSealedBenchmark":False,
        "requiresFreshNearCopyAudit":True,
        "remediation":"Potentially near-duplicate/large-bucket/long-document cases removed from existing train/val/test pending semantic review.",
    }
    (out/"manifest.json").write_text(json.dumps(meta,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    (out/"INCOMPLETE").unlink()
    return meta


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--quality-dir",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        report=quarantine_stage(args.split_dir,args.quality_dir,args.out_dir)
        print(json.dumps(report,ensure_ascii=False),flush=True)
        return 0
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError) as ex:
        print(json.dumps({"status":"blocked","reason":str(ex)[:240]}),file=sys.stderr)
        return 2
if __name__=="__main__":
    raise SystemExit(main())