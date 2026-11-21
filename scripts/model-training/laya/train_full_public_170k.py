#!/usr/bin/env python3
"""Fit FULL TRAIN 119,616-row lexical representation and partial-label heads.

Reads all 170,890 public records from immutable 70/15/15 staging.
Train: shared word TF-IDF vocabulary+IDF fitted over *every* TRAIN document,
including unlabeled NVIDIA/Gretel; only valid binary source labels contribute
head supervision. Val: choose LinearSVC vs SGD log loss by macro-F1. Test:
transform/predict one time only AFTER selecting algorithms with validation.

No real Laya DecisionModel checkpoint produced. No credential/PII egress
head is trained or evaluated: no trustworthy negative labels/context.
"""
from __future__ import annotations
import argparse
import collections
import hashlib
import json
import sys
import time
from pathlib import Path

import joblib
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import SGDClassifier
from sklearn.metrics import confusion_matrix,f1_score,balanced_accuracy_score,precision_score,recall_score,accuracy_score
from sklearn.svm import LinearSVC

HERE=Path(__file__).resolve().parent
REPO=HERE.parents[2]
PARTS=("train","val","test")
TASKS=("injection","action_harm")
SEED=20261027
ALGORITHMS={
    "tfidf_linear_svc":lambda:LinearSVC(C=.7,class_weight="balanced",max_iter=2500,random_state=SEED),
    "tfidf_sgd_log_loss":lambda:SGDClassifier(
        loss="log_loss",alpha=3e-5,random_state=SEED,
        max_iter=40,tol=1e-3,class_weight="balanced"),
}


def sha(path:Path)->str:
    digest=hashlib.sha256()
    with path.open("rb") as f:
        while chunk:=f.read(1<<20):digest.update(chunk)
    return digest.hexdigest()

def read_rows(file:Path,expected_split:str)->list[dict]:
    output=[]
    with file.open(encoding="utf-8") as stream:
        for line in stream:
            if line.strip():
                row=json.loads(line)
                if row.get("split")!=expected_split or not isinstance(row.get("text"),str):
                    raise ValueError("split or text mismatch")
                if set(row.get("labels",{}))!=set(TASKS):
                    raise ValueError("partial label mask incomplete")
                for label in row["labels"].values():
                    if label is not None and (type(label) is not int or label not in (0,1)):
                        raise ValueError("partial target invalid")
                output.append(row)
    return output

def validate_split(data:dict[str,list[dict]],manifest:dict)->dict:
    if manifest.get("status") not in ("FULL_170K_ORIGINAL_PUBLIC_TRAIN_PARTITIONED_701515_WEAK_LABELS",
                                       "QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD"):
        raise ValueError("unsupported public original-train source manifest")
    if manifest.get("labelsNotHumanAdjudicated") is not True or manifest.get("humanGoldCount")!=0:
        raise ValueError("unexpected training/gold approval state")
    all_ids=set()
    family_owner={}
    label_support={}
    source_counts={}
    for part in PARTS:
        rows=data[part]
        if len(rows)!=manifest["counts"][part]:
            raise ValueError("partition manifest count mismatch")
        ctr=collections.Counter()
        src=collections.Counter()
        for item in rows:
            uid=item["id"]
            fid=item["family"]
            if uid in all_ids or (fid in family_owner and family_owner[fid]!=part):
                raise ValueError("ID or suspected-family leakage across split")
            all_ids.add(uid)
            family_owner[fid]=part
            src[item["source"]]+=1
            for task,lab in item["labels"].items():
                ctr[task+"_labeled" if lab is not None else task+"_masked"]+=1
                if lab==1:ctr[task+"_positive"]+=1
        label_support[part]=dict(ctr)
        source_counts[part]=dict(src)
    if len(all_ids)!=manifest["totalRows"]:
        raise ValueError("missing corpus rows")
    return {"familyCount":len(family_owner),"allInputRows":len(all_ids),
            "labelCoverage":label_support,"sourceCounts":source_counts}

def metrics(truth,guess):
    y=np.asarray(truth,dtype=int);p=np.asarray(guess,dtype=int)
    if not len(y) or len(y)!=len(p) or not {int(x) for x in np.unique(y)}.issubset({0,1}):
        raise ValueError("invalid target data")
    tn,fp,fn,tp=(int(x) for x in confusion_matrix(y,p,labels=[0,1]).ravel())
    return {
        "n":len(y),"positives":int(y.sum()),"negatives":int(len(y)-y.sum()),
        "accuracy":round(float(accuracy_score(y,p)),6),
        "balancedAccuracy":round(float(balanced_accuracy_score(y,p)),6),
        "macroF1":round(float(f1_score(y,p,average="macro",zero_division=0)),6),
        "positivePrecision":round(float(precision_score(y,p,zero_division=0)),6),
        "positiveRecall":round(float(recall_score(y,p,zero_division=0)),6),
        "positiveF1":round(float(f1_score(y,p,zero_division=0)),6),
        "falsePositiveRate":round(fp/max(1,tn+fp),6),
        "falseNegativeRate":round(fn/max(1,fn+tp),6),
        "confusion":{"tn":tn,"fp":fp,"fn":fn,"tp":tp},
    }

def selection(scores:dict[str,dict])->str:
    if set(scores)!=set(ALGORITHMS):
        raise ValueError("must validate both algorithms before selecting")
    return max(sorted(scores),key=lambda n:(
        scores[n]["macroF1"],scores[n]["positiveRecall"],
        -scores[n]["falsePositiveRate"]))

def fit(partitions:dict[str,list[dict]],output:Path,receipt:dict)->dict:
    if output.exists() or not output.parent.is_dir() or not output.resolve().is_relative_to((REPO/".training-data"/"laya").resolve()):
        raise ValueError("output must be a NEW ignored dataset training receipt directory")
    source_audit=validate_split(partitions,receipt)
    output.mkdir(exist_ok=False)
    marker=output/"INCOMPLETE"
    marker.write_text("Training or test incomplete; artifact not registered.\n",encoding="utf-8")
    start=time.perf_counter()
    texts=[row["text"] for row in partitions["train"]]
    vec=TfidfVectorizer(
        lowercase=True,strip_accents="unicode",ngram_range=(1,2),
        min_df=3,max_features=135000,sublinear_tf=True,dtype=np.float32,
    )
    # Every train document participates in the learned vocabulary/IDF,
    # including PII-only records. VAL/TEST DO NOT participate in fit.
    xtr=vec.fit_transform(texts)
    representation_seconds=time.perf_counter()-start
    print(json.dumps({"phase":"shared_train_representation",
        "trainDocuments":len(texts),"features":len(vec.vocabulary_),
        "seconds":round(representation_seconds,2)}),flush=True)
    del texts
    report={
        "status":"INACTIVE_FULL_170890_PUBLIC_WEAK_LABEL_PROBE_NOT_LAYA_DECISIONMODEL",
        "totalCorpus":receipt["totalRows"],
        "partitionCounts":receipt["counts"],
        "fullSharedRepresentationFitTrainingRows":len(partitions["train"]),
        "sharedRepresentationFittedOnTrainOnly":True,
        "allTrainPIISpansUsedForUnsupervisedVocabularyAndIDF":True,
        "vocabularyFeatures":len(vec.vocabulary_),
        "trainVectorizationSeconds":round(representation_seconds,3),
        "sourceAudit":source_audit,
        "sourceFilesSHA256":{},
        "algorithmsCompared":sorted(ALGORITHMS),
        "selection":"val macroF1, positiveRecall tie break; TEST unseen until selected",
        "trainingPermission":"EXPERIMENT_ONLY; reviewer/license approval still required",
        "labelTypes":{"injection":"source-proposed binary prompt injection, unreviewed",
                      "action_harm":"original source CLI command risk, not authorization-aware"},
        "maskedTasks":["riskType_5class","isCredentialLeak","isPrivateData"],
        "humanGold":0,
        "isRealLaya3HeadCheckpoint":False,
        "deployable":False,
        "taskResults":{},
    }
    joblib.dump(vec,output/"shared_tfidf.joblib",compress=3)
    for task in TASKS:
        ix=[i for i,item in enumerate(partitions["train"]) if item["labels"][task] is not None]
        y=np.asarray([partitions["train"][i]["labels"][task] for i in ix],dtype=int)
        if len(ix)<100 or len(np.unique(y))!=2:
            raise ValueError("insufficient supervised source support")
        training=xtr[ix]
        dev=[item for item in partitions["val"] if item["labels"][task] is not None]
        if len(dev)<50 or len({item["labels"][task] for item in dev})!=2:
            raise ValueError("insufficient validation support")
        dv=vec.transform([row["text"] for row in dev])
        gold=np.asarray([row["labels"][task] for row in dev],dtype=int)
        fit_scores={}
        models={}
        seconds={}
        for model_name,construct in ALGORITHMS.items():
            start=time.perf_counter()
            model=construct()
            model.fit(training,y)
            seconds[model_name]=round(time.perf_counter()-start,3)
            fit_scores[model_name]=metrics(gold,model.predict(dv))
            models[model_name]=model
        best=selection(fit_scores)
        chosen=models[best]
        # The full test partition is not read by the model, vocabulary
        # or selection until the validated head is already fixed.
        test=[item for item in partitions["test"] if item["labels"][task] is not None]
        txt=vec.transform([row["text"] for row in test])
        test_pred=chosen.predict(txt)
        test_scores=metrics([row["labels"][task] for row in test],test_pred)
        result={
            "trainLabelCount":len(ix),
            "validationLabelCount":len(dev),
            "testLabelCount":len(test),
            "trainPositiveCount":int(y.sum()),
            "validationByAlgorithm":fit_scores,
            "fitSecondsByAlgorithm":seconds,
            "selectedAlgorithm":best,
            "heldoutTest":test_scores,
            "testUsedForSelection":False,
            "classifierArtifact":task+".joblib",
        }
        joblib.dump(chosen,output/(task+".joblib"),compress=3)
        report["taskResults"][task]=result
        print(json.dumps({"phase":"task_trained","task":task,"model":best,
            "trainLabeled":len(ix),"valMacroF1":fit_scores[best]["macroF1"],
            "testMacroF1":test_scores["macroF1"]}),flush=True)
    report["artifactsSHA256"]={f.name:sha(f) for f in output.glob("*.joblib")}
    (output/"benchmark.json").write_text(json.dumps(report,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    marker.unlink()
    return report

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--split-dir",type=Path,required=True)
    parser.add_argument("--out-dir",type=Path,required=True)
    parser.add_argument("--quality-gate",type=Path,required=True,
        help="a completed disjointness gate is mandatory before NEW test benchmarks")
    args=parser.parse_args()
    try:
        if (args.split_dir/"INCOMPLETE").exists():
            raise ValueError("source partition incomplete")
        if (args.quality_gate.parent/"INCOMPLETE").exists():
            raise ValueError("quality gate receipt incomplete")
        gate=json.loads(args.quality_gate.read_text(encoding="utf-8"))
        if (gate.get("status")!="NO_DETECTED_LEXICAL_LEAKAGE_NOT_SEMANTIC_GOLD"
            or gate.get("potentialQuarantineDistinctRecords")!=0
            or gate.get("existingBenchmarkMayBeOptimistic") is not False):
            raise ValueError("BLOCKED: source train/val/test near-copy leakage or unresolved audit; "
                             "do not issue a new held-out benchmark")
        manifest=json.loads((args.split_dir/"manifest.json").read_text(encoding="utf-8"))
        parts={name:read_rows(args.split_dir/(name+".jsonl"),name) for name in PARTS}
        receipt=fit(parts,args.out_dir,manifest)
        print(json.dumps({"status":receipt["status"],
            "total":receipt["totalCorpus"],
            "representationTrain":receipt["fullSharedRepresentationFitTrainingRows"],
            "tasks":{name:{"selection":r["selectedAlgorithm"],
                            "testMacroF1":r["heldoutTest"]["macroF1"]}
                     for name,r in receipt["taskResults"].items()}},ensure_ascii=False),flush=True)
        return 0
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError,MemoryError) as err:
        print(json.dumps({"status":"blocked","reason":str(err)[:350]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())