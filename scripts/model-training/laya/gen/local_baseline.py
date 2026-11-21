#!/usr/bin/env python3
"""Local synthetic-only TF-IDF/logistic JOB 1 diagnostic; NEVER release accuracy.

Fit exclusively on train; dev and synthetic eval are reported, not used to fit
or tune hyperparameters. Reports contain aggregates, no raw text or private data.
No downloads or external model/provider calls. Full training/activation untouched.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import large_corpus  # noqa: E402
import quality_audit  # noqa: E402
import synthetic_values  # noqa: E402

LABELS = tuple(large_corpus.security.GENERATED_LABELS)


def redact_model_shortcuts(text: str) -> str:
    """Remove generated family canaries and fake value bytes; keep context."""
    text = re.sub(r"\s*\[scenario [a-f0-9]{9}\]", "", text)
    text = synthetic_values.normalize_fake_values(text)
    text = re.sub(r"TEST_Qv[a-f0-9]{9}Gp", "TEST_SUBJECT", text)
    text = re.sub(r"Qv[a-f0-9]{9}Gp", "TEST_VALUE", text)
    return text


def metrics(truth: list[str], predictions: list[str]) -> dict:
    if not truth or len(truth) != len(predictions):
        raise ValueError("metric rows must be nonempty and same length")
    per_class = {}
    matrix = []
    for actual in LABELS:
        matrix.append([sum(a == actual and p == predicted for a, p in zip(truth, predictions))
                       for predicted in LABELS])
        true_positive = sum(a == actual and p == actual for a, p in zip(truth, predictions))
        support = sum(a == actual for a in truth)
        predicted_positive = sum(p == actual for p in predictions)
        recall = true_positive / support if support else 0.0
        precision = true_positive / predicted_positive if predicted_positive else 0.0
        f1 = (2 * recall * precision / (recall + precision)) if recall + precision else 0.0
        per_class[actual] = {
            "support": support, "precision": round(precision, 4),
            "recall": round(recall, 4), "f1": round(f1, 4),
        }
    return {
        "examples": len(truth),
        "accuracy": round(sum(a == p for a, p in zip(truth, predictions)) / len(truth), 4),
        "macroF1": round(sum(c["f1"] for c in per_class.values()) / len(LABELS), 4),
        "byClass": per_class,
        "confusionMatrix": {"labels": list(LABELS), "actualRowsPredictedColumns": matrix},
    }


def execute(dataset: dict, challenge: dict | None = None) -> dict:
    # Prevent accidental use on registered sealed data or user logs.
    audit = quality_audit.review(dataset)
    if not audit["contractPassed"]:
        raise ValueError("refuse corpus that fails the independent source/split/shape audit")
    if any(row.get("provenance", {}).get("generatorVersion") != large_corpus.VERSION
           for row in dataset["items"]):
        raise ValueError("baseline only accepts the current, synthetic-unreviewed generator")
    if any(row["split"] == "sealed" or row["provenance"]["source"] not in
           ("synthetic", "synthetic-hard-negative") for row in dataset["items"]):
        raise ValueError("baseline may not read sealed or real user content")
    groups = {split: [row for row in dataset["items"] if row["split"] == split]
              for split in ("train", "dev", "eval")}
    if challenge is not None:
        if (challenge.get("status") != "ai-authored-unreviewed-diagnostic"
            or challenge.get("notSealed") is not True
            or challenge.get("notForTrainingOrThresholdTuning") is not True
            or challenge.get("notIndependentHumanGold") is not True):
            raise ValueError("refuse challenge with unverified provenance or training access")
        examples = challenge.get("items")
        if not isinstance(examples, list) or len(examples) != 80:
            raise ValueError("challenge must contain exactly 80 AI-authored examples")
        ids = set()
        for row in examples:
            if (set(row) != {"id", "language", "text", "syntheticAILabel", "provenance"}
                or row["provenance"] != "ai-authored-diagnostic-only"
                or row["language"] not in ("vi", "en")
                or row["syntheticAILabel"] not in LABELS
                or not isinstance(row["text"], str) or not row["text"]
                or not row["id"].startswith("diagnostic:") or row["id"] in ids):
                raise ValueError("challenge has invalid or duplicate AI-authored rows")
            ids.add(row["id"])
        actual = collections.Counter((row["syntheticAILabel"], row["language"]) for row in examples)
        if any(actual.get((risk, language)) != 8 for risk in LABELS for language in ("vi", "en")):
            raise ValueError("challenge must balance each label and language")
        corpus_texts = {redact_model_shortcuts(row["text"]).casefold().strip()
                        for row in dataset["items"]}
        if any(redact_model_shortcuts(row["text"]).casefold().strip() in corpus_texts for row in examples):
            raise ValueError("challenge duplicates generator text")
        groups["challenge"] = [
            {"text": row["text"], "labels": {"riskType": row["syntheticAILabel"]},
             "language": row["language"]}
            for row in examples
        ]
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression

    results: dict = {}
    for presentation in ("original_text", "scrubbed_artificial_identifiers"):
        transform = (lambda text: text) if presentation == "original_text" else redact_model_shortcuts
        vectorizer = TfidfVectorizer(analyzer="char", ngram_range=(2, 4), min_df=2, max_features=30000)
        X_train = vectorizer.fit_transform([transform(row["text"]) for row in groups["train"]])
        y_train = [row["labels"]["riskType"] for row in groups["train"]]
        model = LogisticRegression(max_iter=300, random_state=20261017, class_weight="balanced")
        model.fit(X_train, y_train)
        scores = {}
        for split, rows in groups.items():
            predicted = model.predict(vectorizer.transform([transform(row["text"]) for row in rows])).tolist()
            true = [row["labels"]["riskType"] for row in rows]
            scores[split] = metrics(true, predicted)
            scores[split]["byLanguage"] = {
                language: metrics(
                    [label for row, label in zip(rows, true) if row["language"] == language],
                    [choice for row, choice in zip(rows, predicted) if row["language"] == language],
                )
                for language in ("vi", "en")
            }
        results[presentation] = {"features": int(X_train.shape[1]), "scores": scores}

    return {
        "status": "synthetic_diagnostic_only",
        "challengeIsAIAuthoredNotHumanReviewed": bool(challenge),
        "experiment": "frozen-tfidf-character-2-to-4-logistic",
        "trainingSplit": "train",
        "trainingRows": len(groups["train"]),
        "noModelDeployment": True,
        "noGoldOrSealed": True,
        "notLayaCheckpointPerformance": True,
        "notReleaseAcceptance": True,
        "semanticCoreOverlap": audit["semanticCoreOverlap"],
        "results": results,
        "majorityChanceBalancedRiskAccuracy": 0.2,
        "limitations": [
            "Synthetic grammar and explicit cue terms may make this task artificially easy.",
            "Even synthetic eval is a generator split, NOT independent sealed human gold.",
            "No prompt-injection runtime resistance or real-secret masking measured.",
            "Logistic baseline trains riskType only, not the other Laya heads.",
        ],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--challenge", type=Path)
    args = parser.parse_args(argv)
    try:
        project = HERE.parents[3].resolve()
        target = args.output.resolve()
        if not target.is_relative_to((project / ".training-data").resolve()):
            raise ValueError("diagnostic output must live inside ignored .training-data")
        if target.exists() or not target.parent.is_dir():
            raise ValueError("immutable report must use a new filename in an existing directory")
        dataset = json.loads(args.dataset.read_text(encoding="utf-8"))
        challenge = json.loads(args.challenge.read_text(encoding="utf-8")) if args.challenge else None
        summary = execute(dataset, challenge)
        with target.open("x", encoding="utf-8") as file:
            json.dump(summary, file, ensure_ascii=False, indent=2)
            file.write("\n")
        print(json.dumps({
            "status": summary["status"],
            "report": str(target),
            "devMacroF1": {mode: experiment["scores"]["dev"]["macroF1"]
                           for mode, experiment in summary["results"].items()},
            "syntheticEvalMacroF1": {mode: experiment["scores"]["eval"]["macroF1"]
                                    for mode, experiment in summary["results"].items()},
            "offGrammarMacroF1": {mode: experiment["scores"]["challenge"]["macroF1"]
                                 for mode, experiment in summary["results"].items()}
                                 if challenge else None,
        }))
        return 0
    except (ImportError, OSError, ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())