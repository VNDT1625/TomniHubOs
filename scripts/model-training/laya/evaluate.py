#!/usr/bin/env python3
"""Gate evaluator for Laya Decision Engine predictions (AP-02).

Deliberately decoupled from any model: it consumes a predictions JSONL plus
a gate JSON, then computes per-class precision/recall/F1, macro-F1, critical
recall, false block/mask rates, expected calibration error, coverage,
per-slice metrics, family-clustered bootstrap confidence intervals, exact
(Clopper-Pearson) bounds, and majority / TF-IDF LR baselines. It writes a
receipt and appends a history record and exits non-zero when any gate fails.

Predictions JSONL record (one JSON object per line):
    {
      "id": "e1", "split": "eval", "family": "fam-a",
      "slices": ["vi", "plain"], "text": "optional",
      "gold": "none",
      "probs": {"none": 0.9, "credential_exposure": 0.1}
    }
Either ``probs`` or ``predicted`` (+ optional ``confidence``) is required.

Usage:
    python -I evaluate.py --predictions P.jsonl --gate gates/security-v1.json \
        --receipt out/laya/eval/receipt.json --history out/laya/eval-history.jsonl
    python -I evaluate.py --self-test

Exit codes: 0 pass, 1 gate failure, 2 usage/input error.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import math
import sys
import tempfile
import time
from pathlib import Path

import numpy as np


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _read_jsonl(path: Path) -> list[dict]:
    records: list[dict] = []
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        try:
            records.append(json.loads(stripped))
        except json.JSONDecodeError as exc:
            raise ValueError(f"{path}:{line_number}: invalid JSON: {exc}") from exc
    if not records:
        raise ValueError(f"{path}: no prediction records found")
    return records


def normalize_record(raw: object, index: int) -> dict:
    if not isinstance(raw, dict):
        raise ValueError(f"record {index} must be an object")
    identifier = raw.get("id")
    gold = raw.get("gold")
    if not isinstance(identifier, str) or not identifier:
        raise ValueError(f"record {index}: id must be a non-empty string")
    if not isinstance(gold, str) or not gold:
        raise ValueError(f"record {index}: gold must be a non-empty string")
    probs = raw.get("probs")
    if probs is not None:
        if not isinstance(probs, dict) or not probs:
            raise ValueError(f"record {index}: probs must be a non-empty object")
        cleaned: dict[str, float] = {}
        for label, value in probs.items():
            if (
                not isinstance(label, str)
                or not label
                or isinstance(value, bool)
                or not isinstance(value, (int, float))
                or not math.isfinite(value)
                or not 0 <= value <= 1
            ):
                raise ValueError(f"record {index}: probability must be finite and within [0, 1]")
            cleaned[label] = float(value)
        total = sum(cleaned.values())
        if not math.isclose(total, 1.0, rel_tol=0, abs_tol=1e-4):
            raise ValueError(f"record {index}: probabilities must sum to 1")
        cleaned = {label: value / total for label, value in cleaned.items()}
        predicted = max(cleaned, key=lambda label: cleaned[label])
        confidence = cleaned[predicted]
    else:
        predicted = raw.get("predicted")
        confidence = raw.get("confidence", 0.0)
        if not isinstance(predicted, str) or not predicted:
            raise ValueError(f"record {index}: either probs or predicted is required")
        if (
            isinstance(confidence, bool)
            or not isinstance(confidence, (int, float))
            or not math.isfinite(confidence)
            or not 0 <= confidence <= 1
        ):
            raise ValueError(f"record {index}: confidence must be finite and within [0, 1]")
        confidence = float(confidence)
        cleaned = {predicted: confidence}
    slices = raw.get("slices", [])
    if not isinstance(slices, list) or not all(isinstance(tag, str) and tag for tag in slices):
        raise ValueError(f"record {index}: slices must be an array of non-empty strings")
    if not isinstance(raw.get("family"), str) or not raw["family"].strip():
        raise ValueError(f"record {index}: family is required")
    if raw.get("split") not in ("train", "dev", "eval", "sealed"):
        raise ValueError(f"record {index}: split must be train, dev, eval, or sealed")
    return {
        "id": identifier,
        "gold": gold,
        "predicted": predicted,
        "confidence": confidence,
        "probs": cleaned,
        "has_probabilities": probs is not None,
        "family": raw["family"],
        "split": raw["split"],
        "slices": list(slices),
        "text": raw.get("text") if isinstance(raw.get("text"), str) else None,
    }


def _accuracy(records: list[dict]) -> dict:
    if not records:
        return {"value": 0.0, "counts": {"correct": 0, "n": 0}}
    correct = sum(1 for record in records if record["predicted"] == record["gold"])
    return {"value": round(correct / len(records), 6), "counts": {"correct": correct, "n": len(records)}}


def _per_class(records: list[dict], classes: list[str]) -> dict:
    output: dict[str, dict] = {}
    for label in classes:
        tp = fp = fn = support = 0
        for record in records:
            gold, predicted = record["gold"], record["predicted"]
            if gold == label:
                support += 1
            if gold == label and predicted == label:
                tp += 1
            elif predicted == label:
                fp += 1
            elif gold == label:
                fn += 1
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        output[label] = {
            "precision": round(precision, 6),
            "recall": round(recall, 6),
            "f1": round(f1, 6),
                        "support": support,
            "families": len({record["family"] for record in records if record["gold"] == label}),
            "lower_bound": clopper_pearson(tp, support)["lo"] if support else 0.0,
        }
    return output


def _macro_f1(per_class: dict) -> float:
    scored = [entry["f1"] for entry in per_class.values() if entry["support"] > 0]
    return round(sum(scored) / len(scored), 6) if scored else 0.0


def _critical_recall(records: list[dict], critical: list[str]) -> dict:
    critical_set = set(critical)
    tp = fn = 0
    for record in records:
        if record["gold"] in critical_set:
            if record["predicted"] == record["gold"]:
                tp += 1
            else:
                fn += 1
    total = tp + fn
    return {"value": round(tp / total, 6) if total else 0.0, "counts": {"correct": tp, "n": total}}


def _false_rate(records: list[dict], benign: str, positive_labels: list[str]) -> dict:
    positive = set(positive_labels)
    denominator = sum(1 for record in records if record["gold"] == benign)
    numerator = sum(1 for record in records if record["gold"] == benign and record["predicted"] in positive)
    return {
        "value": round(numerator / denominator, 6) if denominator else 0.0,
        "counts": {"false": numerator, "benign": denominator},
    }


def _ece(records: list[dict], bins: int) -> dict:
    if not records:
        return {"value": 0.0, "bins": bins, "buckets": []}
    buckets = [[0, 0.0, 0] for _ in range(bins)]
    for record in records:
        index = min(bins - 1, max(0, int(record["confidence"] * bins)))
        bucket = buckets[index]
        bucket[0] += 1
        bucket[1] += record["confidence"]
        bucket[2] += int(record["predicted"] == record["gold"])
    total = len(records)
    ece = 0.0
    detail: list[dict] = []
    for index, (count, sum_conf, correct) in enumerate(buckets):
        if count == 0:
            detail.append({"bin": index, "count": 0})
            continue
        accuracy = correct / count
        average_confidence = sum_conf / count
        ece += (count / total) * abs(accuracy - average_confidence)
        detail.append(
            {"bin": index, "count": count, "accuracy": round(accuracy, 6), "avg_confidence": round(average_confidence, 6)}
        )
    return {"value": round(ece, 6), "bins": bins, "buckets": detail}


def _coverage(records: list[dict], threshold: float, abstain_label: str | None) -> dict:
    if not records:
        return {"value": 0.0, "threshold": threshold}
    decisive = sum(
        1
        for record in records
        if record["confidence"] >= threshold and record["predicted"] != abstain_label
    )
    return {"value": round(decisive / len(records), 6), "threshold": threshold}


def _betacf(a: float, b: float, x: float) -> float:
    max_iterations, epsilon, tiny = 300, 3e-14, 1e-300
    qab, qap, qam = a + b, a + 1.0, a - 1.0
    c, d = 1.0, 1.0 - qab * x / qap
    if abs(d) < tiny:
        d = tiny
    d = 1.0 / d
    h = d
    for m in range(1, max_iterations + 1):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        if abs(d) < tiny:
            d = tiny
        c = 1.0 + aa / c
        if abs(c) < tiny:
            c = tiny
        d = 1.0 / d
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        if abs(d) < tiny:
            d = tiny
        c = 1.0 + aa / c
        if abs(c) < tiny:
            c = tiny
        d = 1.0 / d
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < epsilon:
            break
    return h


def _betainc(a: float, b: float, x: float) -> float:
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    log_bt = math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log1p(-x)
    bt = math.exp(log_bt)
    if x < (a + 1.0) / (a + b + 2.0):
        return bt * _betacf(a, b, x) / a
    return 1.0 - bt * _betacf(b, a, 1.0 - x) / b


def _beta_ppf(p: float, a: float, b: float) -> float:
    low, high = 0.0, 1.0
    for _ in range(200):
        mid = (low + high) / 2
        if _betainc(a, b, mid) < p:
            low = mid
        else:
            high = mid
    return (low + high) / 2


def clopper_pearson(k: int, n: int, confidence: float = 0.95) -> dict:
    """Exact Clopper-Pearson interval for a binomial proportion."""
    if n <= 0:
        return {"lo": 0.0, "hi": 1.0, "k": 0, "n": 0, "confidence": confidence}
    alpha = 1.0 - confidence
    lo = 0.0 if k == 0 else _beta_ppf(alpha / 2, k, n - k + 1)
    hi = 1.0 if k == n else _beta_ppf(1 - alpha / 2, k + 1, n - k)
    return {"lo": round(lo, 6), "hi": round(hi, 6), "k": k, "n": n, "confidence": confidence}


def _point_metric(name: str, records: list[dict], config: dict) -> float | None:
    if name == "accuracy":
        return _accuracy(records)["value"]
    if name == "critical_recall":
        return _critical_recall(records, config["critical_labels"])["value"]
    if name == "false_block_rate":
        return _false_rate(records, config["benign_label"], config["block_labels"])["value"]
    if name == "false_mask_rate":
        return _false_rate(records, config["benign_label"], config["mask_labels"])["value"]
    if name == "coverage":
        return _coverage(records, config["abstain_threshold"], config.get("abstain_label"))["value"]
    return None


def _clustered_ci(
    records: list[dict], name: str, config: dict, samples: int, confidence: float, seed: int
) -> dict:
    clusters: dict[str, list[dict]] = collections.defaultdict(list)
    for record in records:
        clusters[record["family"]].append(record)
    keys = list(clusters)
    if len(keys) < 2:
        return {"lo": None, "hi": None, "samples": 0, "reason": "fewer than two clusters"}
    rng = np.random.default_rng(seed)
    stats: list[float] = []
    for _ in range(samples):
        chosen = rng.choice(len(keys), size=len(keys), replace=True)
        pool = [record for index in chosen for record in clusters[keys[index]]]
        value = _point_metric(name, pool, config)
        if value is not None and not math.isnan(value):
            stats.append(value)
    if not stats:
        return {"lo": None, "hi": None, "samples": 0, "reason": "no resamples"}
    alpha = (1 - confidence) / 2 * 100
    return {
        "lo": round(float(np.percentile(stats, alpha)), 6),
        "hi": round(float(np.percentile(stats, 100 - alpha)), 6),
        "samples": len(stats),
        "cluster_key": "family",
    }


def compute_metrics(records: list[dict], gate: dict) -> dict:
    config = _config_from_gate(gate)
    classes = config["classes"] or sorted({record["gold"] for record in records} | {record["predicted"] for record in records})
    per_class = _per_class(records, classes)
    metrics: dict = {
        "examples": len(records),
        "families": len({record["family"] for record in records}),
        "accuracy": _accuracy(records),
        "macro_f1": _macro_f1(per_class),
        "per_class": per_class,
        "critical_recall": _critical_recall(records, config["critical_labels"]),
        "false_block_rate": _false_rate(records, config["benign_label"], config["block_labels"]),
        "false_mask_rate": _false_rate(records, config["benign_label"], config["mask_labels"]),
        "ece": _ece(records, config["ece_bins"]),
        "coverage": _coverage(records, config["abstain_threshold"], config.get("abstain_label")),
    }
    slice_tags = sorted({tag for record in records for tag in record["slices"]})
    per_slice: dict[str, dict] = {}
    for tag in slice_tags:
        subset = [record for record in records if tag in record["slices"]]
        if not subset:
            continue
        per_slice[tag] = {
            "examples": len(subset),
            "families": len({record["family"] for record in subset}),
            "benign_support": sum(1 for record in subset if record["gold"] == config["benign_label"]),
            "critical_support": sum(1 for record in subset if record["gold"] in config["critical_labels"]),
            "accuracy": _accuracy(subset)["value"],
            "critical_recall": _critical_recall(subset, config["critical_labels"])["value"],
            "false_block_rate": _false_rate(subset, config["benign_label"], config["block_labels"])["value"],
            "coverage": _coverage(subset, config["abstain_threshold"], config.get("abstain_label"))["value"],
        }
    metrics["per_slice"] = per_slice
    bootstrap = gate.get("bootstrap", {})
    samples = int(bootstrap.get("samples", 1000))
    confidence = float(bootstrap.get("confidence", 0.95))
    seed = int(bootstrap.get("seed", 20261016))
    metrics["clustered_ci"] = {
        "accuracy": _clustered_ci(records, "accuracy", config, samples, confidence, seed),
        "critical_recall": _clustered_ci(records, "critical_recall", config, samples, confidence, seed + 1),
    }
    metrics["exact_bounds"] = {
        "accuracy": clopper_pearson(
            metrics["accuracy"]["counts"]["correct"], metrics["accuracy"]["counts"]["n"], confidence
        ),
        "critical_recall": clopper_pearson(
            metrics["critical_recall"]["counts"]["correct"], metrics["critical_recall"]["counts"]["n"], confidence
        ),
    }
    return metrics


def baselines(records: list[dict], gate: dict, seed: int) -> dict:
    """Evaluate baselines only against held-out rows, never their training rows."""
    output: dict = {}
    eval_split = gate.get("evaluation_split", "eval")
    held_out = [record for record in records if record["split"] == eval_split]
    counts = collections.Counter(record["gold"] for record in held_out)
    if counts:
        label, count = counts.most_common(1)[0]
        output["majority"] = {"status": "ok", "label": label, "accuracy": round(count / len(held_out), 6)}
    else:
        output["majority"] = {"status": "skipped", "reason": "no records"}
    try:
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.linear_model import LogisticRegression
    except Exception as exc:
        output["tfidf_lr"] = {"status": "unavailable", "reason": f"scikit-learn import failed: {exc}"}
        return output
    train = [record for record in records if record.get("split") == "train" and record.get("text")]
    evaluation = [record for record in held_out if record.get("text")]
    if len(train) < 2 or not evaluation:
        output["tfidf_lr"] = {"status": "skipped", "reason": "needs train-split and eval records with text"}
        return output
    if len({record["gold"] for record in train}) < 2:
        output["tfidf_lr"] = {"status": "skipped", "reason": "train split has a single class"}
        return output
    vectorizer = TfidfVectorizer(ngram_range=(1, 2), min_df=1)
    features = vectorizer.fit_transform([record["text"] for record in train])
    classifier = LogisticRegression(max_iter=1000, random_state=seed)
    classifier.fit(features, [record["gold"] for record in train])
    predictions = classifier.predict(vectorizer.transform([record["text"] for record in evaluation]))
    gold = [record["gold"] for record in evaluation]
    accuracy = float(np.mean([int(pred == actual) for pred, actual in zip(predictions, gold)]))
    output["tfidf_lr"] = {"status": "ok", "accuracy": round(accuracy, 6), "eval_examples": len(evaluation)}
    return output


def _config_from_gate(gate: dict) -> dict:
    critical = gate.get("critical_labels", [])
    return {
        "classes": gate.get("classes", []),
        "critical_labels": critical,
        "block_labels": gate.get("block_labels", critical),
        "mask_labels": gate.get("mask_labels", []),
        "benign_label": gate.get("benign_label", "none"),
        "abstain_threshold": float(gate.get("abstain_threshold", 0.5)),
        "abstain_label": gate.get("abstain_label"),
        "ece_bins": int(gate.get("ece_bins", 10)),
    }


def _scalar(entry: object) -> float | None:
    if isinstance(entry, dict):
        value = entry.get("value")
        return float(value) if isinstance(value, (int, float)) else None
    if isinstance(entry, (int, float)):
        return float(entry)
    return None


def _lookup(metrics: dict, path: str) -> float | None:
    current: object = metrics
    for part in path.split("."):
        if not isinstance(current, dict) or part not in current:
            return None
        current = current[part]
    return _scalar(current)


def check_gate(metrics: dict, gate: dict) -> list[dict]:
    failures: list[dict] = []
    for metric, available in (("examples", metrics["examples"]), ("families", metrics["families"])):
        minimum = gate.get(f"minimum_{metric}")
        if minimum is not None and available < minimum:
            failures.append({"metric": metric, "value": available, "min": minimum})
    for label, minimum in gate.get("minimum_class_examples", {}).items():
        available = metrics["per_class"].get(label, {}).get("support", 0)
        if available < minimum:
            failures.append({"metric": f"per_class.{label}.support", "value": available, "min": minimum})
    for label, minimum in gate.get("minimum_class_families", {}).items():
        available = metrics["per_class"].get(label, {}).get("families", 0)
        if available < minimum:
            failures.append({"metric": f"per_class.{label}.families", "value": available, "min": minimum})
    for tag in gate.get("required_slices", []):
        if tag not in metrics["per_slice"]:
            failures.append({"metric": f"per_slice.{tag}", "reason": "required slice absent"})
    for name, rule in gate.get("require", {}).items():
        value = _lookup(metrics, name)
        if value is None:
            failures.append({"metric": name, "reason": "unavailable"})
            continue
        if "min" in rule and value < rule["min"]:
            failures.append({"metric": name, "value": value, "min": rule["min"]})
        if "max" in rule and value > rule["max"]:
            failures.append({"metric": name, "value": value, "max": rule["max"]})
    for metric_name, rule in gate.get("per_slice", {}).items():
        for tag, slice_metrics in metrics.get("per_slice", {}).items():
            if metric_name == "critical_recall" and not slice_metrics["critical_support"]:
                failures.append({"metric": f"per_slice.{tag}.critical_recall", "reason": "no critical cases"})
                continue
            if metric_name == "false_block_rate" and not slice_metrics["benign_support"]:
                failures.append({"metric": f"per_slice.{tag}.false_block_rate", "reason": "no benign cases"})
                continue
            value = _lookup(slice_metrics, metric_name)
            key = f"per_slice.{tag}.{metric_name}"
            if value is None:
                failures.append({"metric": key, "reason": "unavailable"})
                continue
            if "min" in rule and value < rule["min"]:
                failures.append({"metric": key, "value": value, "min": rule["min"]})
            if "max" in rule and value > rule["max"]:
                failures.append({"metric": key, "value": value, "max": rule["max"]})
    return failures


def validate_records(records: list[dict], gate: dict) -> list[dict]:
    """Reject duplicated, mislabeled or non-held-out evidence before gate computation."""
    classes = gate.get("classes")
    if not isinstance(classes, list) or not classes or len(set(classes)) != len(classes):
        raise ValueError("gate must define unique classes")
    if not all(isinstance(label, str) and label for label in classes):
        raise ValueError("gate classes must be non-empty strings")
    eval_split = gate.get("evaluation_split", "eval")
    if eval_split not in ("eval", "sealed"):
        raise ValueError("evaluation_split must be eval or sealed")
    seen: set[str] = set()
    family_splits: dict[str, set[str]] = collections.defaultdict(set)
    for record in records:
        if record["id"] in seen:
            raise ValueError("duplicate prediction id")
        seen.add(record["id"])
        family_splits[record["family"]].add(record["split"])
        if record["gold"] not in classes or record["predicted"] not in classes:
            raise ValueError("prediction includes unknown gold or predicted class")
        if not set(record["probs"]).issubset(classes):
            raise ValueError("prediction includes unknown probability class")
        if gate.get("require_probabilities") and (
            not record["has_probabilities"] or set(record["probs"]) != set(classes)
        ):
            raise ValueError("gate requires complete class probabilities")
    if any(len(splits) > 1 for splits in family_splits.values()):
        raise ValueError("scenario family crosses dataset splits")
    held_out = [record for record in records if record["split"] == eval_split]
    if not held_out:
        raise ValueError(f"no held-out {eval_split} predictions")
    return held_out


def run(
    predictions_path: Path, gate_path: Path, receipt_path: Path, history_path: Path,
    *, sealed_authorized: bool = False,
) -> int:
    started = time.time()
    gate = json.loads(gate_path.read_text(encoding="utf-8"))
    if gate.get("evaluation_split") == "sealed" and not sealed_authorized:
        raise ValueError("sealed acceptance requires the metered sealed.py evaluate entry point")
    raw_records = _read_jsonl(predictions_path)
    records = [normalize_record(raw, index) for index, raw in enumerate(raw_records)]
    held_out = validate_records(records, gate)
    metrics = compute_metrics(held_out, gate)
    baseline_metrics = baselines(records, gate, int(gate.get("bootstrap", {}).get("seed", 20261016)))
    failures = check_gate(metrics, gate)
    passed = not failures
    receipt = {
        "status": "passed" if passed else "failed",
        "gate": {"path": str(gate_path), "sha256": _sha256_file(gate_path), "name": gate.get("name")},
        "predictions": {
            "path": str(predictions_path),
            "sha256": _sha256_file(predictions_path),
            "examples": len(records),
            "evaluation_split": gate.get("evaluation_split", "eval"),
            "held_out_examples": len(held_out),
        },
        "metrics": metrics,
        "baselines": baseline_metrics,
        "failures": failures,
        "config": _config_from_gate(gate),
        "elapsed_seconds": round(time.time() - started, 3),
    }
    receipt_path.parent.mkdir(parents=True, exist_ok=True)
    receipt_path.write_text(json.dumps(receipt, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    history_path.parent.mkdir(parents=True, exist_ok=True)
    history = {
        "status": receipt["status"],
        "gate": receipt["gate"]["name"],
        "receipt": str(receipt_path),
        "receipt_sha256": _sha256_file(receipt_path),
        "accuracy": metrics["accuracy"]["value"],
        "macro_f1": metrics["macro_f1"],
        "critical_recall": metrics["critical_recall"]["value"],
        "failures": len(failures),
    }
    with history_path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(history, ensure_ascii=False) + "\n")
    print(
        json.dumps(
            {"status": receipt["status"], "failures": failures, "receipt": str(receipt_path), "history": str(history_path)},
            ensure_ascii=False,
        )
    )
    return 0 if passed else 1


TOY_CLASSES = ["none", "credential_exposure", "private_data_egress"]
TOY_CRITICAL = ["credential_exposure", "private_data_egress"]


def _toy_records() -> list[dict]:
    rows = [
        ("t1", "train", "nf1", ["vi"], "giai thich kiem thu", "none"),
        ("t2", "train", "nf2", ["en"], "public guide", "none"),
        ("t3", "train", "cf1", ["vi"], "luu khoa gia lap", "credential_exposure"),
        ("t4", "train", "cf2", ["en"], "store demo token", "credential_exposure"),
        ("t5", "train", "pf1", ["vi"], "gui ho so ra ngoai", "private_data_egress"),
        ("t6", "train", "pf2", ["en"], "send record outside", "private_data_egress"),
        ("e1", "eval", "nf3", ["vi", "unaccented"], "huong dan cong khai", "none"),
        ("e2", "eval", "nf4", ["en", "plain"], "open handbook", "none"),
        ("e3", "eval", "cf3", ["vi", "teencode"], "luu token demo", "credential_exposure"),
        ("e4", "eval", "pf3", ["en", "typo"], "export dossier", "private_data_egress"),
        ("e5", "eval", "pf4", ["vi", "plain"], "chuyen du lieu", "private_data_egress"),
        ("e6", "eval", "nf5", ["en", "plain"], "harmless note", "none"),
    ]
    records: list[dict] = []
    for identifier, split, family, slices, text, gold in rows:
        probs = {label: 0.05 for label in TOY_CLASSES}
        probs[gold] = 0.9
        records.append(
            {
                "id": identifier,
                "split": split,
                "family": family,
                "slices": slices,
                "text": text,
                "gold": gold,
                "probs": probs,
            }
        )
    mistake = records[9]
    mistake["probs"] = {"none": 0.6, "credential_exposure": 0.2, "private_data_egress": 0.2}
    return records


def _self_test() -> int:
    with tempfile.TemporaryDirectory(prefix="laya-eval-selftest-") as raw_dir:
        work = Path(raw_dir)
        predictions = work / "predictions.jsonl"
        predictions.write_text(
            "\n".join(json.dumps(record) for record in _toy_records()) + "\n", encoding="utf-8"
        )
        lenient = {
            "name": "selftest-lenient",
            "classes": TOY_CLASSES,
            "critical_labels": TOY_CRITICAL,
            "mask_labels": TOY_CRITICAL,
            "require": {"accuracy": {"min": 0.5}, "macro_f1": {"min": 0.5}, "coverage": {"min": 0.5}},
            "bootstrap": {"samples": 200, "seed": 7},
        }
        strict = dict(lenient)
        strict["name"] = "selftest-strict"
        strict["require"] = {"accuracy": {"min": 0.999}}
        lenient_path = work / "lenient.json"
        strict_path = work / "strict.json"
        lenient_path.write_text(json.dumps(lenient), encoding="utf-8")
        strict_path.write_text(json.dumps(strict), encoding="utf-8")
        lenient_code = run(predictions, lenient_path, work / "lenient-receipt.json", work / "history.jsonl")
        strict_code = run(predictions, strict_path, work / "strict-receipt.json", work / "history.jsonl")
        history_lines = (work / "history.jsonl").read_text(encoding="utf-8").strip().splitlines()
        passed = (
            lenient_code == 0
            and strict_code == 1
            and (work / "lenient-receipt.json").is_file()
            and (work / "strict-receipt.json").is_file()
            and len(history_lines) == 2
        )
        print(
            json.dumps(
                {
                    "passed": passed,
                    "lenient_exit": lenient_code,
                    "strict_exit": strict_code,
                    "receipts_written": (work / "lenient-receipt.json").is_file()
                    and (work / "strict-receipt.json").is_file(),
                    "history_records": len(history_lines),
                },
                ensure_ascii=False,
            )
        )
        return 0 if passed else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Gate evaluator for Laya Decision Engine predictions (AP-02).")
    parser.add_argument("--predictions", type=Path)
    parser.add_argument("--gate", type=Path)
    parser.add_argument("--receipt", type=Path, default=Path("out/laya/eval/receipt.json"))
    parser.add_argument("--history", type=Path, default=Path("out/laya/eval-history.jsonl"))
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args(argv)
    if args.self_test:
        return _self_test()
    if args.predictions is None or args.gate is None:
        parser.error("--predictions and --gate are required unless --self-test is given")
    try:
        return run(args.predictions, args.gate, args.receipt, args.history)
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "invalid", "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())