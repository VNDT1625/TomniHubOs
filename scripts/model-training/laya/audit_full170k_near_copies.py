#!/usr/bin/env python3
"""Conservative cross-split near-copy audit for the 170,890-source corpus.

Use deterministic 12-component MinHash (4x3 LSH), then VERIFY candidate
pairs with actual token-shingle Jaccard. Match evidence is high precision,
but missing a match is NOT proof of semantic independence. Saturated LSH
buckets and shortened very-long inputs are accounted for as UNRESOLVED.
No training on validation/test, no text written to audit outputs.
"""
from __future__ import annotations
import argparse
import collections
import hashlib
import json
import re
import sys
import unicodedata
import zlib
from pathlib import Path

import numpy as np

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
SPLITS=("train","val","test")
SEED="Laya170k-MinHash-copy-audit-v1"
N_SIG=12
BANDS=4
ROWS_PER_BAND=3
PRIME=4294967291
TOKEN_LIMIT=384


def token_shingles(text:str)->tuple[set[int],bool]:
    """Word 4-grams; for short texts fallback to character 5-grams."""
    words=re.findall(r"\w+",unicodedata.normalize("NFKC",text).casefold())
    clipped=len(words)>TOKEN_LIMIT
    if clipped:
        words=words[:320]+words[-64:]
    if len(words)>=4:
        grams=(" ".join(words[i:i+4]) for i in range(len(words)-3))
    else:
        joined=" ".join(words)
        grams=(joined[i:i+5] for i in range(max(1,len(joined)-4)))
    return ({zlib.crc32(g.encode("utf-8")) for g in grams},clipped)


def coefficients()->tuple[np.ndarray,np.ndarray]:
    a=[];b=[]
    for i in range(N_SIG):
        h=hashlib.sha256((SEED+":"+str(i)).encode()).digest()
        a.append(1+int.from_bytes(h[:4],"big")%(PRIME-1))
        b.append(int.from_bytes(h[4:8],"big")%PRIME)
    return np.array(a,dtype=np.uint64),np.array(b,dtype=np.uint64)


def signature(shingles:set[int],coef:tuple[np.ndarray,np.ndarray])->np.ndarray:
    if not shingles: return np.full(N_SIG,np.uint32(PRIME-1),dtype=np.uint32)
    words=np.fromiter(shingles,dtype=np.uint64,count=len(shingles))
    a,b=coef
    vals=(a[:,None]*words[None,:]+b[:,None])%np.uint64(PRIME)
    return np.min(vals,axis=1).astype(np.uint32)


def candidates(sigs:np.ndarray,splits:list[str],max_bucket:int=30,max_pairs:int=450000):
    """Find bounded cross-split pairs; explicitly surface skipped buckets."""
    pairs=set()
    saturated=set()
    stats=collections.Counter()
    n=len(sigs)
    for band in range(BANDS):
        begin=band*ROWS_PER_BAND
        chunk=sigs[:,begin:begin+ROWS_PER_BAND]
        ordered=np.lexsort((chunk[:,2],chunk[:,1],chunk[:,0]))
        sorted_chunk=chunk[ordered]
        change=np.flatnonzero(np.any(sorted_chunk[1:]!=sorted_chunk[:-1],axis=1))+1
        ends=np.concatenate(([0],change,[n]))
        for start,end in zip(ends[:-1],ends[1:]):
            length=int(end-start)
            if length<2:continue
            indices=[int(v) for v in ordered[start:end]]
            parties={splits[i] for i in indices}
            if len(parties)<2:continue
            stats["crossSplitCandidateBuckets"]+=1
            if length>max_bucket:
                stats["oversizedCrossSplitBuckets"]+=1
                saturated.update(indices)
                continue
            for j,one in enumerate(indices):
                for two in indices[j+1:]:
                    if splits[one]==splits[two]:continue
                    if len(pairs)>=max_pairs:
                        stats["candidateBudgetHit"]+=1
                        saturated.update(indices)
                        break
                    pairs.add((min(one,two),max(one,two)))
    stats["candidatePairCount"]=len(pairs)
    stats["unresolvedRowsInSaturatedBuckets"]=len(saturated)
    return pairs,saturated,stats


def inspect_text_pairs(partition_files:dict[str,Path],locators:list[tuple[str,str,str]],
                       candidate_pairs:set[tuple[int,int]],threshold:float=.82):
    """Reload only suspected rows; verify exact Jaccard, export no text."""
    needed={i for pair in candidate_pairs for i in pair}
    hashed={}
    incomplete=set()
    indexed_by_split=collections.defaultdict(dict)
    for idx,(uid,split,source) in enumerate(locators):
        if idx in needed:indexed_by_split[split][uid]=idx
    for part,path in partition_files.items():
        index=indexed_by_split[part]
        with path.open(encoding="utf-8") as f:
            for line in f:
                if not line.strip():continue
                item=json.loads(line)
                idx=index.get(item["id"])
                if idx is None:continue
                sh,clipped=token_shingles(item["text"])
                hashed[idx]=sh
                if clipped:incomplete.add(idx)
    if len(hashed)!=len(needed):
        raise ValueError("cross-split candidates were not retrievable")
    findings=[]
    counts=collections.Counter()
    for one,two in sorted(candidate_pairs):
        # Do not claim robust match when only partial text was audited.
        if one in incomplete or two in incomplete:
            counts["uncertainClippedPair"]+=1
            continue
        left=hashed[one];right=hashed[two]
        score=len(left&right)/max(1,len(left|right))
        if score>=threshold:
            findings.append({
                "idOne":locators[one][0],
                "idTwo":locators[two][0],
                "splitOne":locators[one][1],
                "splitTwo":locators[two][1],
                "sourceOne":locators[one][2],
                "sourceTwo":locators[two][2],
                "jaccard4gram":round(score,6),
            })
            counts["highSimilarityVerifiedPairs"]+=1
    counts["uncertainClippedDistinctRows"]=len(incomplete)
    return findings,dict(counts)


def scan(split_dir:Path,out_dir:Path,*,max_rows:int|None=None,threshold:float=.82):
    if out_dir.exists() or not out_dir.parent.is_dir() or not out_dir.resolve().is_relative_to((REPO/".training-data"/"laya").resolve()):
        raise ValueError("audit output must be a NEW ignored directory")
    manifest=json.loads((split_dir/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status") not in ("FULL_170K_ORIGINAL_PUBLIC_TRAIN_PARTITIONED_701515_WEAK_LABELS",
                                  "QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD"):
        raise ValueError("unsupported source corpus")
    if (split_dir/"INCOMPLETE").exists():
        raise ValueError("source split incomplete")
    if max_rows is not None and not 2<=max_rows<=manifest["totalRows"]:
        raise ValueError("bad pilot limit")
    n=max_rows or manifest["totalRows"]
    matrix=np.empty((n,N_SIG),dtype=np.uint32)
    locators=[];splits=[]
    clipped_count=0
    clipped_ids=[]
    coeff=coefficients()
    paths={part:split_dir/(part+".jsonl") for part in SPLITS}
    for part,path in paths.items():
        with path.open(encoding="utf-8") as f:
            for line in f:
                if not line.strip():continue
                row=json.loads(line)
                if row.get("split")!=part:
                    raise ValueError("partition identity changed")
                if len(locators)>=n:break
                sh,clipped=token_shingles(row["text"])
                clipped_count+=int(clipped)
                if clipped:clipped_ids.append(len(locators))
                matrix[len(locators)]=signature(sh,coeff)
                locators.append((row["id"],part,row["source"]))
                splits.append(part)
    if len(locators)!=n:
        raise ValueError("full original split was not scanned")
    pairs,saturated,counters=candidates(matrix,splits)
    findings,verification=inspect_text_pairs(paths,locators,pairs,threshold)
    flagged_ids={e["idOne"] for e in findings}|{e["idTwo"] for e in findings}
    # A flagged pair is a quarantine RECOMMENDATION, not a retroactive
    # reassignment of the immutable earlier benchmark split.
    flagged_by_split=collections.Counter(split for uid,split,_ in locators if uid in flagged_ids)
    status="CROSS_SPLIT_LEAKAGE_DETECTED_BLOCK_NEW_BENCHMARK" if findings else (
        "INCONCLUSIVE_SATURATED_LSH_BUCKETS" if saturated else "NO_HIGH_SIMILARITY_LSH_CANDIDATES_FOUND_NOT_SEMANTIC_GOLD")
    report={
        "status":status,"scannedRows":len(locators),
        "allOriginalRowsScanned":max_rows is None and len(locators)==manifest["totalRows"],
                "candidateThresholdMinhashJaccard":threshold,
        "candidatePairBudgetReached":bool(counters.get("candidateBudgetHit")),
                "candidateMethod":f"MinHash LSH {BANDS} bands x {ROWS_PER_BAND} hashes, verify word 4-gram Jaccard",
        "signatureComponents":N_SIG,
        "signatureSeed":SEED,
        "matchIsConservativeNotFullSemanticDedup":True,
        "noTrainingOrBenchmarkReselection":True,
        "tokenTruncatedLongRows":clipped_count,
        "tokenTruncatedBySplit":dict(collections.Counter(locators[i][1] for i in clipped_ids)),
        "signatureStats":dict(counters),
        "confirmedNearCopyPairs":len(findings),
        "flaggedDistinctRows":len(flagged_ids),
        "flaggedRowsBySplit":dict(flagged_by_split),
        "insufficientlyScannedRowsInSaturatedBuckets":len(saturated),
        "humanGold":0,
        "releaseApproved":False,
    }
    out_dir.mkdir(exist_ok=False)
    (out_dir/"INCOMPLETE").write_text("unverified audit in progress\n",encoding="utf-8")
    with (out_dir/"cross_split_near_copies.jsonl").open("x",encoding="utf-8") as f:
        for row in findings:
            f.write(json.dumps(row)+"\n")
    with (out_dir/"saturated_unresolved_ids.jsonl").open("x",encoding="utf-8") as f:
        for i in sorted(saturated):
            f.write(json.dumps({"id":locators[i][0],"split":locators[i][1],"source":locators[i][2]})+"\n")
    with (out_dir/"clipped_unresolved_ids.jsonl").open("x",encoding="utf-8") as f:
        for i in clipped_ids:
            f.write(json.dumps({"id":locators[i][0],"split":locators[i][1],"source":locators[i][2]})+"\n")
    (out_dir/"audit.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    (out_dir/"INCOMPLETE").unlink()
    return report


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    p.add_argument("--max-rows",type=int)
    args=p.parse_args()
    try:
        result=scan(args.split_dir,args.out_dir,max_rows=args.max_rows)
        print(json.dumps(result,ensure_ascii=False),flush=True)
        return 0
    except (ValueError,KeyError,TypeError,OSError,json.JSONDecodeError,MemoryError) as e:
        print(json.dumps({"status":"blocked","reason":str(e)[:240]}),file=sys.stderr)
        return 2
if __name__=="__main__":
    raise SystemExit(main())