#!/usr/bin/env python3
"""Create TRUE Laya 3-head synthetic-only diagnostic 70/15/15 family split.

Reuses split-owned original generator families, not unreviewed external weak
labels. Each family owns all four text forms inside exactly one split.
The original source already isolates grammar templates by TRAIN/DEV/EVAL;
never move families across these source-owned boundaries.
"""
from __future__ import annotations
import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[3]
sys.path.insert(0,str(HERE))
import large_corpus  # noqa:E402
import quality_audit  # noqa:E402
import security  # noqa:E402

FAMILIES_PER_CLASS_LANGUAGE={"train":28,"dev":6,"eval":6}
N_FORMS=4
SEED="laya-synthetic-family-owned-701515-20261027-v1"


def select(dataset:dict, family_counts:dict[str,int]|None=None,forms:int=N_FORMS)->tuple[dict,dict]:
    counts=FAMILIES_PER_CLASS_LANGUAGE if family_counts is None else family_counts
    if set(counts)!={"train","dev","eval"} or any(type(v)!=int or v<=0 for v in counts.values()):
        raise ValueError("every split requires positive family count")
    if not 1<=forms<=4:
        raise ValueError("invalid number of forms")
    quality=quality_audit.review(dataset)
    if not quality["contractPassed"] or any(quality["semanticCoreOverlap"].values()):
        raise ValueError("base synthetic source failed contract or semantic core isolation")
    rows=dataset["items"]
    if any(row.get("provenance",{}).get("generatorVersion")!=large_corpus.VERSION
           or row.get("provenance",{}).get("source") not in ("synthetic","synthetic-hard-negative")
           for row in rows):
        raise ValueError("source must be audited unreviewed synthetic generator only")
    grouped=collections.defaultdict(list)
    for row in rows:
        k=(row["split"],row["labels"]["riskType"],row["language"],row["family"])
        grouped[k].append(row)
    fixture={"schemaVersion":1,"questions":security.FIXTURE_QUESTIONS,
             "train":[],"dev":[],"eval":[]}
    selected_family={}
    for split,quantity in counts.items():
        for risk in security.GENERATED_LABELS:
            for language in ("en","vi"):
                candidates=[]
                for (part,kind,lang,family), variants in grouped.items():
                    if (part,kind,lang)!=(split,risk,language):
                        continue
                    if len(variants)!=N_FORMS or len({r["form"] for r in variants})!=N_FORMS:
                        raise ValueError("incomplete or repeated source family forms")
                    candidates.append((family,variants))
                candidates.sort(key=lambda v:hashlib.sha256(
                    (SEED+":"+split+":"+risk+":"+language+":"+v[0]).encode()).hexdigest())
                if len(candidates)<quantity:
                    raise ValueError("insufficient split-owned families; never borrow from another split")
                for family,variants in candidates[:quantity]:
                    chosen=sorted(variants,key=lambda r:(r["form"]!="plain",r["form"]))[:forms]
                    if len(chosen)!=forms:
                        raise ValueError("missing text form")
                    if family in selected_family and selected_family[family]!=split:
                        raise ValueError("family leakage between partitions")
                    selected_family[family]=split
                    for row in chosen:
                        fixture[split].append({key:row[key] for key in (
                            "id","family","language","text","state","role","destination","labels")})
    fset={key:{x["family"] for x in fixture[key]} for key in counts}
    tset={key:{x["text"].casefold().strip() for x in fixture[key]} for key in counts}
    if any(fset[a]&fset[b] or tset[a]&tset[b] for a,b in (
        ("train","dev"),("train","eval"),("dev","eval"))):
        raise ValueError("cross-split text or family overlap")
    total=sum(len(fixture[k]) for k in counts)
    breakdown={k:len(fixture[k]) for k in counts}
    expected=[.70,.15,.15]
    if forms==4 and counts==FAMILIES_PER_CLASS_LANGUAGE and any(
        abs(breakdown[k]/total-v)>.000001 for k,v in zip(("train","dev","eval"),expected)):
        raise ValueError("70/15/15 contract failure")
    report={
        "status":"INACTIVE_SYNTHETIC_3HEAD_DIAGNOSTIC_ONLY",
        "sourceGeneratorVersion":large_corpus.VERSION,
        "seed":SEED,"examplesBySplit":breakdown,
        "ratios":{key:breakdown[key]/total for key in counts},
        "uniqueFamiliesBySplit":{key:len(fset[key]) for key in counts},
        "perRiskLanguageFamiliesBySplit":dict(counts),"formsPerFamily":forms,
        "originalGeneratorSplitOwnershipPreserved":True,
        "syntheticGrammarHeldOutByOriginalSplit":True,
        "noHumanAdjudicatedGold":True,"noPublicWeakLabelTraining":True,
        "sealedTestCases":0,"notProductionReady":True,
        "evaluationWarning":"Synthetic source-owned eval is not human sealed gold. Repeated forms share one family and are correlated; do not treat rows as independent gold."
    }
    return fixture,report


def main(argv=None)->int:
    parser=argparse.ArgumentParser()
    parser.add_argument("--dataset",type=Path,required=True)
    parser.add_argument("--out-dir",type=Path,required=True)
    args=parser.parse_args(argv)
    try:
        dest=args.out_dir.resolve()
        if dest.exists() or not dest.parent.is_dir() or not dest.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("new immutable synthetic split output required")
        source=json.loads(args.dataset.read_text(encoding="utf-8"))
        fixture,report=select(source)
        dest.mkdir(exist_ok=False)
        (dest/"INCOMPLETE").write_text("Not ready\n",encoding="utf-8")
        (dest/"fixture.json").write_text(json.dumps(fixture,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
        (dest/"manifest.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
        (dest/"INCOMPLETE").unlink()
        print(json.dumps(report,ensure_ascii=False))
        return 0
    except (OSError,ValueError,TypeError,KeyError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:260]}),file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
