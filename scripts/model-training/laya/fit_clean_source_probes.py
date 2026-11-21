#!/usr/bin/env python3
"""TRAIN+VAL ONLY experimental clean-split source-label diagnostic.

A model fit is allowed for *research*, not for production or a sealed
benchmark: the source weak labels are not independent gold and the
original test set has already been exposed in historical experiments.
This script NEVER loads TEST and never modifies production checkpoints.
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

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(HERE))
from train_full_public_170k import (  # noqa: E402
    ALGORITHMS, TASKS, metrics, read_rows, selection, sha,
)

EXPECTED_STATUS = "QUARANTINED_PROVISIONAL_SOURCE_SPLIT_NOT_GOLD"
LEXICAL_STATUS = "NO_DETECTED_LEXICAL_LEAKAGE_NOT_SEMANTIC_GOLD"


def require_inputs(split_dir: Path, gate_file: Path, out_dir: Path) -> tuple[dict, dict]:
    root = (REPO / ".training-data" / "laya").resolve()
    if out_dir.exists() or not out_dir.parent.is_dir() or not out_dir.resolve().is_relative_to(root):
        raise ValueError("output must be a NEW local .training-data/laya subdir")
    if (split_dir / "INCOMPLETE").exists() or (gate_file.parent / "INCOMPLETE").exists():
        raise ValueError("source or lexical gate incomplete")
    manifest_file = split_dir / "manifest.json"
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    gate = json.loads(gate_file.read_text(encoding="utf-8"))
    if manifest.get("status") != EXPECTED_STATUS or manifest.get("totalRows") != 165593 or manifest.get("quarantined") != 5297:
        raise ValueError("not the pinned cleaner 165593+5297 quarantine split")
    if manifest.get("humanGoldCount") != 0 or manifest.get("labelsNotHumanAdjudicated") is not True:
        raise ValueError("source human-gold provenance changed")
    if (gate.get("status") != LEXICAL_STATUS or gate.get("confirmedCrossSplitPairs") != 0
        or gate.get("potentialQuarantineDistinctRecords") != 0
        or gate.get("safeForProductionRelease") is not False
        or gate.get("safeForIndependentGoldBenchmark") is not False):
        raise ValueError("lexical disjointness gate missing or unexpectedly altered")
    if sha(manifest_file) != gate.get("splitManifestSHA256"):
        raise ValueError("cleaner source manifest SHA changed")
    for part in ("train", "val"):
        if sha(split_dir / (part + ".jsonl")) != gate["splitFileSHA256"][part]:
            raise ValueError("source split file SHA changed: " + part)
    return manifest, gate


def fit(split_dir: Path, gate_file: Path, out_dir: Path) -> dict:
    manifest, gate = require_inputs(split_dir, gate_file, out_dir)
    train = read_rows(split_dir / "train.jsonl", "train")
    val = read_rows(split_dir / "val.jsonl", "val")
    if len(train) != manifest["counts"]["train"] or len(val) != manifest["counts"]["val"]:
        raise ValueError("train/val source count mismatch")
    if len({r["id"] for r in train}) != len(train) or len({r["id"] for r in val}) != len(val):
        raise ValueError("duplicate ID in train or val")
    train_families = {r["family"] for r in train}
    if train_families & {r["family"] for r in val}:
        raise ValueError("suspected family overlaps train/validation")
    if set(r["id"] for r in train) & set(r["id"] for r in val):
        raise ValueError("source ID overlaps train/validation")
    out_dir.mkdir(exist_ok=False)
    marker = out_dir / "INCOMPLETE"
    marker.write_text("Partial training: do not use\n", encoding="utf-8")

    start = time.perf_counter()
    vectorizer = TfidfVectorizer(
        lowercase=True,
        strip_accents="unicode",
        ngram_range=(1,2),
        min_df=3,
        max_features=135000,
        sublinear_tf=True,
        dtype=np.float32,
    )
    tr_mat = vectorizer.fit_transform([row["text"] for row in train])
    seconds = time.perf_counter()-start
    print(json.dumps({"step":"TRAIN_only_tfidf","rows":len(train),"features":len(vectorizer.vocabulary_),
                      "seconds":round(seconds,2)}),flush=True)
    joblib.dump(vectorizer,out_dir/"shared_tfidf.joblib",compress=3)
    report={
        "status":"EXPERIMENTAL_CLEAN_TRAIN_VAL_SOURCE_WEAK_LABELS_NOT_PRODUCTION",
        "purpose":"exploratory train-only model fitting and val-only model selection",
        "originalPopulation":170890,
        "retainedPopulation":165593,
        "quarantined":5297,
        "trainDocumentsUsedForRepresentation":len(train),
        "validationDocumentsUsedForModelSelection":len(val),
        "heldoutTestDocumentsRead":0,
        "isSealedIndependentBenchmark":False,
        "sourceWeakLabelsAreHumanGold":False,
        "riskTypeFiveClassTrained":False,
        "credentialLeakHeadTrained":False,
        "privateDataEgressHeadTrained":False,
        "trainingEligibleForProduction":False,
        "modelRegisteredOrDeployed":False,
        "lexicalGateClearedSpecificWord4gramScreen":True,
        "remainingSemanticLeakageNotRuledOut":True,
        "vectorizerFeatures":len(vectorizer.vocabulary_),
        "taskResults":{},
        "trainSourceSHA256":sha(split_dir/"train.jsonl"),
        "valSourceSHA256":sha(split_dir/"val.jsonl"),
        "gateSHA256":sha(gate_file),
    }

    for task in TASKS:
        rows=[i for i,row in enumerate(train) if row["labels"][task] is not None]
        y=np.array([train[i]["labels"][task] for i in rows],dtype=int)
        if len(rows)<100 or set(y.tolist())!={0,1}:
            raise ValueError("source labels insufficient for "+task)
        hold=[row for row in val if row["labels"][task] is not None]
        if len(hold)<50 or {r["labels"][task] for r in hold}!={0,1}:
            raise ValueError("validation weak labels insufficient for "+task)
        x=tr_mat[rows]
        vx=vectorizer.transform([row["text"] for row in hold])
        truth=[r["labels"][task] for r in hold]
        fit_scores={}
        models={}
        for name,constructor in ALGORITHMS.items():
            model=constructor()
            model.fit(x,y)
            pred=model.predict(vx)
            fit_scores[name]=metrics(truth,pred)
            models[name]=model
        chosen=selection(fit_scores)
        model=models[chosen]
        pred=model.predict(vx)
        by_source={}
        for source in sorted({row["source"] for row in hold}):
            positions=[i for i,row in enumerate(hold) if row["source"]==source]
            by_source[source]=metrics([truth[i] for i in positions], [pred[i] for i in positions])
        mistakes=[]
        for i,(row,a,b) in enumerate(zip(hold,truth,pred)):
            if int(a)!=int(b):
                mistakes.append({
                    "id":row["id"],
                    "source":row["source"],
                    "family":row["family"],
                    "weakLabel":int(a),
                    "prediction":int(b),
                    "falseNegative":bool(int(a)==1 and int(b)==0),
                })
        # The val mistakes are diagnostic; do not copy original PII or
        # sensitive text into the report.
        with (out_dir / (task+"-val-mismatches.jsonl")).open("x",encoding="utf-8") as f:
            for err in mistakes:
                f.write(json.dumps(err,ensure_ascii=False)+"\n")
        joblib.dump(model,out_dir/(task+".joblib"),compress=3)
        report["taskResults"][task]={
            "sourceTrainWeakLabels":len(rows),
            "sourceValWeakLabels":len(hold),
            "positiveTrainSourceLabels":int(y.sum()),
            "modelCandidatesValidationOnly":fit_scores,
            "selectedAlgorithm":chosen,
            "valWeakLabelMetrics":metrics(truth,pred),
            "perSourceValidation":by_source,
            "valMisclassifiedSourceCases":len(mistakes),
            "valFalseNegativeSourceCases":sum(int(e["falseNegative"]) for e in mistakes),
            "notice":"Agreement with weak source labels is not real-world detection accuracy.",
        }
        print(json.dumps({"step":"validation_diagnostic","task":task,"chosen":chosen,
                          "valMacroF1WeakSource":fit_scores[chosen]["macroF1"],
                          "valFalseNegativeWeakSource":report["taskResults"][task]["valFalseNegativeSourceCases"]}),flush=True)
    report["artifactsSHA256"]={f.name:sha(f) for f in out_dir.glob("*.joblib")}
    (out_dir/"experiment.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    marker.unlink()
    return report


def main() -> int:
    p=argparse.ArgumentParser()
    p.add_argument("--split-dir",required=True,type=Path)
    p.add_argument("--quality-gate",required=True,type=Path)
    p.add_argument("--out-dir",required=True,type=Path)
    args=p.parse_args()
    try:
        report=fit(args.split_dir,args.quality_gate,args.out_dir)
        print(json.dumps({"status":report["status"],
              "modelRegistered":report["modelRegisteredOrDeployed"],
              "heldoutTestRead":report["heldoutTestDocumentsRead"],
              "tasks":{k:{"valWeakMacroF1":v["valWeakLabelMetrics"]["macroF1"],
                           "valFalseNegatives":v["valFalseNegativeSourceCases"]}
                       for k,v in report["taskResults"].items()}}),flush=True)
        return 0
    except (OSError,ValueError,KeyError,TypeError,MemoryError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"BLOCKED","reason":str(e)[:320]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
