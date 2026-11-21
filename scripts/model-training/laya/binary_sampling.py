"""Deterministic, bounded minority-class oversampling for Laya binary heads.

Training ONLY. Never modify dev/eval/sealed splits and never generate new
labels. RiskType remains uniformly sampled from the original balanced train.
"""
from __future__ import annotations

import math
import random
from typing import Any


def make_task_batches(
    rows: list[dict[str, Any]], key: str, batch_size: int, seed: int,
    balance_binary: bool = False,
) -> list[list[dict[str, Any]]]:
    if batch_size < 1 or not rows:
        raise ValueError("nonempty training rows and positive batch size are required")
    rng = random.Random(f"laya-minibatches:{seed}:{key}")
    items = list(rows)
    if not balance_binary:
        rng.shuffle(items)
        return [items[i:i + batch_size] for i in range(0, len(items), batch_size)]
    if batch_size < 2:
        raise ValueError("binary-balanced sampling requires at least two examples per batch")
    if any(type(row.get("labels", {}).get(key)) is not int or row["labels"][key] not in (0, 1) for row in items):
        raise ValueError("binary sampling requires exact 0/1 labels")
    negatives = [row for row in items if row["labels"][key] == 0]
    positives = [row for row in items if row["labels"][key] == 1]
    if not positives or not negatives:
        raise ValueError("both classes are needed for binary-balanced sampling")
    rng.shuffle(negatives)
    rng.shuffle(positives)
    # Majority has at least one visit per epoch; minority visits repeat.
    # For an odd batch, allocate the extra slot to the majority class.
    bigger_positive = len(positives) >= len(negatives)
    pos_slots = (batch_size + 1) // 2 if bigger_positive else batch_size // 2
    neg_slots = batch_size - pos_slots
    count = max(math.ceil(len(positives) / pos_slots),
                math.ceil(len(negatives) / neg_slots))
    batches = []
    pi = ni = 0
    for _ in range(count):
        sample = [positives[(pi + i) % len(positives)] for i in range(pos_slots)]
        sample += [negatives[(ni + i) % len(negatives)] for i in range(neg_slots)]
        pi += pos_slots
        ni += neg_slots
        rng.shuffle(sample)
        batches.append(sample)
    return batches


def coverage(batches: list[list[dict[str, Any]]], key: str) -> dict[str, int]:
    return {
        "examplesSeenIncludingRepeats": sum(len(batch) for batch in batches),
        "positiveSeenIncludingRepeats": sum(row["labels"][key] == 1 for batch in batches for row in batch),
        "negativeSeenIncludingRepeats": sum(row["labels"][key] == 0 for batch in batches for row in batch),
        "uniqueFamilies": len({row["family"] for batch in batches for row in batch}),
    }

def equalize_task_batch_counts(
    grouped: dict[str, list[list[dict[str, Any]]]], seed: int,
) -> dict[str, list[list[dict[str, Any]]]]:
    """Keep riskType from being under-trained when binary heads oversample.

    Only repeats references to existing *train* batches; no label mutation,
    no dev/eval access, and no new examples.
    """
    if not grouped or any(not batches for batches in grouped.values()):
        raise ValueError("every training head must have nonempty batches")
    target = max(len(batches) for batches in grouped.values())
    result = {}
    for key, batches in grouped.items():
        samples = list(batches)
        order = list(range(len(batches)))
        rng = random.Random(f"laya-equalize:{seed}:{key}")
        rng.shuffle(order)
        index = 0
        while len(samples) < target:
            samples.append(batches[order[index % len(order)]])
            index += 1
        result[key] = samples
    return result
