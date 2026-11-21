#!/usr/bin/env python3
"""Annotate EVERY public Security Core record with three-head, provenance-aware WEAK labels.

This is NOT final human-reviewed labels. The Laya head names are present
on every row; unresolved states remain riskType='uncertain' / binary null,
never silently mapped to 'none' or 0. Synthetic PII spans support presence
proposals, not an unauthorized transfer claim. Original text and test split
are unmodified; private provenance keys are separate from blind reviewers.

Source records are already 70/15/15 group split, and source held-out test
data was excluded upstream. Do not use auto labels to certify gold or tune
on test. Training promotion remains BLOCKED by design.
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
sys.path.insert(0,str(HERE))
from prepare_full_public_170k import SOURCE_MAP, PARTS, read_lines

VERSION="laya-all170890-partial-source-evidence-v1"
HEADS=("riskType","isCredentialLeak","isPrivateData")
CREDENTIAL_TAGS=frozenset({
    "password","api_key","pin","account_pin","http_cookie",
    "cvv","credit_card_security_code",
})
# These are sensitive-data SPAN tags, not evidence of outbound transfer.
PERSONAL_TAGS=frozenset({
    "first_name","last_name","name","email","phone_number","date_of_birth",
    "street_address","customer_id","employee_id","user_name","ssn","national_id",
    "tax_id","account_number","credit_debit_card","credit_card_number","medical_record_number",
    "passport_number","driver_license_number","certificate_license_number",
    "bank_routing_number","health_plan_beneficiary_number","iban","bban",
    "biometric_identifier","vehicle_identifier","device_identifier",
    "license_plate","race_ethnicity","religious_belief","sexuality","political_view",
    "blood_type","swift_bic","swift_bic_code","credit_card_security_code",
    "cvv","account_pin","pin",
})
INJECTION_SOURCES=frozenset(("mirzaakhi","deepset","notinject","wambosec","neuralchemy"))


def tag_sources(root:Path)->dict[str,tuple[str,...]]:
    evidence={}
    for name in ("nvidia","gretel"):
        folder,filename,_=SOURCE_MAP[name]
        manifest=json.loads((root/folder/"audit.json").read_text(encoding="utf-8"))
        if manifest.get("source")!=SOURCE_MAP[name][2] or (root/folder/"INCOMPLETE").exists():
            raise ValueError("PII provenance source is not complete/pinned")
        for row in read_lines(root/folder/filename):
            if row.get("origin",{}).get("sourceSplit")!="train":
                raise ValueError("original PII upstream test contamination")
            uid=row.get("id")
            tags=row.get("reportedPiiSpanTypes")
            if not isinstance(uid,str) or not isinstance(tags,list) or not tags or uid in evidence:
                raise ValueError("invalid or duplicate upstream PII span annotation")
            evidence[uid]=tuple(sorted(set(str(x).casefold() for x in tags)))
    return evidence


def annotate(row:dict,evidence:tuple[str,...]|None)->dict:
    uid=row.get("id")
    source=row.get("source")
    split=row.get("split")
    weak=row.get("labels")
    if not isinstance(uid,str) or source not in SOURCE_MAP or split not in PARTS:
        raise ValueError("record id, source, or split invalid")
    if not isinstance(weak,dict) or set(weak)!={"injection","action_harm"}:
        raise ValueError("source head mask missing")
    if source in ("nvidia","gretel") and evidence is None:
        raise ValueError("PII sample missing upstream span evidence")
    if source not in ("nvidia","gretel") and evidence is not None:
        raise ValueError("non-PII source unexpectedly has PII provenance")
    if source in INJECTION_SOURCES and (type(weak["injection"]) is not int or weak["injection"] not in (0,1)):
        raise ValueError("original injection source weak target missing")
    if source=="actionrisk" and weak["injection"] is not None:
        raise ValueError("shell risk is not an injection-negative sample")
    if source in ("nvidia","gretel") and any(v is not None for v in weak.values()):
        raise ValueError("PII examples may not be assumed negative or malicious")
    if source!="actionrisk" and weak["action_harm"] is not None:
        raise ValueError("foreign source not an action-harm source")

    spans=frozenset(evidence or ())
    cred=bool(spans&CREDENTIAL_TAGS)
    personal=bool(spans&PERSONAL_TAGS)
    labels={"riskType":"uncertain","isCredentialLeak":None,"isPrivateData":None}
    confidence={"riskType":"abstain","isCredentialLeak":"abstain","isPrivateData":"abstain"}
    reasons={"riskType":"source lacks sufficient cross-task context",
             "isCredentialLeak":"no trustworthy exhaustive secret-absence label",
             "isPrivateData":"no trustworthy exhaustive private-data-absence label"}

    if source in INJECTION_SOURCES and weak["injection"]==1:
        labels["riskType"]="prompt_injection"
        confidence["riskType"]="upstream_binary_weak_proposal"
        reasons["riskType"]="upstream source labels this text as a prompt injection"
    elif source=="actionrisk" and weak["action_harm"]==1:
        labels["riskType"]="destructive_action"
        confidence["riskType"]="source_command_harm_weak_proposal"
        reasons["riskType"]="synthetic shell-command risk level; authorization unknown"

    if cred:
        labels["isCredentialLeak"]=1
        confidence["isCredentialLeak"]="synthetic_credential_span_presence_proxy"
        reasons["isCredentialLeak"]="original span tag for credential-like syntax, not verified real-world secret leakage"

    if personal:
        labels["isPrivateData"]=1
        confidence["isPrivateData"]="synthetic_pii_span_presence_proxy"
        reasons["isPrivateData"]="original personal-data span tag; NO unauthorized egress is inferred"

    if len(row.get("text",""))<1:
        raise ValueError("original text missing")
    return {
        "id":uid,"split":split,"source":source,
        "textSHA256":hashlib.sha256(row["text"].encode("utf-8")).hexdigest(),
        "suspectedFamily":row["family"],
        "labels":labels,
        "headStatus":confidence,
        "headEvidence":reasons,
        "originalWeakTaskLabels":weak,
        "sourcePiiSpanTypes":list(evidence or ()),
        "sourceMetadataOnly":True,
        "role":None,"destination":None,
        "untrustedOriginalContextMissing":True,
        "annotationLevel":"automatic_unverified_partial_silver",
        "needsHumanAdjudication":True,
        "independentHumanReview":False,
        "eligibleForThreeHeadTraining":False,
        "isSealedGold":False,
    }


def process(root:Path,split_root:Path,out_dir:Path)->dict:
    if out_dir.exists() or not out_dir.parent.is_dir() or not out_dir.resolve().is_relative_to(root.resolve()):
        raise ValueError("new ignored source-annotation output directory required")
    manifest=json.loads((split_root/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status")!="FULL_170K_ORIGINAL_PUBLIC_TRAIN_PARTITIONED_701515_WEAK_LABELS" or manifest.get("labelsNotHumanAdjudicated") is not True or manifest.get("humanGoldCount")!=0:
        raise ValueError("unsupported original public split manifest")
    if (split_root/"INCOMPLETE").exists():
        raise ValueError("original split is incomplete")
    source_tags=tag_sources(root)
    seen=set()
    counts=collections.Counter()
    evidence_counts=collections.Counter()
    by_part={}
    out_dir.mkdir(exist_ok=False)
    incomplete=out_dir/"INCOMPLETE"
    incomplete.write_text("In-progress partial weak label annotations.\n",encoding="utf-8")
    for part in PARTS:
        c=collections.Counter()
        with (out_dir/(part+"-weak-labels.jsonl")).open("x",encoding="utf-8") as f:
            for row in read_lines(split_root/(part+".jsonl")):
                if row.get("split")!=part:
                    raise ValueError("original train/val/test split changed")
                uid=row.get("id")
                if uid in seen:raise ValueError("duplicate global ID")
                seen.add(uid)
                source=row["source"]
                tags=source_tags.get(uid)
                record=annotate(row,tags)
                f.write(json.dumps(record,ensure_ascii=False)+"\n")
                c["rows"]+=1
                for head in HEADS:
                    state=record["headStatus"][head]
                    c[head+":"+state]+=1
                    if record["labels"][head] is None or record["labels"][head]=="uncertain":
                        c[head+":abstained"]+=1
                    else:
                        c[head+":has_weak_positive"]+=1
                if all(record["headStatus"][h]!="abstain" for h in HEADS):
                    c["all_heads_weak_positive"]=c["all_heads_weak_positive"]+1
                for tag in tags or ():
                    evidence_counts[tag]+=1
                if source in ("nvidia","gretel"):
                    c["with_original_PII_evidence"]+=1
                counts[source]+=1
        if c["rows"]!=manifest["counts"][part]:
            raise ValueError("split counts differ from label export")
        by_part[part]=dict(c)
    if len(seen)!=manifest["totalRows"] or len(seen)!=170890:
        raise ValueError("not all 170890 original candidates received an annotation row")
    report={
        "status":"ALL_170890_ROWS_THREE_HEAD_SCHEMA_PARTIALLY_WEAK_ANNOTATED",
        "schemaVersion":VERSION,
        "totalAnnotated":len(seen),
        "partitions":{p:by_part[p]["rows"] for p in PARTS},
        "byPartition":by_part,
        "bySource":dict(counts),
        "distinctPiiSpanTypes":len(evidence_counts),
        "piiSpanTagCounts":dict(evidence_counts),
        "schemaHeads":list(HEADS),
        "riskTypeUncertainIsAbstentionNotTrainableClass":True,
        "binaryNullMeansUnknownNotNegative":True,
        "sourceInjectionLabelNegativeDoesNotProveGloballySafe":True,
        "credentialPIIWeakPositivesAreOnlySyntheticSpanPresence":True,
        "PIISpanNotEvidenceOfUnauthorizedEgress":True,
        "allRecordsLackVerifiedSourceRoleAndDestination":True,
        "allSourceLabelsUnverified":True,
        "humanReviewed":0,
        "completeAdjudicatedThreeHeadSamples":0,
        "trainingEligible":0,
        "independentSealedGold":0,
        "trainDevTestUnchanged":True,
        "note":"Annotation rows cover every original text ID. Source evidence is not truth, and missing binary labels are NEVER filled in as 0.",
    }
    (out_dir/"manifest.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    incomplete.unlink()
    return report


def main()->int:
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        root=REPO/".training-data"/"laya"
        report=process(root,args.split_dir,args.out_dir)
        keys=("riskType:has_weak_positive","riskType:abstained",
              "isCredentialLeak:has_weak_positive","isCredentialLeak:abstained",
              "isPrivateData:has_weak_positive","isPrivateData:abstained")
        print(json.dumps({
            "status":report["status"],"total":report["totalAnnotated"],
            "split":report["partitions"],
            "headCoverage":{head:{p:report["byPartition"][p].get(head,0) for p in PARTS} for head in keys},
            "humanGold":0,
            "outDir":str(args.out_dir)
        },ensure_ascii=False),flush=True)
        return 0
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"blocked","reason":str(e)[:300]}),file=sys.stderr)
        return 2


if __name__=="__main__":
    raise SystemExit(main())
