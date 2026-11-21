#!/usr/bin/env python3
"""Train INACTIVE weak-supervision security probe classifiers; benchmark heldout.

This is NOT Laya three-head DecisionModel training. Public *source-proposed*
labels exist for prompt injection and shell action risk ONLY. Other heads
(credential/PII egress) have no complete positive/negative trusted labels.
No autoactivation or production model update is permitted.

Algorithm comparison on validation ONLY: TF-IDF + SGD-logistic vs LinearSVC.
Report and save TEST once after selection. 70/15/15 scenario-family split
must have been produced by split_public_proxy_701515.py.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path
from typing import Any
import joblib
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import SGDClassifier
from sklearn.metrics import (accuracy_score, balanced_accuracy_score,
    confusion_matrix, f1_score, precision_score, recall_score)
from sklearn.svm import LinearSVC
from sklearn.pipeline import Pipeline

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
sys.path.insert(0,str(HERE))
from audit_security_families import corpus_rows  # noqa:E402
TASKS=("injection","action_harm")
SEED=20261026
ALGORITHMS={
    "tfidf_sgd_log_loss":lambda:SGDClassifier(loss="log_loss",alpha=3e-5,
        max_iter=35,tol=1e-3,class_weight="balanced",random_state=SEED),
    "tfidf_linear_svc":lambda:LinearSVC(C=.7,dual="auto",class_weight="balanced",
        max_iter=2500,random_state=SEED),
}

def source_hash(path:Path)->str:
    h=hashlib.sha256()
    with path.open("rb") as handle:
        while data:=handle.read(1024*1024):
            h.update(data)
    return h.hexdigest()

def load_inputs(split_dir:Path,main:Path,credential:Path)->tuple[dict[str,list[tuple[str,int]]],dict]:
    receipt=json.loads((split_dir/"receipt.json").read_text(encoding="utf-8"))
    if receipt.get("status")!="UNREVIEWED_UPSTREAM_LABELS_GROUPED_HOLDOUT_NOT_GOLD" or receipt.get("goldCount")!=0:
        raise ValueError("not a public upstream-proxy-only split")
    if (split_dir/"INCOMPLETE").exists():
        raise ValueError("incomplete split")
    assignments={}
    groups={}
    with (split_dir/"split.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            item=json.loads(line)
            uid=item.get("id")
            if uid in assignments or item.get("split") not in ("train","val","test","quarantine"):
                raise ValueError("invalid split ID or partition")
            family=item.get("family")
            role=item["split"]
            if family in groups and groups[family]!=role:
                raise ValueError("same suspected family split across train/val/test")
            groups[family]=role
            task=item.get("proxyTask")
            label=item.get("proxyLabel")
            if task is not None and (task not in TASKS or type(label) is not int or label not in (0,1)):
                raise ValueError("unsupported proxy target")
            if task is None and label is not None:
                raise ValueError("unlabeled source must remain unlabeled")
            assignments[uid]=item
    if len(assignments)!=sum(receipt["counts"].values()):
        raise ValueError("split receipt count mismatch")
    # Pair only already-blind public candidate text with verified split IDs.
    pairs={task:{x:[] for x in ("train","val","test")} for task in TASKS}
    n=0
    for row in corpus_rows(main,credential):
        n+=1
        info=assignments.get(row["id"])
        if info is None or info["source"]!=row["source"]:
            raise ValueError("text not aligned with original source")
        kind=info["proxyTask"]
        if kind is not None and info["split"]!="quarantine":
            pairs[kind][info["split"]].append((row["text"],info["proxyLabel"]))
    if n!=len(assignments):
        raise ValueError("missing input IDs")
    receipt["splitSHA256"]=source_hash(split_dir/"split.jsonl")
    for task in TASKS:
        for part in ("train","val","test"):
            if len(pairs[task][part])<50 or len({y for _,y in pairs[task][part]})!=2:
                raise ValueError("proxy classification split has inadequate two-class support")
    return pairs,receipt

def vectorizer()->TfidfVectorizer:
    # Lexical vocabulary only fitted on train; word features are efficient on
    # shared desktops and yield an interpretable CPU baseline.
    return TfidfVectorizer(ngram_range=(1,2),sublinear_tf=True,
        strip_accents="unicode",min_df=2,max_features=110000,
        dtype=np.float32)

def metrics(y_true:np.ndarray,y_pred:np.ndarray)->dict[str,Any]:
    truth=np.asarray(y_true,dtype=int)
    pred=np.asarray(y_pred,dtype=int)
    if len(truth)!=len(pred) or not set(np.unique(truth)).issubset({0,1}) or not set(np.unique(pred)).issubset({0,1}):
        raise ValueError("invalid benchmark binary arrays")
    cm=confusion_matrix(truth,pred,labels=[0,1])
    tn,fp,fn,tp=(int(x) for x in cm.ravel())
    return {
        "examples":int(len(truth)),"positiveSupport":int(truth.sum()),
        "negativeSupport":int(len(truth)-truth.sum()),
        "accuracy":round(float(accuracy_score(truth,pred)),6),
        "balancedAccuracy":round(float(balanced_accuracy_score(truth,pred)),6),
        "macroF1":round(float(f1_score(truth,pred,average="macro",zero_division=0)),6),
        "positivePrecision":round(float(precision_score(truth,pred,zero_division=0)),6),
        "positiveRecall":round(float(recall_score(truth,pred,zero_division=0)),6),
        "positiveF1":round(float(f1_score(truth,pred,zero_division=0)),6),
        "falsePositiveRate":round(fp/max(1,tn+fp),6),
        "falseNegativeRate":round(fn/max(1,tp+fn),6),
        "confusionMatrix":{"tn":tn,"fp":fp,"fn":fn,"tp":tp},
    }

def choose(val_scores:dict[str,dict])->str:
    if set(val_scores)!=set(ALGORITHMS):
        raise ValueError("both algorithms must be measured on validation")
    # Positive recall tie-break after macro-F1 avoids silently rewarding
    # a model which misses more risky examples.
    return max(sorted(val_scores),key=lambda name:(
        val_scores[name]["macroF1"],val_scores[name]["positiveRecall"],
        -val_scores[name]["falsePositiveRate"],
    ))

def train_one(task:str,rows:dict[str,list[tuple[str,int]]],output:Path)->dict:
    if task not in TASKS:
        raise ValueError("unsupported task")
    tr,dev,test=(rows[key] for key in ("train","val","test"))
    x_train,y_train=zip(*tr)
    x_val,y_val=zip(*dev)
    x_test,y_test=zip(*test)
    y_train=np.asarray(y_train,dtype=int)
    y_val=np.asarray(y_val,dtype=int)
    y_test=np.asarray(y_test,dtype=int)
    start=time.perf_counter()
    vec=vectorizer()
    xtr=vec.fit_transform(x_train)
    xdev=vec.transform(x_val)
    features=float(time.perf_counter()-start)
    results={}
    timings={}
    candidates={}
    for name,construct in ALGORITHMS.items():
        estimator=construct()
        t0=time.perf_counter()
        estimator.fit(xtr,y_train)
        train_time=time.perf_counter()-t0
        t0=time.perf_counter()
        pred=estimator.predict(xdev)
        inference=time.perf_counter()-t0
        results[name]=metrics(y_val,pred)
        timings[name]={"fitSeconds":round(train_time,4),
                       "validationPredictMillisPerExample":round(inference*1000/len(x_val),6)}
        candidates[name]=estimator
    selected=choose(results)
    classifier=candidates[selected]
    # Test transformed/predicted ONCE only after validation selection.
    t0=time.perf_counter()
    xtest=vec.transform(x_test)
    test_prediction=classifier.predict(xtest)
    test_latency=(time.perf_counter()-t0)*1000/len(x_test)
    evaluated=metrics(y_test,test_prediction)
    pipeline=Pipeline([("tfidf",vec),("classifier",classifier)])
    path=output/(task+".joblib")
    joblib.dump(pipeline,path,compress=3)
    return {
        "task":task,"originalLabelSemantics":"upstream_binary_prompt_injection" if task=="injection"
            else "source_command_destructive_risk_proxy_not_authorization_aware",
        "modelType":"TF-IDF word 1-2 ngrams + linear binary classifier",
        "algorithmsCompared":sorted(ALGORITHMS),
        "trainRows":len(x_train),"validationRows":len(x_val),"testRows":len(x_test),
        "vocabularyFeatures":int(len(vec.vocabulary_)),
        "vectorizerFitOnTrainOnly":True,
        "featureFitSeconds":round(features,3),
        "validationSelectionMetric":"macroF1 then positiveRecall then lower falsePositiveRate",
        "validationByAlgorithm":results,
        "timingByAlgorithm":timings,
        "selectedAlgorithm":selected,
        "selectedValidation":results[selected],
        "heldOutTest":evaluated,
        "heldOutTestTransformAndPredictMillisPerExample":round(test_latency,4),
        "inactiveModelArtifact":path.name,"modelSHA256":source_hash(path),
    }

def main(argv=None)->int:
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",type=Path,required=True)
    p.add_argument("--main-stage",type=Path,required=True)
    p.add_argument("--credential-stage",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    args=p.parse_args(argv)
    try:
        out=args.out_dir.resolve()
        if out.exists() or not out.parent.is_dir() or not out.is_relative_to((REPO/".training-data"/"laya").resolve()):
            raise ValueError("training output must be NEW, under ignored .training-data/laya")
        pairs,provenance=load_inputs(args.split_dir,args.main_stage,args.credential_stage)
        out.mkdir(exist_ok=False)
        marker=out/"INCOMPLETE"
        marker.write_text("training incomplete; NEVER register model as production\n",encoding="utf-8")
        report={
            "status":"INACTIVE_PUBLIC_WEAK_LABEL_PROBE_NOT_LAYA_THREE_HEAD",
            "partitionCounts":provenance["counts"],
            "splitSHA256":provenance["splitSHA256"],
            "seed":SEED,
            "labelsAreOriginalUnreviewedSourceProposals":True,
            "independentHumanGoldCount":0,
            "neverPromotedToLaya":True,
            "supervisedTasks":list(TASKS),
            "untrainedLayaHeads":["riskType_multiclass","isCredentialLeak","isPrivateData"],
            "testsUsedToSelectModel":False,
            "evaluations":{},
        }
        for task in TASKS:
            report["evaluations"][task]=train_one(task,pairs[task],out)
            print(json.dumps({"stage":"task_done","task":task,"selected":report["evaluations"][task]["selectedAlgorithm"],
                "validationMacroF1":report["evaluations"][task]["selectedValidation"]["macroF1"],
                "testMacroF1":report["evaluations"][task]["heldOutTest"]["macroF1"]}),flush=True)
        (out/"benchmark.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        marker.unlink()
        print(json.dumps({"status":report["status"],"benchmark":str(out/"benchmark.json"),
                          "partitions":report["partitionCounts"]}))
        return 0
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError,RuntimeError) as ex:
        print(json.dumps({"status":"blocked","reason":str(ex)[:280]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
