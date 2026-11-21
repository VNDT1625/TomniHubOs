#!/usr/bin/env python3
"""Exploratory source shift diagnostic for unreviewed prompt-injection labels.

Train on other public-source TRAIN partitions only, test exclusively on
the named held-out source's 15% TEST partition. Chosen linear SVM is
FIXED (no tuning on these results). This is NOT independent human gold.
"""
from __future__ import annotations
import argparse
import collections
import json
import sys
from pathlib import Path
import numpy as np
from sklearn.svm import LinearSVC

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
from audit_security_families import corpus_rows  # noqa:E402
from train_public_proxy_benchmark import metrics,vectorizer,source_hash,SEED  # noqa:E402

SOURCES=("mirzaakhi","wambosec","neuralchemy","deepset")
TASK="injection"
STATUS="EXPLORATORY_ORIGINAL_SOURCE_SHIFT_WEAK_LABELS_NOT_GOLD"

def audit(split_dir:Path,main:Path,credential:Path,heldouts:tuple[str,...]=SOURCES)->dict:
    items={}
    split_receipt=json.loads((split_dir/"receipt.json").read_text(encoding="utf-8"))
    if split_receipt.get("status")!="UNREVIEWED_UPSTREAM_LABELS_GROUPED_HOLDOUT_NOT_GOLD":
        raise ValueError("unexpected source split")
    with (split_dir/"split.jsonl").open(encoding="utf-8") as f:
        for line in f:
            row=json.loads(line)
            if row["id"] in items:raise ValueError("duplicate case ID")
            items[row["id"]]=row
    texts=[]
    for row in corpus_rows(main,credential):
        assigned=items.get(row["id"])
        if assigned is None or assigned["source"]!=row["source"]:
            raise ValueError("mismatched source record")
        if assigned["proxyTask"]==TASK and assigned["split"] in ("train","val","test"):
            texts.append({"text":row["text"],"label":assigned["proxyLabel"],
                          "source":assigned["source"],"split":assigned["split"],
                          "family":assigned["family"]})
    outputs={}
    for heldout in heldouts:
        if heldout not in SOURCES:
            raise ValueError("invalid heldout")
        tr=[x for x in texts if x["split"]=="train" and x["source"]!=heldout]
        # Test is restricted to the chosen heldout SOURCE's TEST partition.
        test=[x for x in texts if x["split"]=="test" and x["source"]==heldout]
        if len(tr)<50 or len(test)<30 or len({x["label"] for x in tr})!=2 or len({x["label"] for x in test})!=2:
            outputs[heldout]={"status":"insufficient_both_classes","trainCount":len(tr),"testCount":len(test)}
            continue
        train_families={x["family"] for x in tr}
        if train_families & {x["family"] for x in test}:
            raise ValueError("source heldout shares suspected family with training")
        vector=vectorizer()
        train_matrix=vector.fit_transform([x["text"] for x in tr])
        clf=LinearSVC(C=.7,dual="auto",class_weight="balanced",max_iter=2500,random_state=SEED)
        clf.fit(train_matrix,np.array([x["label"] for x in tr]))
        test_pred=clf.predict(vector.transform([x["text"] for x in test]))
        outputs[heldout]={
            "status":"unreviewed_source_shift_diagnostic",
            "model":"TFIDF word 1-2 + fixed LinearSVC C=0.7",
            "excludedSourceFromTraining":heldout,
            "trainCount":len(tr),
            "testCount":len(test),
            "trainSourceCounts":dict(collections.Counter(x["source"] for x in tr)),
            "target":metrics(np.array([x["label"] for x in test]),test_pred),
        }
    return {
        "status":STATUS,
        "sourceFixedBeforeEvaluation":list(heldouts),
        "testPartition":"original_source_train_subset_newly_grouped_15pct_test",
                "modelSelectionNoHeldoutSourceData":False,
        "reason":"LinearSVC was previously chosen on mixed-source validation; this is a post-hoc stress diagnostic, not a blind source-heldout model-selection protocol.",
        "labelStatus":"unreviewed_public_source_proposal",
        "separateGoldCases":0,
        "weakSourceShiftOnlyNotProductionBenchmark":True,
        "caveat":"Sources can share templates and benchmark design was exploratory after initial 70/15/15 benchmark.",
        "results":outputs,
    }

def main()->int:
    ap=argparse.ArgumentParser()
    ap.add_argument("--split-dir",type=Path,required=True)
    ap.add_argument("--main-stage",type=Path,required=True)
    ap.add_argument("--credential-stage",type=Path,required=True)
    ap.add_argument("--out-dir",type=Path,required=True)
    args=ap.parse_args()
    try:
        out=args.out_dir.resolve()
        if out.exists() or not out.parent.is_dir() or not out.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("new ignored diagnostic output directory required")
        report=audit(args.split_dir,args.main_stage,args.credential_stage)
        out.mkdir(exist_ok=False)
        (out/"source-shift-benchmark.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        print(json.dumps({"status":report["status"],"results":{
            k:{"train":v.get("trainCount"),"test":v.get("testCount"),
               "macroF1":v.get("target",{}).get("macroF1"),
               "recall":v.get("target",{}).get("positiveRecall")}
            for k,v in report["results"].items()}},ensure_ascii=False))
        return 0
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"blocked","reason":str(exc)[:240]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
