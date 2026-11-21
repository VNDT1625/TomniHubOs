#!/usr/bin/env python3
"""Source-held-out REVIEW split and near-duplicate quarantine for public Laya data.

All input examples are public-original TRAIN only, but future DEV candidates
are held out by entire public source rather than randomly splitting templates.
Checksummed inventory of source IDs, never labels or text. No sealed gold.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DEV_SOURCES = frozenset(("deepset", "notinject", "gretel"))
SOURCE_IDS = frozenset(("mirzaakhi", "deepset", "notinject", "wambosec", "neuralchemy",
                        "nvidia", "gretel", "actionrisk"))
VERSION = "security-reviewed-source-split-v1"

def corpus_rows(main:Path, extra:Path):
    queues = ((main / "blind_review_queue.jsonl", main / "review_provenance_key.jsonl"),
              (extra / "blind-review-queue.jsonl", extra / "provenance-key.jsonl"))
    for blind_path, provenance_path in queues:
        with blind_path.open(encoding="utf-8") as bf, provenance_path.open(encoding="utf-8") as pf:
            from itertools import zip_longest
            for b,p in zip_longest(bf,pf):
                if b is None or p is None:
                    raise ValueError("review queue/provenance length mismatch")
                if not b.strip() or not p.strip():
                    raise ValueError("review queue contains blank line")
                row=json.loads(b); key=json.loads(p)
                if row.get("id")!=key.get("id") or row.get("id") is None:
                    raise ValueError("review queue/provenance ID mismatch")
                if (row.get("role") is not None or row.get("destination") is not None or
                    row.get("trainingEligible") is not False or row.get("sealedGold") is not False or
                    any(field in row for field in ("labels","proposedRiskType","reportedPiiTypes"))):
                    raise ValueError("blind source contained labels or inferred role/context")
                if key.get("sourceSplit")!="train":
                    raise ValueError("original external test was mixed into review")
                source=key.get("source")
                if source in ("nvidia-nemotron-pii-full-train",):
                    source="nvidia"
                elif source in ("gretel-finance-full-train",):
                    source="gretel"
                if source not in SOURCE_IDS:
                    raise ValueError("unknown public source name")
                yield {"id":row["id"],"text":row["text"],"source":source,
                       "language":row.get("language", "unknown"),
                       "sourceOriginalId":key["originalId"]}

def normalized_tokens(text: str) -> list[str]:
    text = unicodedata.normalize("NFKC", text).casefold()
    text = re.sub(r"\d+(?:[.,:/-]\d+)*", "0", text)
    return re.findall(r"\w+", text)

def shingles(tokens:list[str])->set[str]:
    if len(tokens)<4:
        return {" ".join(tokens)} if tokens else set()
    return {" ".join(tokens[i:i+4]) for i in range(len(tokens)-3)}

def simhash(shingle_set: set[str])->int:
    weights=[0]*64
    for shingle in shingle_set:
        number=int.from_bytes(hashlib.blake2b(shingle.encode(),digest_size=8).digest(),"big")
        for bit in range(64):
            weights[bit]+=1 if ((number>>bit)&1) else -1
    return sum((1<<bit) for bit,weight in enumerate(weights) if weight>0)

def hamming(a:int,b:int)->int:
    return (a^b).bit_count()

def likely_near_duplicate(one:set[str], two:set[str],ha:int,hb:int)->bool:
    if hamming(ha,hb)>7:
        return False
    if not one or not two:
        return False
    shared=len(one&two)
    return (shared/len(one|two))>=0.86

class Union:
    def __init__(self):
        self.parent=[]
        self.size=[]
    def add(self)->int:
        i=len(self.parent);self.parent.append(i);self.size.append(1);return i
    def root(self,i:int)->int:
        p=self.parent
        while p[i]!=i:
            p[i]=p[p[i]]
            i=p[i]
        return i
    def join(self,a:int,b:int)->bool:
        x=self.root(a);y=self.root(b)
        if x==y:return False
        if self.size[x]<self.size[y]: x,y=y,x
        self.parent[y]=x
        self.size[x]+=self.size[y]
        return True

def analyze(rows:list[dict],max_bucket:int=250)->tuple[list[dict],dict]:
    if max_bucket<2:
        raise ValueError("invalid bucket guard")
    uf=Union()
    buckets:dict[tuple[int,int],list[int]]={}
    seen_raw:dict[str,int]={}
    seen_template:dict[str,int]={}
    hashes=[]
    grams=[]
    collisions=collections.Counter()
    for row in rows:
        if row.get("source") not in SOURCE_IDS:
            raise ValueError("unknown source")
        text=row.get("text")
        if not isinstance(text,str) or not text:
            raise ValueError("missing source text")
        idx=uf.add()
        words=normalized_tokens(text)
        fingerprint=hashlib.sha256(" ".join(words).encode()).hexdigest()
        raw=hashlib.sha256(unicodedata.normalize("NFKC",text).casefold().strip().encode()).hexdigest()
        phrase=shingles(words)
        shape=simhash(phrase)
        found=seen_raw.get(raw)
        if found is not None:
            if uf.join(idx,found):collisions["exactNormalizedLinks"]+=1
        else: seen_raw[raw]=idx
        found=seen_template.get(fingerprint)
        if found is not None:
            if uf.join(idx,found): collisions["numberPatternLinks"]+=1
        else: seen_template[fingerprint]=idx
        candidates=set()
        for band in range(4):
            tag=(band,(shape>>(band*16))&65535)
            members=buckets.setdefault(tag,[])
            if len(members)<max_bucket:
                candidates.update(members)
                members.append(idx)
            else:
                collisions["saturatedBuckets"]+=1
        for other in candidates:
            if likely_near_duplicate(phrase,grams[other],shape,hashes[other]):
                if uf.join(idx,other):collisions["nearDuplicateLinks"]+=1
        hashes.append(shape)
        grams.append(phrase)
    # Never write source text/shingles or original IDs to audit.
    grouped=collections.defaultdict(list)
    for i,row in enumerate(rows):
        grouped[uf.root(i)].append(i)
    output=[]
    by_status=collections.Counter()
    group_types=collections.Counter()
    cross_source=0
    for group,indices in grouped.items():
        sources={rows[i]["source"] for i in indices}
        proposed_roles={"dev_review_only" if x in DEV_SOURCES else "train_review_only" for x in sources}
        if len(proposed_roles)>1:
            status="cross_source_overlap_quarantine"
            cross_source+=1
        else:
            status=next(iter(proposed_roles))
        # Deterministic group identifier, cannot be used as gold or proof
        stable="family_"+hashlib.sha256(("|".join(sorted(rows[i]["id"] for i in indices))).encode()).hexdigest()[:20]
        if len(indices)>1:group_types["suspected_multi_case_families"]+=1
        group_types["maxFamilySize"]=max(group_types["maxFamilySize"],len(indices))
        for i in indices:
            output.append({"id":rows[i]["id"],"source":rows[i]["source"],
                           "suspectedFamily":stable,"reviewSplitPlan":status,
                           "hasNearDuplicateCluster":len(indices)>1})
            by_status[status]+=1
    output.sort(key=lambda row:row["id"])
    return output, {
        "status":"UNREVIEWED_SOURCE_GROUPED_PROVISIONAL_SPLIT",
        "rows":len(rows),
        "uniqueSuspectedFamilies":len(grouped),
        "possibleCrossSourceFamilyQuarantineGroups":cross_source,
        "byReviewSplitPlan":dict(by_status),
        "heuristicFamilyStats":dict(group_types),
        "duplicateLinkCounts":dict(collisions),
        "sourceHeldOutForProspectiveDev":sorted(DEV_SOURCES),
        "allOriginalInputSplits":"train",
        "devIsOnlyPlannedNotLabelVerified":True,
        "singleSourceActionClassCannotBeIndependentlyValidated":True,
        "heuristicCannotGuaranteeNoParaphraseOrSemanticOverlap":True,
        "trainReady":0,"sealedGold":0,
    }

def main(argv=None)->int:
    parser=argparse.ArgumentParser()
    parser.add_argument("--main-stage",type=Path,required=True)
    parser.add_argument("--credential-stage",type=Path,required=True)
    parser.add_argument("--output-dir",type=Path,required=True)
    args=parser.parse_args(argv)
    try:
        out=args.output_dir.resolve()
        if out.exists() or not out.parent.is_dir() or not out.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("new immutable output under .training-data/laya required")
        rows=list(corpus_rows(args.main_stage,args.credential_stage))
        if len({row["id"] for row in rows}) != len(rows):
            raise ValueError("review ID collision")
        assigned,report=analyze(rows)
        out.mkdir(exist_ok=False)
        (out/"INCOMPLETE").write_text("Not complete\n",encoding="utf-8")
        with (out/"provisional_review_split.jsonl").open("x",encoding="utf-8") as f:
            for row in assigned:
                f.write(json.dumps(row,ensure_ascii=False)+"\n")
        (out/"audit.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        (out/"INCOMPLETE").unlink()
        print(json.dumps(report,ensure_ascii=False))
        return 0
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:250]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())