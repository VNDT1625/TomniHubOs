#!/usr/bin/env python3
"""Fail-closed security dataset benchmark gate + actionable quarantine inventory.

Audits current full-corpus split against a completed lexical cross-split
near-copy report. Automatically BLOCKS any claim of independent validation
or sealed test when leakage or unresolved long/saturated records exist.
Does not rewrite or delete original training artifacts; no source text
is emitted. Does not certify semantic independence even if it passes.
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
PARTS={"train","val","test"}
REASONS={"cross_split_verified_nearcopy","large_signature_bucket_not_exhaustive","long_text_partially_checked"}
EXPECTED="CROSS_SPLIT_LEAKAGE_DETECTED_BLOCK_NEW_BENCHMARK"


def sha256_file(path:Path)->str:
    h=hashlib.sha256()
    with path.open("rb") as f:
        while chunk:=f.read(1024*1024):
            h.update(chunk)
    return h.hexdigest()


def rows(path:Path):
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            if line.strip():
                record=json.loads(line)
                if not isinstance(record,dict):
                    raise ValueError("non-object row in leakage audit")
                yield record


def gate(split_dir:Path,near_dir:Path,*,expected_total:int=170890)->tuple[dict,list[dict]]:
    split=json.loads((split_dir/"manifest.json").read_text(encoding="utf-8"))
    audit=json.loads((near_dir/"audit.json").read_text(encoding="utf-8"))
    if (split_dir/"INCOMPLETE").exists() or (near_dir/"INCOMPLETE").exists():
        raise ValueError("incomplete prerequisite")
    if split.get("status") not in ("FULL_170K_ORIGINAL_PUBLIC_TRAIN_PARTITIONED_701515_WEAK_LABELS",
                                 "QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD"):
        raise ValueError("unsupported original public candidate split")
    population=split.get("totalRows")
    if expected_total==170890 and split.get("status")=="QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD":
        expected_total=population
    if (population,audit.get("scannedRows"))!=(expected_total,expected_total) or audit.get("allOriginalRowsScanned") is not True:
        raise ValueError("leakage audit did not cover all original 170890 records")
    allowed_methods={
        "MinHash LSH 4 bands x 3 hashes, verify word 4-gram Jaccard",
        "MinHash LSH 8 bands x 3 hashes, verify word 4-gram Jaccard",
    }
    if audit.get("candidateMethod") not in allowed_methods:
        raise ValueError("near-copy audit method mismatched")
    threshold=audit.get("candidateThresholdMinhashJaccard",.82)
    if type(threshold) not in (int,float) or not .7<=threshold<=.85:
        raise ValueError("unsupported near-copy verification threshold")
    split_counts=collections.Counter()
    id_meta={}
    for part in PARTS:
        path=split_dir/(part+".jsonl")
        for row in rows(path):
            uid=row.get("id")
            if uid in id_meta or row.get("split")!=part:
                raise ValueError("original source IDs or partitions invalid")
            id_meta[uid]=(part,row["source"])
            split_counts[part]+=1
    if dict(split_counts)!=split.get("counts") or len(id_meta)!=expected_total:
        raise ValueError("split counts changed since original leakage audit")
    issues=collections.defaultdict(set)
    pair_count=0
    for item in rows(near_dir/"cross_split_near_copies.jsonl"):
        a,b=item.get("idOne"),item.get("idTwo")
        if a not in id_meta or b not in id_meta or a==b:
            raise ValueError("reported leakage pair has unknown IDs")
        if id_meta[a][0]==id_meta[b][0]:
            raise ValueError("reported cross-split pair is in same split")
        if item.get("splitOne")!=id_meta[a][0] or item.get("splitTwo")!=id_meta[b][0]:
            raise ValueError("near-copy report doesn't match original split")
        if float(item.get("jaccard4gram",0))<threshold:
            raise ValueError("pair below declared verification threshold")
        issues[a].add("cross_split_verified_nearcopy")
        issues[b].add("cross_split_verified_nearcopy")
        pair_count+=1
    unresolved={}
    for fname,reason in (
        ("saturated_unresolved_ids.jsonl","large_signature_bucket_not_exhaustive"),
        ("clipped_unresolved_ids.jsonl","long_text_partially_checked"),
    ):
        count=0
        for item in rows(near_dir/fname):
            uid=item.get("id")
            if uid not in id_meta or item.get("split")!=id_meta[uid][0]:
                raise ValueError("unresolved audit case doesn't match source ID")
            issues[uid].add(reason)
            count+=1
        unresolved[reason]=count
    if pair_count!=audit.get("confirmedNearCopyPairs"):
        raise ValueError("confirmed near-copy count mismatch")
    if unresolved["large_signature_bucket_not_exhaustive"]!=audit.get("insufficientlyScannedRowsInSaturatedBuckets") or unresolved["long_text_partially_checked"]!=audit.get("tokenTruncatedLongRows"):
        raise ValueError("unresolved counts mismatch")
    quarantine=[]
    by_reason=collections.Counter()
    by_split=collections.Counter()
    for uid,reasons in sorted(issues.items()):
        quarantine.append({
            "id":uid,
            "split":id_meta[uid][0],
            "source":id_meta[uid][1],
            "reasons":sorted(reasons),
            "releaseEligibility":"blocked_pending_new_disjoint_split_or_independent_review",
            "isHumanGold":False,
        })
        by_split[id_meta[uid][0]]+=1
        by_reason.update(reasons)
    if sum("cross_split_verified_nearcopy" in entry["reasons"] for entry in quarantine)!=audit.get("flaggedDistinctRows"):
        raise ValueError("flagged ID count disagrees with audit")
    blocked=bool(issues) or bool(audit.get("signatureStats",{}).get("candidateBudgetHit"))
    state="BLOCKED_SPLIT_CONTAMINATED_OR_AUDIT_INCOMPLETE" if blocked else "NO_DETECTED_LEXICAL_LEAKAGE_NOT_SEMANTIC_GOLD"
    return {
        "status":state,
        "originalRecords":len(id_meta),
        "splitManifestSHA256":sha256_file(split_dir/"manifest.json"),
        "splitFileSHA256":{part:sha256_file(split_dir/(part+".jsonl")) for part in sorted(PARTS)},
        "originalPopulationSize":split.get("originalRows",len(id_meta)),
        "quarantinedBeforeAudit":split.get("quarantined",0),
        "testIsIndependentHumanSealedGold":False,
        "potentialQuarantineDistinctRecords":len(quarantine),
        "affectedSplitCounts":dict(by_split),
        "reasonCounts":dict(by_reason),
        "confirmedCrossSplitPairs":pair_count,
        "statusIsNotAClaimOfHumanGold":True,
        "sourceSplitPassedThisLexicalScreen":not blocked,
        "lexicalAuditMethod":audit["candidateMethod"],
        "lexicalAuditThreshold":threshold,
        "safeForIndependentGoldBenchmark":False,
        "safeForProductionRelease":False,
        "allowNewSourceWeakLabelBenchmarkClaims":False,
        "existingBenchmarkMayBeOptimistic":blocked,
        "original170890SplitNeverModified":True,
        "quarantineIsAdvisoryNoDeletion":True,
        "humanGoldCount":0,
        "warning":("Verified cross-split near copies or unresolved cases remain; regenerate/quarantine the split before any new benchmark." if blocked else "No cross-split copy detected by this bounded lexical screen after quarantine. This is NOT an independent, sealed, human-reviewed or semantic gold benchmark."),
    },quarantine


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--split-dir",type=Path,required=True)
    parser.add_argument("--nearcopy-dir",type=Path,required=True)
    parser.add_argument("--out-dir",type=Path,required=True)
    args=parser.parse_args()
    try:
        dest=args.out_dir.resolve()
        if dest.exists() or not dest.parent.is_dir() or not dest.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("quality gate output must be a new ignored location")
        report,inventory=gate(args.split_dir,args.nearcopy_dir)
        dest.mkdir(exist_ok=False)
        (dest/"INCOMPLETE").write_text("Not valid quality audit\n",encoding="utf-8")
        with (dest/"candidate_quarantine.jsonl").open("x",encoding="utf-8") as file:
            for item in inventory:
                file.write(json.dumps(item,ensure_ascii=False)+"\n")
        (dest/"quality_gate.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
        (dest/"INCOMPLETE").unlink()
        print(json.dumps(report,ensure_ascii=False),flush=True)
        return 0
    except (OSError,TypeError,KeyError,ValueError,json.JSONDecodeError) as error:
        print(json.dumps({"status":"failed_closed","reason":str(error)[:250]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())