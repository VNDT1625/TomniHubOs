#!/usr/bin/env python3
"""Extend a 170,890-source Laya quarantine without discarding earlier cases.

The previous accepted partition still has original train/val/test membership.
New independent MinHash findings are removed *only* into the quarantine
inventory. Prior quarantines are retained verbatim. No data deletion or
automatic promotion to safe/gold/model training. An additional stronger
cross-split audit is still needed before a new benchmark is considered.
"""
from __future__ import annotations

import argparse
import collections
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
SPLITS=("train","val","test")


def lines(path:Path):
    with path.open(encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def create(source:Path,quality:Path,out:Path)->dict:
    root=(REPO/".training-data"/"laya").resolve()
    if out.exists() or not out.parent.is_dir() or not out.resolve().is_relative_to(root):
        raise ValueError("new immutable output under ignored .training-data/laya required")
    if (source/"INCOMPLETE").exists() or (quality/"INCOMPLETE").exists():
        raise ValueError("incomplete prior stage")
    manifest=json.loads((source/"manifest.json").read_text(encoding="utf-8"))
    result=json.loads((quality/"quality_gate.json").read_text(encoding="utf-8"))
    if manifest.get("status")!="QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD" or result.get("status")!="BLOCKED_SPLIT_CONTAMINATED_OR_AUDIT_INCOMPLETE":
        raise ValueError("only verified quarantined split with failed audit supported")
    if manifest.get("originalRows")!=170890 or manifest.get("totalRows")!=result.get("originalRecords") or manifest.get("quarantined")+manifest.get("totalRows")!=170890:
        raise ValueError("source original population counts inconsistent")
    if "splitFileSHA256" not in result or "splitManifestSHA256" not in result:
        raise ValueError("quality gate lacks pinned source file hashes")
    # Compare pinned source files before moving any data.
    import hashlib
    def digest(path:Path):
        h=hashlib.sha256()
        with path.open("rb") as file:
            for block in iter(lambda:file.read(1<<20),b""):
                h.update(block)
        return h.hexdigest()
    if digest(source/"manifest.json")!=result["splitManifestSHA256"]:
        raise ValueError("source split manifest hash changed")
    if any(digest(source/(k+".jsonl"))!=result["splitFileSHA256"][k] for k in SPLITS):
        raise ValueError("source file changed since the independent audit")

    to_remove={}
    for item in lines(quality/"candidate_quarantine.jsonl"):
        uid=item.get("id")
        if not isinstance(uid,str) or uid in to_remove or item.get("split") not in SPLITS:
            raise ValueError("duplicate/bad added quarantine ID")
        if not isinstance(item.get("reasons"),list) or not item["reasons"]:
            raise ValueError("missing additional quarantine reasons")
        to_remove[uid]=item
    if len(to_remove)!=result.get("potentialQuarantineDistinctRecords"):
        raise ValueError("additional quarantine population mismatch")

    out.mkdir(exist_ok=False)
    (out/"INCOMPLETE").write_text("cumulative split in progress\n",encoding="utf-8")
    prior_quarantined=set()
    counters=collections.Counter()
    with (out/"quarantine.jsonl").open("x",encoding="utf-8") as q:
        for entry in lines(source/"quarantine.jsonl"):
            record=entry.get("record")
            uid=record.get("id") if isinstance(record,dict) else None
            if not uid or uid in prior_quarantined or uid in to_remove:
                raise ValueError("duplicate prior quarantine ID")
            prior_quarantined.add(uid)
            if record.get("split") not in SPLITS or not entry.get("neverPromoteWithoutReview"):
                raise ValueError("invalid prior quarantine record")
            q.write(json.dumps(entry,ensure_ascii=False)+"\n")
        if len(prior_quarantined)!=manifest["quarantined"]:
            raise ValueError("lost cases from previous quarantine")
        newly_quarantined=set()
        for part in SPLITS:
            with (out/(part+".jsonl")).open("x",encoding="utf-8") as accepted:
                for row in lines(source/(part+".jsonl")):
                    uid=row.get("id")
                    if row.get("split")!=part or uid in prior_quarantined:
                        raise ValueError("unexpected source case/split")
                    counters["source_"+part]+=1
                    if uid in to_remove:
                        if uid in newly_quarantined or to_remove[uid]["split"]!=part:
                            raise ValueError("mismatched duplicate new quarantine")
                        newly_quarantined.add(uid)
                        q.write(json.dumps({
                            "record":row,
                            "reasons":to_remove[uid]["reasons"],
                            "neverPromoteWithoutReview":True,
                        },ensure_ascii=False)+"\n")
                        counters["newQuarantine_"+part]+=1
                    else:
                        accepted.write(json.dumps(row,ensure_ascii=False)+"\n")
                        counters["accepted_"+part]+=1
        if newly_quarantined!=set(to_remove):
            raise ValueError("new quarantine IDs missing from source rows")
    remaining=sum(counters["accepted_"+k] for k in SPLITS)
    removed=manifest["quarantined"]+len(to_remove)
    if remaining+removed!=170890:
        raise ValueError("failed full original population conservation")
    new_manifest={
        "status":"QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD",
        "originalRows":170890,"totalRows":remaining,
        "quarantined":removed,
        "quarantinedBeforeThisPass":manifest["quarantined"],
        "additionalQuarantinedThisPass":len(to_remove),
        "counts":{k:counters["accepted_"+k] for k in SPLITS},
        "quarantinedByPart":{k:(manifest.get("quarantinedByPart",{}).get(k,0)
                                 +counters["newQuarantine_"+k]) for k in SPLITS},
        "ratiosAfterQuarantine":{k:round(counters["accepted_"+k]/remaining,6) for k in SPLITS},
        "allOriginalIDsPreservedEitherInSplitOrQuarantine":True,
        "originalSplitAssignmentsUnchanged":True,
        "sourceManifestVerifiedBySHA256":True,
        "sourceOfAdditionalQuarantine":"MinHash-24 independent 8x3 signatures and actual word4gram Jaccard >= .76",
        "labelsNotHumanAdjudicated":True,"humanGoldCount":0,
        "readyForTraining":False,"readyForSealedBenchmark":False,
        "requiresFreshNearCopyAudit":True,
        "note":"A provisional review partition. Failed weak labels and near-copy issues are retained in quarantine, never deleted."
    }
    (out/"manifest.json").write_text(json.dumps(new_manifest,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    (out/"INCOMPLETE").unlink()
    return new_manifest


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--source",type=Path,required=True)
    p.add_argument("--quality",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        data=create(args.source,args.quality,args.out_dir)
        print(json.dumps(data,ensure_ascii=False),flush=True)
        return 0
    except (ValueError,TypeError,OSError,KeyError,json.JSONDecodeError) as ex:
        print(json.dumps({"status":"blocked","reason":str(ex)[:260]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
