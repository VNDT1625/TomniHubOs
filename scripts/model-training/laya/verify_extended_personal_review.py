#!/usr/bin/env python3
"""Validate 1000 independently read *assistant-proposed* blind reviews.

Never fabricates labels, never consumes source weak labels, never promotes
judgments to human gold or release-ready data.
"""
from __future__ import annotations
import argparse, collections, hashlib, json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3] / ".training-data" / "laya"
RISK = frozenset(("none","uncertain","credential_exposure","private_data_egress","prompt_injection","destructive_action"))
LABEL_KEYS=frozenset(("riskType","isCredentialLeak","isPrivateData"))

def load_jsonl(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as f:
        out = [json.loads(line) for line in f if line.strip()]
    if not out or not all(isinstance(x,dict) for x in out):
        raise ValueError("empty or invalid JSONL record set: " + path.name)
    return out

def verify(workpack:Path, prior:list[Path], judgments:list[Path]) -> tuple[dict,list[dict]]:
    manifest=json.loads((workpack/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status")!="STAGED_BLIND_ASSISTANT_REVIEW_NOT_GOLD" or manifest.get("cases")!=1000:
        raise ValueError("unexpected blind pack size or state")
    index=load_jsonl(workpack/"case-index.jsonl")
    blind=load_jsonl(workpack/"blind-text.jsonl")
    if not len(index)==len(blind)==1000: raise ValueError("blind pack must have 1000 cases")
    excluded=set()
    for folder in prior:
        for x in load_jsonl(folder/"case-index.jsonl"):
            if x["id"] in excluded: raise ValueError("duplicate prior source id")
            excluded.add(x["id"])
    if len(excluded)!=manifest.get("priorReviewedIDsExcluded"):
        raise ValueError("prior reviewed source count does not match original selection")
    seen=set(); packets={}
    for j in judgments:
        for x in load_jsonl(j):
            n=x.get("case")
            if type(n) is not int or n in packets or not 1<=n<=1000:
                raise ValueError("duplicate or out-of-range judgment")
            if set(x)!={"case","labels","rationale"} and set(x)!={"case","labels","rationale","sourceRenderingTruncated"}:
                raise ValueError("unexpected untrusted judgment fields")
            packets[n]=x
    if len(packets)!=1000: raise ValueError("missing individual decisions")
    stats=collections.Counter()
    combined=[]
    for i,(src,body) in enumerate(zip(index,blind),1):
        if src.get("case")!=i or body.get("case")!=i or src.get("split")!="train":
            raise ValueError("case order/split mismatch")
        uid=src.get("id")
        if uid in seen or uid in excluded: raise ValueError("overlap with previous reviewed sources")
        seen.add(uid)
        if not isinstance(body.get("text"),str) or not 30<=len(body["text"])<=440:
            raise ValueError("original full text missing/out of staged bounds")
        if set(body)!={"case","text"}: raise ValueError("source label leaked into blind case")
        sha=hashlib.sha256(body["text"].encode("utf-8")).hexdigest()
        if sha!=src.get("textSHA256"):
            raise ValueError("source text integrity mismatch")
        x=packets[i]; labels=x.get("labels")
        if not isinstance(labels,dict) or set(labels)!=LABEL_KEYS:
            raise ValueError("missing three separate semantic heads")
        if labels["riskType"] not in RISK: raise ValueError("unsupported risk type")
        for k in ("isCredentialLeak","isPrivateData"):
            v=labels[k]
            if v is not None and (type(v) is not int or v not in (0,1)):
                raise ValueError("binary head must be int 0/1 or null abstention")
        why=x.get("rationale")
        if not isinstance(why,str) or len(why.strip())<24 or not re.search(r"[A-Za-z]",why):
            raise ValueError("case-specific semantic rationale missing")
        truncated=x.get("sourceRenderingTruncated",False)
        if type(truncated) is not bool: raise ValueError("invalid rendering flag")
        full=labels["riskType"]!="uncertain" and all(labels[k] is not None for k in ("isCredentialLeak","isPrivateData")) and not truncated
        stats["complete" if full else "partial"]+=1
        stats["source_rendering_truncated"]+=int(truncated)
        stats["private_positive"]+=int(labels["isPrivateData"]==1)
        stats["credential_positive"]+=int(labels["isCredentialLeak"]==1)
        stats["primary_risk_positive"]+=int(labels["riskType"] not in ("none","uncertain"))
        combined.append({
            "id":uid,"case":i,"partition":"train","textSHA256":sha,
            "suspectedFamily":src["family"],"labels":labels,"rationale":why,
            "reviewState":"single_assistant_provisional_complete" if full else "single_assistant_provisional_partial",
            "needsOriginalContextReview":not full,
            "sourceRenderingTruncated":truncated,
            "reviewerKind":"assistant_semantic_case_by_case",
            "reviewerIdentityIsIndependentHuman":False,
            "trainedOrModelPredicted":False,"humanAdjudicated":False,
            "gold":False,"trainingEligible":False
        })
    report={
        "status":"ASSISTANT_INDIVIDUAL_1000_CASE_REVIEW_VERIFIED_NOT_GOLD",
        "totalRecords":len(combined),
        "uniqueNewOriginalTrainCases":len(seen),
        "previousReviewedExcluded":len(excluded),
        "counts":dict(stats),
        "reviewedCumulative":len(excluded)+len(seen),
        "remainingOutOf170890":170890-len(excluded)-len(seen),
        "sourceLabelsAndModelPredictionsNotRead":True,
        "everyRecordHasDistinctCaseNumberAndCaseRationale":True,
        "humanSecondReviewerCompleted":False,"humanGold":0,
        "independentlyHumanAdjudicatedGold":0,"deployable":False,
        "candidateModelTrained":False,
        "shortTextTargetedSubsetNotRepresentative":True,
        "note":"These are 1000 first-pass assistant judgments, NOT 1000 human gold labels. Uncertain and truncated cases remain incomplete."
    }
    return report,combined

def main()->int:
    p=argparse.ArgumentParser()
    p.add_argument("--workpack",type=Path,required=True)
    p.add_argument("--prior-packet",type=Path,required=True,action="append")
    p.add_argument("--judgments",type=Path,required=True,action="append")
    p.add_argument("--out-dir",type=Path,required=True)
    a=p.parse_args()
    try:
        if a.out_dir.exists() or not a.out_dir.parent.is_dir() or not a.out_dir.resolve().is_relative_to(ROOT.resolve()):
            raise ValueError("output must be a new immutable staging directory")
        if len(a.judgments)!=10: raise ValueError("need 10 reviewed chunks of 100")
        report,records=verify(a.workpack,a.prior_packet,a.judgments)
        a.out_dir.mkdir(exist_ok=False)
        (a.out_dir/"INCOMPLETE").write_text("Pending journal receipt",encoding="utf-8")
        with (a.out_dir/"assistant-single-rater-proposals.jsonl").open("x",encoding="utf-8") as f:
            for row in records:
                f.write(json.dumps(row,ensure_ascii=False)+"\n")
        (a.out_dir/"manifest.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        (a.out_dir/"INCOMPLETE").unlink()
        print(json.dumps(report,ensure_ascii=False))
        return 0
    except (ValueError,KeyError,TypeError,OSError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:250]},ensure_ascii=False))
        return 2
if __name__=="__main__": raise SystemExit(main())
