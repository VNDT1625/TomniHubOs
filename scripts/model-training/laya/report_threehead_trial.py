#!/usr/bin/env python3
"""Summarize Laya three-head experiment receipts without exposing payloads."""
from __future__ import annotations
import argparse,json
from pathlib import Path
def main():
    a=argparse.ArgumentParser();a.add_argument("--receipt",type=Path,required=True)
    args=a.parse_args()
    data=json.loads(args.receipt.read_text(encoding="utf-8"))
    selected=data.get("metrics",{}).get("trials",[])
    out={"status":data.get("status"),"device":data.get("device"),
         "elapsedSeconds":data.get("elapsed_seconds"),
         "fixture":data.get("fixture"),
         "gpuMemory":data.get("gpu_memory"),"checkpoint":data.get("checkpoint") is not None,
         "trials":[]}
    for trial in selected:
        q=trial.get("metrics",{}).get("quality",{})
        by=q.get("by_question",{})
        chosen=trial.get("training",{})
        out["trials"].append({
            "passed":trial.get("passed"),
            "epochsCompleted":chosen.get("epochs_completed"),
            "bestDevEpoch":chosen.get("best_dev_epoch"),
            "trainableParameters":chosen.get("trainable_parameters"),
            "updates":chosen.get("optimizer_updates"),
            "riskAccuracy":q.get("risk_accuracy"),
            "threeHeadAccuracy":q.get("accuracy"),
            "jointSecurity":q.get("jointSecurity"),
            "riskClassRecalls":{k:{"support":v.get("support"),"recall":v.get("recall")}
                               for k,v in by.get("riskType",{}).get("labels",{}).items()},
            "binaryPositiveRecall":{k:by.get(k,{}).get("positive_metrics")
                                   for k in ("isCredentialLeak","isPrivateData")},
            "devHistory":chosen.get("dev_history"),
            "gate":trial.get("dev_quality_gate"),
        })
    print(json.dumps(out,ensure_ascii=False))
if __name__=="__main__":
    main()
