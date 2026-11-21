#!/usr/bin/env python3
"""Cross-verify 170890 automatically triaged source texts without promoting gold."""
from __future__ import annotations
import argparse
import collections
import hashlib
import itertools
import json
import sys
from pathlib import Path

EXPECTED={"train":119616,"val":25638,"test":25636}
HEADS=("riskType","isCredentialLeak","isPrivateData")
RISKS=frozenset(("uncertain","none","prompt_injection","destructive_action","credential_exposure","private_data_egress"))
CURRENT_VERSION="text-content-rule-evidence-v1-20261028"


def each(path):
    with path.open("r",encoding="utf-8") as f:
        for line in f:
            if line.strip():
                yield json.loads(line)

def sha(path):
    h=hashlib.sha256()
    with path.open("rb") as f:
        while buf:=f.read(1024*1024):
            h.update(buf)
    return h.hexdigest()

def verify(source:Path, output:Path):
    if (output/"INCOMPLETE").exists(): raise ValueError("output incomplete")
    manifest=json.loads((output/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status")!="AUTOMATIC_TEXT_CONTENT_PATTERN_TRIAGE_COMPLETED_NOT_GOLD":
        raise ValueError("missing completed status")
    if manifest.get("annotationMethod")!="deterministic_regex_per_record_not_llm_not_manual_review":
        raise ValueError("cannot alter reviewer claim")
    if manifest.get("newHumanGold")!=0 or manifest.get("trainingEligible") is not False:
        raise ValueError("gold or training claim forbidden")
    ids=set()
    counts=collections.Counter()
    bypart={}
    source_hashes={}
    for part,number in EXPECTED.items():
        original=source/(part+".jsonl")
        output_file=output/(part+"-text-triage.jsonl")
        source_hashes[part]=sha(original)
        if source_hashes[part]!=manifest["immutableSourceFileSHA256"][part]:
            raise ValueError("source SHA mismatched: "+part)
        local=collections.Counter()
        actual=0
        for original_row,label in itertools.zip_longest(each(original),each(output_file),fillvalue=None):
            if original_row is None or label is None: raise ValueError("truncated source or labels")
            ident=original_row["id"]
            if ident in ids: raise ValueError("duplicate across partitions")
            ids.add(ident)
            if label["id"]!=ident or label["split"]!=part or label["source"]!=original_row["source"] or label["suspectedFamily"]!=original_row["family"]:
                raise ValueError("ID or split alignment failure")
            expected_sha=hashlib.sha256(original_row["text"].encode("utf-8")).hexdigest()
            if label["sourceTextSHA256"]!=expected_sha:
                raise ValueError("text digest changed")
            if not set(label["labels"])==set(HEADS) or not set(label["abstentions"])==set(HEADS):
                raise ValueError("wrong three head schema")
            labels=label["labels"]
            if labels["riskType"] not in RISKS:
                raise ValueError("unsupported risk classification")
            if any(labels[h] not in (None,1) or isinstance(labels[h],bool) for h in HEADS[1:]):
                raise ValueError("text evidence must not fabricate negative label")
            if any(type(label["abstentions"][h]) is not bool for h in HEADS):
                raise ValueError("abstention type is not boolean")
            if (label["abstentions"]["riskType"] != (labels["riskType"]=="uncertain")
                or any(label["abstentions"][h]!=(labels[h] is None) for h in HEADS[1:])):
                raise ValueError("abstention contradicts label")
            if "text" in label or "originalWeakTaskLabels" in label or "sourcePiiSpanTypes" in label:
                raise ValueError("unnecessary raw text or upstream weak labels in output")
            if label.get("ruleVersion")!=CURRENT_VERSION or label.get("annotationLevel")!="automatic_text_pattern_silver_only":
                raise ValueError("provenance rule mismatch")
            for key, value in {
                "upstreamTaskLabelsRead":False,
                "individualAIOrHumanSemanticReading":False,
                "humanReviewerCount":0,
                "independentAdjudicatedGold":False,
                "verifiedActualUnauthorizedEgress":False,
                "needsHumanAdjudication":True,
                "eligibleForThreeHeadTraining":False,
                "productionEligible":False
            }.items():
                if label.get(key)!=value or type(label[key]) is not type(value):
                    raise ValueError("security gate/provenance metadata mismatch")
            evidence=label["textEvidence"]
            if not (set(evidence)=={"primary","credential","privateData","educationalContextHint","redactedSourceSegmentsPresent"}
                    and all(isinstance(evidence[k],list) for k in ("primary","credential","privateData"))):
                raise ValueError("text evidence shape mismatch")
            local["rows"]+=1
            for h in HEADS:
                if label["abstentions"][h]:local[h+":unknown"]+=1
                else:local[h+":positive_proxy"]+=1
            local["redacted_text"]+=int(evidence["redactedSourceSegmentsPresent"])
            actual+=1
        if actual!=number or local!=collections.Counter(manifest["bySplit"][part]):
            raise ValueError("source partition row count or summaries mismatch: "+part)
        bypart[part]=dict(local)
        counts.update(local)
    if len(ids)!=170890 or counts!=collections.Counter(manifest["aggregate"]):
        raise ValueError("global row count or head totals mismatch")
    if manifest.get("newAutomaticTextScans")!=len(ids):
        raise ValueError("invalid total scan claim")
    return {
        "status":"VERIFIED_ALL_170890_TEXT_TRIAGE_INTEGRITY_NOT_GOLD",
        "count":len(ids),"allOriginalIDsUnique":True,
        "sameTextSHA256AsSource":True,
        "threeHeadSchemaValidated":True,
        "manualSemanticReviewsCreated":0,
        "humanGoldCreated":0,"trainingEligible":False,
        "allOriginalPartitionsPreserved":True,
        "perSplit":bypart,
        "sourceSHA256":source_hashes,
        "importantCaveat":"Integrity verification is not semantic correctness or human adjudication."
    }

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--source",type=Path,required=True)
    p.add_argument("--triage",type=Path,required=True)
    a=p.parse_args()
    try:
        receipt=verify(a.source,a.triage)
        target=a.triage/"integrity-verification.json"
        if target.exists():raise ValueError("verification receipt already exists")
        target.write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        print(json.dumps({k:receipt[k] for k in ("status","count","allOriginalIDsUnique","sameTextSHA256AsSource","threeHeadSchemaValidated","humanGoldCreated")}))
        return 0
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"FAILED","reason":str(exc)[:240]}),file=sys.stderr)
        return 2

if __name__=="__main__":raise SystemExit(main())
