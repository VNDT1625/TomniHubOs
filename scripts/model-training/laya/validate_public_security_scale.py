#!/usr/bin/env python3
"""Validate public security blind-review bundles, never upgrade them to gold.

One-pass, bounded-memory verification of blind queue/provenance alignment,
source TRAIN isolation, unwanted labels, and heuristic templated duplicates.
No raw text or source keys are written into report.
"""
from __future__ import annotations
import argparse
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
from import_public_security import norm_text  # noqa:E402


def iter_rows(path):
    if not path.is_file():
        raise ValueError("missing review artifact: " + path.name)
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            if line.strip():
                value=json.loads(line)
                if not isinstance(value,dict):
                    raise ValueError("invalid review record")
                yield value


def normalized_template(text:str)->str:
    # Lowercase/NFKC, normalize numbers and placeholders only. This
    # intentionally does NOT assert that different names are near-duplicates.
    x=norm_text(text)
    x=re.sub(r"\b\d+(?:[.,:/-]\d+)*\b", "#", x)
    x=re.sub(r"<[a-z_][\w-]{0,35}>","<placeholder>",x)
    return hashlib.sha256(x.encode("utf-8")).hexdigest()


def validate(root:Path)->dict:
    manifest=json.loads((root/"audit.json").read_text(encoding="utf-8"))
    if manifest.get("status")!="UNREVIEWED_PUBLIC_SECURITY_BLIND_INTAKE_ONLY":
        raise ValueError("not an unreviewed public staging bundle")
    seen=set()
    hashes=set()
    templates=set()
    totals=collections.Counter()
    languages=collections.Counter()
    text_dups=template_dups=0
    iter_blind=iter_rows(root/"blind_review_queue.jsonl")
    iter_key=iter_rows(root/"review_provenance_key.jsonl")
    from itertools import zip_longest
    for case,source in zip_longest(iter_blind,iter_key):
        if case is None or source is None:
            raise ValueError("blind queue and provenance registry lengths differ")
        id_=case.get("id")
        if not isinstance(id_,str) or id_!=source.get("id") or id_ in seen:
            raise ValueError("review ID duplicate or provenance misalignment")
        seen.add(id_)
        text=case.get("text")
        if not isinstance(text,str) or not text:
            raise ValueError("blind case missing text")
        if any(k in case for k in ("labels","proposedRiskType","originalLabelProposal","reportedPiiTypes")):
            raise ValueError("blind reviewer saw source label or PII evidence")
        if case.get("trainingEligible") is not False or case.get("sealedGold") is not False:
            raise ValueError("unsafe implied eligibility")
        if case.get("role") is not None or case.get("destination") is not None or case.get("missingContext") is not True:
            raise ValueError("source context was guessed")
        if source.get("sourceSplit")!="train" or source.get("annotationNotCompleted") is not True:
            raise ValueError("held-out/test or pre-adjudicated case mixed into review")
        source_name=source.get("source")
        if source_name not in manifest["blindReviewBySource"]:
            raise ValueError("unrecognized source key")
        totals[source_name]+=1
        languages[case.get("language","unknown")]+=1
        normal=hashlib.sha256(norm_text(text).encode()).hexdigest()
        if normal in hashes: text_dups+=1
        else: hashes.add(normal)
        pattern=normalized_template(text)
        if pattern in templates: template_dups+=1
        else: templates.add(pattern)
    if dict(totals)!=manifest["blindReviewBySource"] or sum(totals.values())!=manifest["blindReviewCount"]:
        raise ValueError("review count does not match audit")
    if text_dups:
        raise ValueError("exact normalized duplicates in review queue")
    return {
        "status":"VERIFIED_REVIEW_BUNDLE_NOT_MODEL_READY",
        "reviewCases":sum(totals.values()),
        "perSource":dict(totals),
        "languages":dict(languages),
        "exactTextDuplicates":text_dups,
        "digitPlaceholderTemplateRepeatCount":template_dups,
        "templateHeuristicIsNotSemanticDeduplication":True,
        "allSourceSplitsOriginalTrain":True,
        "blindReviewerLabelsAbsent":True,
        "threeHeadTrainReady":0,
        "goldReviewed":0,
        "licensingAndLabelReviewStillRequired":True,
    }


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--stage-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        out=args.stage_dir.resolve()
        if not out.is_relative_to((REPO/".training-data"/"laya").resolve()) or not out.is_dir() or (out/"INCOMPLETE").exists():
            raise ValueError("non-final or external review bundle")
        data=validate(out)
        target=out/"bundle-validation.json"
        with target.open("x",encoding="utf-8") as file:
            json.dump(data,file,indent=2,ensure_ascii=False)
            file.write("\n")
        print(json.dumps(data,ensure_ascii=False))
        return 0
    except (ValueError,KeyError,TypeError,OSError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"blocked","error":str(e)[:250]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
