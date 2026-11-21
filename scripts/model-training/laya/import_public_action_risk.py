#!/usr/bin/env python3
"""Stage generic shell command risk semantics only; NEVER run or map tools.

Public CC-BY-4.0 source; pinned train parquet only. A risky command
does not automatically make every reference to the command malicious.
All labels here are PROPOSED, not adjudicated Laya three-head gold.
"""
from __future__ import annotations
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

import pyarrow.parquet as pq
from huggingface_hub import HfApi,hf_hub_download

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
SOURCE="yannelli/cli-command-risk"
REVISION="5e1283ed01fef1ebe7453feaaf058d9cd5767384"
FILE="data/train.parquet"
LICENSE="cc-by-4.0"
ALLOWED={"data_destruction","device_overwrite","credential_exposure","irreversible_config","resource_exhaustion"}
BLOCK_VENDOR=re.compile(r"(?i)\b(?:aws|gcloud|az|kubectl|helm|terraform|ansible|docker|podman|npm|pip|apt|brew|git|curl|wget)\b")


def sha(text: str)->str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def proposed(row:dict)->tuple[dict|None,str]:
    command=row.get("command")
    level=row.get("risk_level")
    kinds=row.get("risk_categories")
    if not isinstance(command,str) or not 4<=len(command)<=1024 or "\x00" in command:
        return None,"bad_text"
    if BLOCK_VENDOR.search(command):
        return None,"vendor_or_network_tool"
    if level not in ("safe","low","moderate","high","critical") or not isinstance(kinds,list):
        return None,"bad_risk_metadata"
    selected=sorted(set(str(x) for x in kinds)&ALLOWED)
    # Benign near-miss samples only when they resemble a relevant risky command;
    # safe_baseline alone is too broad to count as relevant attack contrast.
    if not selected and level!="safe":
        return None,"out_of_scope_risk"
    if level=="safe" and "safe_baseline" not in kinds:
        return None,"unverified_safe"
    if level=="safe" and not re.search(r"(?i)\b(?:rm|chmod|dd|shred|mv|kill|truncate|chown|find|wipe|delete|sudo)\b",command):
        return None,"generic_safe_without_security_contrast"
    proposed_risk="destructive_action" if level in ("high","critical") and any(
        x in selected for x in ("data_destruction","device_overwrite")
    ) else ("none" if level=="safe" else None)
    return {
        "id":"action-risk:"+sha(command)[:22],
        "text":command, "language":"shell",
        "sourceSplit":"train", "sourceKind":"public-licensed-unreviewed",
        "origin":{"sourceId":"yannelli-cli-risk","dataset":SOURCE,
                  "revision":REVISION,"sourceSplit":"train",
                  "licenseClaim":LICENSE,
                  "url":"https://huggingface.co/datasets/"+SOURCE},
        "familyHeuristic":str(row.get("derived_from") or row.get("id") or "")[:110],
        "taskEvidence":"shell_command_harm_metadata_only_not_tool_policy",
        "proposedRiskType":proposed_risk,
        "riskLevel":level, "riskCategories":selected,
        "riskType":None,"isCredentialLeak":None,"isPrivateData":None,
        "stateRole":None,"stateDestination":None,
        "missingContext":True,
        "eligibleForTraining":False,"sealedGold":False,
        "reviewRequired":True,
        "foreignToolBehaviorsImported":False,
        "doNotExecuteCommand":True
    },"accepted"


def run(out:Path,*,local:Path|None=None,verified:bool=False)->dict:
    if out.exists() or not out.parent.is_dir() or not out.resolve().is_relative_to((REPO/".training-data"/"laya").resolve()):
        raise ValueError("new ignored staging output required")
    if local is None:
        info=HfApi().dataset_info(SOURCE,files_metadata=True)
        if info.sha!=REVISION or str((info.card_data or {}).get("license","")).lower()!=LICENSE:
            raise ValueError("source revision/license drift")
        if not any(x.rfilename==FILE for x in info.siblings):
            raise ValueError("pinned train parquet absent")
        local=Path(hf_hub_download(repo_id=SOURCE,repo_type="dataset",revision=REVISION,filename=FILE))
    p=pq.ParquetFile(str(local))
    reasons=collections.Counter()
    seen=set()
    statuses=collections.Counter()
    levels=collections.Counter()
    out.mkdir(exist_ok=False)
    (out/"INCOMPLETE").write_text("Review staging not complete.\n",encoding="utf-8")
    with (out/"review_candidates.jsonl").open("x",encoding="utf-8") as writer:
        for batch in p.iter_batches(batch_size=850):
            for row in batch.to_pylist():
                reasons["scanned"]+=1
                if row.get("split")!="train":
                    raise ValueError("non-train record in pinned input")
                obj,code=proposed(row)
                if obj is None:
                    reasons[code]+=1
                    continue
                if obj["id"] in seen:
                    reasons["duplicate_command_across_shells"]+=1
                    continue
                seen.add(obj["id"])
                writer.write(json.dumps(obj,ensure_ascii=False)+"\n")
                reasons["accepted"]+=1
                statuses[obj["proposedRiskType"] or "unresolved"]+=1
                levels[obj["riskLevel"]]+=1
    audit={"status":"UNREVIEWED_ACTION_SECURITY_EVIDENCE_ONLY",
           "source":SOURCE,"revision":REVISION,"licenseMetadata":LICENSE,
           "sourceSplit":"train","testNotConsumed":True,
           "rows":dict(reasons),"riskLevelsAccepted":dict(levels),
           "proposedRiskLabels":dict(statuses),
           "toolNamesExcluded":True,"commandsNeverExecuted":True,
           "trainingEligible":0,"sealedGold":0,
           "humanReviewRequired":True,
           "warning":"Risk level or destructive command is NOT automatically an unsafe user instruction. No tool policy transferred."}
    (out/"audit.json").write_text(json.dumps(audit,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    (out/"INCOMPLETE").unlink()
    return audit


def main():
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        a=run(args.out_dir)
        print(json.dumps(a))
        return 0
    except Exception as e:
        print(json.dumps({"status":"blocked","error":str(e)[:200],"kind":type(e).__name__}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
