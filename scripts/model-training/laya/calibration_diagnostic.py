"""Explicitly dev-only binary threshold diagnostic, never release calibration.

Separately inspect ranking power from argmax threshold=0.5. The selected
threshold is NOT written into a model, checkpoint, production switch, or
sealed evaluator and must be rederived/verified with true reviewed data.
"""
from __future__ import annotations

import math
from typing import Sequence


def binary_metrics(scores: Sequence[float], truth: Sequence[int], threshold: float) -> dict:
    if not 0.0 <= threshold <= 1.0:
        raise ValueError("threshold outside probability range")
    if not scores or len(scores) != len(truth):
        raise ValueError("nonempty equally sized scores and labels required")
    if any(type(label) is not int or label not in (0, 1) for label in truth):
        raise ValueError("binary labels must be exact 0/1")
    if any(not math.isfinite(float(prob)) or not 0 <= float(prob) <= 1 for prob in scores):
        raise ValueError("finite probabilities within [0,1] required")
    predictions = [int(prob >= threshold) for prob in scores]
    tp = sum(y == 1 and p == 1 for y, p in zip(truth, predictions))
    tn = sum(y == 0 and p == 0 for y, p in zip(truth, predictions))
    fp = sum(y == 0 and p == 1 for y, p in zip(truth, predictions))
    fn = sum(y == 1 and p == 0 for y, p in zip(truth, predictions))
    positive = tp + fn
    negative = tn + fp
    recall = tp / positive if positive else 0.0
    precision = tp / (tp + fp) if tp + fp else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "supportPositive": positive, "supportNegative": negative,
        "precision": round(precision, 6), "recall": round(recall, 6),
        "falsePositiveRate": round(fp / negative if negative else 0.0, 6),
        "f1": round(f1, 6),
        "truePositive": tp, "falsePositive": fp,
        "falseNegative": fn, "trueNegative": tn,
    }


def optimize_dev_only(scores: Sequence[float], truth: Sequence[int]) -> dict:
    """Max F1, then recall, then specificity, on *dev only*; not deployment."""
    if not scores or len(scores) != len(truth) or not set(truth) == {0, 1}:
        raise ValueError("dev diagnostic requires at least one of each binary label")
    scores = [float(x) for x in scores]
    original = binary_metrics(scores, truth, 0.5)
    # One threshold after each distinct score, plus the score itself.
    values = sorted(set(scores))
    candidates = sorted(set([0.0, 0.5, 1.0] + values +
                            [(left + right) / 2 for left, right in zip(values, values[1:])]))
    best = None
    for threshold in candidates:
        metrics = binary_metrics(scores, truth, threshold)
        key = (metrics["f1"], metrics["recall"], -metrics["falsePositiveRate"],
               -abs(threshold - 0.5))
        if best is None or key > best[0]:
            best = (key, threshold, metrics)
    assert best is not None
    return {
        "status": "dev_only_threshold_diagnostic",
        "defaultThreshold": 0.5,
        "default": original,
        "bestDiagnosticThreshold": round(best[1], 7),
        "bestThresholdFullPrecision": best[1],
        "bestDevOnly": best[2],
        "notReleaseCalibrated": True,
        "noIndependentGold": True,
    }

def fit_threshold_on_train_only(
    train_scores: Sequence[float], train_truth: Sequence[int],
    dev_scores: Sequence[float], dev_truth: Sequence[int],
) -> dict:
    """Fit on train exclusively, report DEV holdout without choosing on DEV.

    The resulting threshold is *experimental only*, never a production
    calibration or release criterion. Reference split boundaries are the
    caller's responsibility and validated by the trainer fixture loader.
    """
    if not train_scores or not dev_scores or len(train_scores) != len(train_truth) or len(dev_scores) != len(dev_truth):
        raise ValueError("nonempty train and dev pairs are required")
    if set(train_truth) != {0, 1} or set(dev_truth) != {0, 1}:
        raise ValueError("both train and dev must contain both binary classes")
    fit = optimize_dev_only(train_scores, train_truth)
    # Use the unrounded internal score value when applying a fitted threshold
    # to avoid floating-point rounding of a threshold near zero.
    train_threshold = float(fit["bestThresholdFullPrecision"])
    return {
        "status": "train_fitted_dev_holdout_diagnostic",
        "fittedOn": "train",
        "evaluatedOn": "dev",
        "fittedThreshold": train_threshold,
        "trainAtFittedThreshold": binary_metrics(train_scores, train_truth, train_threshold),
        "devAtDefaultThreshold": binary_metrics(dev_scores, dev_truth, 0.5),
        "devAtTrainFittedThreshold": binary_metrics(dev_scores, dev_truth, train_threshold),
        "devLabelsNotUsedForFit": True,
        "noIndependentGold": True,
        "notReleaseCalibrated": True,
    }