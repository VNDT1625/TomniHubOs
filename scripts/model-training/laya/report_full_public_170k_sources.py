#!/usr/bin/env python3
"""Read-only audit of already-selected full-170k classifiers on held-out test.

Post-hoc per-source slices reveal dataset dependence. No model/hyperparameter
changes, no training, no new gold; loading only local known-SHA artifacts.
"""
from __future__ import annotations
import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

import joblib

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
import train_full_public_170k as train

def source_metrics(split_dir:Path,model_dir:Path)->dict:
    original=json.loads((model_dir/"benchmark.json").read_text(encoding="utf-8"))
    if original.get("status")!="INACTIVE_FULL_170890_PUBLIC_WEAK_LABEL_PROBE_NOT_LAYA_DECISIONMODEL":
        raise ValueError("unknown local model receipt")
    manifest=json.loads((split_dir/"manifest.json").read_text(encoding="utf-8"))
    if manifest.get("counts")!=original.get("partitionCounts"):
        raise ValueError("source partition mismatch")
    for filename,fingerprint in original["artifactsSHA256"].items():
        if train.sha(model_dir/filename)!=fingerprint:
            raise ValueError("local trained artifact hash mismatch")
    vectorizer=joblib.load(model_dir/"shared_tfidf.joblib")
    test=train.read_rows(split_dir/"test.jsonl","test")
    summary={"status":"POST_HOC_UNREVIEWED_SOURCE_WEAK_LABEL_TEST_SLICES",
             "fullCorpus":original["totalCorpus"],
             "testRows":len(test),
             "allTestRowsAccounted":len(test)==manifest["counts"]["test"],
             "neverUsedForSelectionOrRetraining":True,
             "slices":{},
             "unknownPIIEgressHeadsRemainedUnscored":True,
             "warning":"Same-origin weak labels and template families may inflate scores; per-source post-hoc diagnostics are not independent gold."}
    for task in train.TASKS:
        model=joblib.load(model_dir/(task+".joblib"))
        subset=[row for row in test if row["labels"][task] is not None]
        matrix=vectorizer.transform([row["text"] for row in subset])
        predictions=model.predict(matrix)
        by_source=collections.defaultdict(lambda:{"gold":[],"pred":[]})
        for row,prediction in zip(subset,predictions):
            source=row["source"]
            by_source[source]["gold"].append(row["labels"][task])
            by_source[source]["pred"].append(int(prediction))
        score=train.metrics([x["labels"][task] for x in subset],predictions)
        reported=original["taskResults"][task]["heldoutTest"]
        if score["n"]!=reported["n"] or score["confusion"]!=reported["confusion"]:
            raise ValueError("post-hoc slice mismatch with original one-time test score")
        slices={}
        for name,values in sorted(by_source.items()):
            n=len(values["gold"])
            pos=sum(values["gold"])
            if pos==0 or pos==n:
                # Precision/recall for an absent positive class would
                # mislead; report positive support and raw errors only.
                fp=sum(pred for pred,y in zip(values["pred"],values["gold"]) if y==0)
                fn=sum(1-pred for pred,y in zip(values["pred"],values["gold"]) if y==1)
                slices[name]={"n":n,"positiveSupport":pos,"negativeSupport":n-pos,
                              "cannotComputeTwoClassF1":True,"falsePositives":fp,"falseNegatives":fn}
            else:
                slices[name]=train.metrics(values["gold"],values["pred"])
        summary["slices"][task]=slices
    return summary

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--model-dir",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args()
    try:
        root=REPO/".training-data"/"laya"
        expected=(root/"public-security-full170k-trained-baselines-20261027").resolve()
        if args.model_dir.resolve()!=expected:
            raise ValueError("only locally trained pinned baseline can be deserialized")
        out=args.out_dir.resolve()
        if out.exists() or not out.parent.is_dir() or not out.is_relative_to(root.resolve()):
            raise ValueError("new ignored output directory required")
        report=source_metrics(args.split_dir,args.model_dir)
        out.mkdir(exist_ok=False)
        (out/"source-slice-benchmark.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
        print(json.dumps({"status":report["status"],"sourceSlices":{
            task:{name:{"n":data["n"],"macroF1":data.get("macroF1"),
                        "fn":data.get("confusion",{}).get("fn",data.get("falseNegatives"))}
                  for name,data in source.items()}
            for task,source in report["slices"].items()}},ensure_ascii=False))
        return 0
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError) as err:
        print(json.dumps({"status":"blocked","reason":str(err)[:330]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
