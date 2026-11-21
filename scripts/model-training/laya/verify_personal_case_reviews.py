#!/usr/bin/env python3
"""Verify assistant-read case-by-case Laya review journals, no auto-promotion.

Both packet/index and decisions must agree on every actual text SHA256;
unique case/source IDs; annotation must not claim gold, human review or
production eligibility. This is an assistant single-rater *audit only*.
"""
from __future__ import annotations
import argparse,collections,hashlib,json,sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]/".training-data"/"laya"
LABELS={"none","credential_exposure","private_data_egress","prompt_injection","destructive_action","uncertain"}

def read(path:Path)->list[dict]:
    with path.open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]

def verify(pairs:list[tuple[Path,Path]])->dict:
    if not pairs:
        raise ValueError("at least one pair of actual review receipts is required")
    seen=set();total=collections.Counter();by_batch=[]
    for packet,judged in pairs:
        meta=json.loads((judged/"manifest.json").read_text(encoding="utf-8"))
        if meta.get("status")!="ASSISTANT_INDIVIDUAL_62_CASE_REVIEW_COMPLETED_NOT_GOLD":
            raise ValueError("unexpected adjudication status")
        if (judged/"INCOMPLETE").exists() or (packet/"INCOMPLETE").exists():
            raise ValueError("review incomplete")
        ids=read(packet/"case-index.jsonl")
        blind=read(packet/"blind-text.jsonl")
        rated=read(judged/"assistant-single-rater-proposals.jsonl")
        if not len(ids)==len(blind)==len(rated)==meta["totalRecords"]:
            raise ValueError("review packet and receipts must have equal size")
        stats=collections.Counter()
        for index,body,decision in zip(ids,blind,rated):
            uid=index.get("id")
            if uid in seen or uid!=decision.get("id") or index.get("case")!=body.get("case") or index.get("case")!=decision.get("case"):
                raise ValueError("duplicate ID, skipped case or decision misalignment")
            seen.add(uid)
            if index.get("split")!="train" or decision.get("partition")!="train":
                raise ValueError("assistant review used a VAL or TEST case")
            digest=hashlib.sha256(body["text"].encode("utf-8")).hexdigest()
            if index.get("textSHA256")!=digest or decision.get("textSHA256")!=digest:
                raise ValueError("case contents no longer match source")
            labels=decision.get("labels")
            if not isinstance(labels,dict) or set(labels)!={"riskType","isCredentialLeak","isPrivateData"}:
                raise ValueError("missing three-head classification keys")
            risk=labels["riskType"]
            if risk not in LABELS:
                raise ValueError("non-standard riskType")
            for key in ("isCredentialLeak","isPrivateData"):
                if labels[key] is not None and (type(labels[key]) is not int or labels[key] not in (0,1)):
                    raise ValueError("invalid binary/abstain decision")
            complete=risk!="uncertain" and all(labels[k] is not None for k in ("isCredentialLeak","isPrivateData"))
            if decision.get("reviewState")!=("single_assistant_provisional_complete" if complete else "single_assistant_provisional_partial"):
                raise ValueError("review completion status contradicts actual labels")
            if any(decision.get(k) is not False for k in ("gold","humanAdjudicated","trainingEligible","reviewerIdentityIsIndependentHuman","trainedOrModelPredicted")):
                raise ValueError("single assistant review misrepresented as gold or trained")
            if not isinstance(decision.get("rationale"),str) or len(decision["rationale"])<20:
                raise ValueError("no per-case semantic justification")
            stats["complete" if complete else "partial"]+=1
            stats["credential_positive"]+=int(labels["isCredentialLeak"]==1)
            stats["private_positive"]+=int(labels["isPrivateData"]==1)
            stats["risk_positive"]+=int(risk not in ("none","uncertain"))
            stats["rendering_truncated"]+=int(decision.get("sourceRenderingTruncated") is True)
        if stats["complete"]!=meta["counts"]["assistant_all_three_decided"]:
            raise ValueError("journal summary complete count disagreement")
        if stats["partial"]!=meta["counts"]["assistant_partial_decision"]:
            raise ValueError("journal summary partial count disagreement")
        if stats["rendering_truncated"]!=meta["counts"].get("source_rendering_truncated",0):
            raise ValueError("rendering truncated flags mismatch")
        by_batch.append({"packetFolder":packet.name,"journalFolder":judged.name,
                         "records":len(ids),"statistics":dict(stats)})
        total.update(stats)
    return {
        "status":"ASSISTANT_SINGLE_RATER_JOURNALS_VERIFIED_NOT_HUMAN_GOLD",
        "uniqueSourceTrainRecords":len(seen),
        "remainingOutOf170890":170890-len(seen),
        "total":dict(total),
        "sourceReviewReceipts":by_batch,
        "coveredSourceSplit":"train_only",
        "blindToOriginWeakLabels":True,
        "allExamplesHaveIndividualSemanticRationale":True,
        "independentSecondHumanReview":False,
        "humanGold":0,
        "trainableThreeHeadGold":0,
        "note":"Unreviewed corpus retains original splits and weak labels; the assistant journal is not an independent human benchmark.",
    }

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--packet",type=Path,action="append",required=True)
    p.add_argument("--review",type=Path,action="append",required=True)
    p.add_argument("--out-file",type=Path,required=True)
    args=p.parse_args()
    try:
        if len(args.packet)!=len(args.review):
            raise ValueError("each input packet needs exactly one review journal")
        if args.out_file.exists() or not args.out_file.parent.is_dir() or not args.out_file.resolve().is_relative_to(ROOT.resolve()):
            raise ValueError("audit must be a new output file under ignored staging")
        data=verify(list(zip(args.packet,args.review)))
        args.out_file.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        print(json.dumps({"status":data["status"],"reviewed":data["uniqueSourceTrainRecords"],
                          "remaining":data["remainingOutOf170890"],
                          "statistics":data["total"]},ensure_ascii=False))
        return 0
    except (ValueError,TypeError,KeyError,OSError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"blocked","reason":str(e)[:250]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
