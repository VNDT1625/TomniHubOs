#!/usr/bin/env python3
"""Stage all eligible public original-train candidates into a group-disjoint 70/15/15 experiment.

EVERY surviving candidate belongs to exactly one partition (train/val/test).
All training partition texts may fit an UNSUPERVISED shared TF-IDF
representation. Only labels supported by source annotations supervise their
respective binary heads. PII spans provide NO egress/credential negative label.

No external test sets, no third-party tool execution, no human-gold claim.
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

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
from import_public_security import norm_text

SOURCE_MAP={
    "mirzaakhi":("public-security-mirzaakhi-20261026","train_candidate.jsonl","mirzaakhi-prompt-injection-v1"),
    "deepset":("public-security-deepset-train-scale-20261026","review_candidates.jsonl","deepset-prompt-injection-train"),
    "notinject":("public-security-notinject-train-scale-20261026","review_candidates.jsonl","notinject-benign-train"),
    "wambosec":("public-security-wambosec-train-scale-20261026","review_candidates.jsonl","wambosec-prompt-injections-train"),
    "neuralchemy":("public-security-neuralchemy-train-scale-20261026","review_candidates.jsonl","neuralchemy-prompt-injection-core-train"),
    "nvidia":("public-security-nvidia-full-train-20261026","review_candidates.jsonl","nvidia-nemotron-pii-full-train"),
    "gretel":("public-security-gretel-full-train-20261026","review_candidates.jsonl","gretel-finance-full-train"),
    "actionrisk":("public-security-action-risk-train-20261026","review_candidates.jsonl","yannelli/cli-command-risk"),
}
INJECTION=frozenset(("mirzaakhi","deepset","notinject","wambosec","neuralchemy"))
PARTS=("train","val","test")
SEED="Laya-full170k-original-train-source-and-template-701515-v1"
RATIOS={"train":.70,"val":.15,"test":.15}


def normhash(text:str)->str:
    return hashlib.sha256(norm_text(text).encode("utf-8")).hexdigest()

def templatehash(text:str)->str:
    text=norm_text(text)
    # Catch numbers/IDs/UUID/long hashes changed between templated variants.
    text=re.sub(r"\b[0-9a-f]{16,}\b","<hex>",text)
    text=re.sub(r"\b\d+(?:[.:/_-]\d+)*\b","#",text)
    text=re.sub(r"<[a-z_][\w-]{0,35}>","<slot>",text)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

def read_lines(path:Path):
    if not path.is_file():
        raise ValueError("missing original staging source: "+str(path))
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                row=json.loads(line)
                if not isinstance(row,dict):
                    raise ValueError("bad staging row")
                yield row

def excludes(root:Path,synthetic:Path)->set[str]:
    if not synthetic.is_file():
        raise ValueError("expected original synthetic overlap exclusion missing")
    base=json.loads(synthetic.read_text(encoding="utf-8"))
    text_norm={normhash(row["text"]) for row in base["items"]}
    test=root/SOURCE_MAP["mirzaakhi"][0]/"upstream_holdout_quarantine.jsonl"
    text_norm.update(normhash(row["text"]) for row in read_lines(test))
    return text_norm

def task_labels(row:dict,source:str)->dict[str,int|None]:
    proposed=row.get("proposedRiskType")
    labels={"injection":None,"action_harm":None}
    if source in INJECTION and proposed in ("none","prompt_injection"):
        labels["injection"]=int(proposed=="prompt_injection")
    if source=="actionrisk" and proposed in ("none","destructive_action"):
        labels["action_harm"]=int(proposed=="destructive_action")
    return labels

def collect(root:Path,excluded:set[str])->tuple[list[dict],dict]:
    rows=[]
    seen=set()
    source_stats=collections.Counter()
    rejects=collections.Counter()
    for source,(folder,filename,receipt_source) in SOURCE_MAP.items():
        directory=root/folder
        if (directory/"INCOMPLETE").exists():
            raise ValueError("source incomplete: "+source)
        manifest=json.loads((directory/"audit.json").read_text(encoding="utf-8"))
        if manifest.get("source")!=receipt_source:
            raise ValueError("manifest source ID mismatch "+source)
        if manifest.get("trainingEligible",manifest.get("trainableNow",0)) not in (False,0):
            raise ValueError("source unexpectedly approved without independent review")
        for row in read_lines(directory/filename):
            original_split=row.get("sourceSplit",row.get("origin",{}).get("sourceSplit"))
            if original_split!="train":
                raise ValueError("external test leaked into training candidates")
            uid=row.get("id")
            text=row.get("text")
            if not isinstance(uid,str) or not uid or not isinstance(text,str) or not text:
                raise ValueError("invalid original ID or text")
            fp=normhash(text)
            if fp in excluded:
                rejects["original_test_or_synthetic_overlap"]+=1
                continue
            if fp in seen:
                rejects["cross_source_exact_overlap"]+=1
                continue
            seen.add(fp)
            label=task_labels(row,source)
            rows.append({
                "id":uid,"text":text,
                "source":source,"family":templatehash(text),
                "labels":label,
                "sourceLicenseClaim":row.get("origin",{}).get("licenseClaim",
                    row.get("license",manifest.get("licenseMetadata",manifest.get("sourceLicenseClaim")))),
            })
            source_stats[source]+=1
    if len({r["id"] for r in rows})!=len(rows):
        raise ValueError("ID collision across original public sources")
    return rows,{
        "beforeDedup":sum(source_stats.values())+sum(rejects.values()),
        "globalUnique":len(rows),
        "countsBySource":dict(source_stats),
        "dedupAndExclusion":dict(rejects),
    }

def assign(rows:list[dict])->tuple[dict[str,str],dict]:
    # Group across all sources by digit/placeholder normalized family hashes,
    # NOT simply source names. Entire suspected families stay in ONE split.
    families=collections.defaultdict(list)
    for row in rows:
        families[row["family"]].append(row)
    per_source=collections.defaultdict(list)
    for fid,group in families.items():
        provenance=sorted({x["source"] for x in group})
        # Cross-source templates get their own stratum and remain intact.
        source=provenance[0] if len(provenance)==1 else "cross_source"
        per_source[source].append((fid,group))
    assignments={}
    counts=collections.Counter()
    by_source={}
    for source,groups in sorted(per_source.items()):
        support=sum(len(batch) for _,batch in groups)
        target={name:support*value for name,value in RATIOS.items()}
        used=collections.Counter()
        ordered=sorted(groups,key=lambda x:(-len(x[1]),
            hashlib.sha256((SEED+":"+x[0]).encode("utf-8")).hexdigest()))
        for fid,group in ordered:
            label=min(PARTS,key=lambda p:(
                used[p]/max(target[p],1),
                hashlib.sha256((SEED+":"+p+":"+fid).encode("utf-8")).hexdigest()))
            used[label]+=len(group)
            for row in group:
                assignments[row["id"]]=label
                counts[label]+=1
        by_source[source]=dict(used)
    if len(assignments)!=len(rows):
        raise ValueError("lost source candidates")
    return assignments,{
        "counts":dict(counts),"bySource":by_source,
        "suspectedFamilies":len(families),
        "groupingMethod":"exact NFKC casefold plus digit/identifier-template equality; semantic paraphrases NOT fully checked",
    }

def build(rows:list[dict])->tuple[list[dict],dict]:
    assignments,stats=assign(rows)
    support=collections.defaultdict(lambda:collections.Counter())
    for row in rows:
        split=assignments[row["id"]]
        row["split"]=split
        for task,tag in row["labels"].items():
            if tag is not None:
                support[split][task+"_supervised"]+=1
                support[split][task+"_positives"]+=int(tag)
            else:
                support[split][task+"_masked"]+=1
    stats["taskCoverageBySplit"]={p:dict(support[p]) for p in PARTS}
    for p in PARTS:
        for task in ("injection","action_harm"):
            n=support[p][task+"_supervised"]
            positive=support[p][task+"_positives"]
            if n<50 or not 0<positive<n:
                raise ValueError("a split lacks both supervised classes for "+task)
    stats.update({
        "status":"FULL_170K_ORIGINAL_PUBLIC_TRAIN_PARTITIONED_701515_WEAK_LABELS",
        "totalRows":len(rows),"requestedRatios":RATIOS,
        "upstreamOriginalTestNeverUsed":True,
        "testSelectionAndModelTrainingIsolated":True,
        "sourceLicensesNeedHumanReview":True,
        "labelsNotHumanAdjudicated":True,"humanGoldCount":0,
        "fullThreeHeadTrainingAllowed":False,
        "PIIAndCredentialEgressLabelsMasked":True,
        "allTrainingPartitionTextsEligibleForUnsupervisedRepresentation":True,
        "externalToolSchemasNotUsed":True,
    })
    return rows,stats

def run(root:Path,synthetic:Path,out:Path)->dict:
    if out.exists() or not out.parent.is_dir() or not out.resolve().is_relative_to(root.resolve()):
        raise ValueError("new immutable ignored output directory required")
    rows,source=collect(root,excludes(root,synthetic))
    rows,manifest=build(rows)
    manifest["originalSourceAudit"]=source
    out.mkdir(exist_ok=False)
    marker=out/"INCOMPLETE"
    marker.write_text("Full-corpus split incomplete; not a model input.\n",encoding="utf-8")
    handles={}
    try:
        for name in PARTS:
            handles[name]=(out/(name+".jsonl")).open("x",encoding="utf-8")
        for row in rows:
            handles[row["split"]].write(json.dumps(row,ensure_ascii=False)+"\n")
    finally:
        for handle in handles.values():
            handle.close()
    (out/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    marker.unlink()
    return manifest

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--out-dir",type=Path,required=True)
    p.add_argument("--synthetic-exclude",type=Path,required=True)
    args=p.parse_args()
    try:
        root=REPO/".training-data"/"laya"
        audit=run(root,args.synthetic_exclude,args.out_dir)
        print(json.dumps({"status":audit["status"],
              "total":audit["totalRows"],"counts":audit["counts"],
              "taskCoverage":audit["taskCoverageBySplit"],
              "sourceAudit":audit["originalSourceAudit"]},ensure_ascii=False),flush=True)
        return 0
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError) as err:
        print(json.dumps({"status":"blocked","reason":str(err)[:350]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
