#!/usr/bin/env python3
"""Prepare reproducible *experimental* Laya masked-task training examples.

SOURCE WEAK LABELS ARE NOT GOLD: only independently supported positive
proposals become silver targets; unknown does not become a negative.
Synthetically complete 3-head examples supply both positive and negative
targets. No original VAL/TEST rows are read, and no finished fixture is
eligible for deployment.

Outputs task-{riskType,isCredentialLeak,isPrivateData}-train.jsonl and
task-*-dev.jsonl.  Each record has exactly ONE supervised task.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import heapq
import json
import sys
from pathlib import Path
from typing import Iterator

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(HERE))
RISK = ("none", "credential_exposure", "private_data_egress",
        "prompt_injection", "destructive_action")
HEADS = ("riskType", "isCredentialLeak", "isPrivateData")
SOURCE_POSITIVE = (
    ("riskType", "prompt_injection"),
    ("riskType", "destructive_action"),
    ("isCredentialLeak", 1),
    ("isPrivateData", 1),
)


def sha(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while piece := stream.read(1 << 20):
            digest.update(piece)
    return digest.hexdigest()


def rows(path: Path) -> Iterator[dict]:
    with path.open("r", encoding="utf-8") as stream:
        for lineno, line in enumerate(stream, 1):
            if line.strip():
                result = json.loads(line)
                if not isinstance(result, dict):
                    raise ValueError(f"JSON object required at {path.name}:{lineno}")
                yield result


def valid_target(task: str, value: object) -> bool:
    if task == "riskType":
        return isinstance(value, str) and value in RISK
    return type(value) is int and value in (0, 1)


def validate_synthetic(fixture: dict) -> tuple[list[dict], list[dict]]:
    from gen.security import FIXTURE_QUESTIONS
    if fixture.get("schemaVersion") != 1 or fixture.get("questions") != FIXTURE_QUESTIONS:
        raise ValueError("synthetic security questions diverge from frozen production contract")
    train, dev = fixture.get("train"), fixture.get("dev")
    if not isinstance(train, list) or not isinstance(dev, list) or not train or not dev:
        raise ValueError("missing synthetic train/dev")
    ids, families = set(), {"train": set(), "dev": set()}
    for part, seq in (("train", train), ("dev", dev)):
        for row in seq:
            if not isinstance(row.get("text"), str) or not row["text"]:
                raise ValueError("blank synthetic text")
            if row.get("state") != {"body": row["text"]}:
                raise ValueError("synthetic state does not match production body-only input")
            uid, family = row.get("id"), row.get("family")
            if not isinstance(uid, str) or uid in ids or not isinstance(family, str):
                raise ValueError("duplicate or malformed synthetic ID/family")
            ids.add(uid)
            families[part].add(family)
            labels = row.get("labels")
            if not isinstance(labels, dict) or set(labels) != set(HEADS):
                raise ValueError("synthetic three-head contract missing")
            for task in HEADS:
                if not valid_target(task, labels[task]):
                    raise ValueError("invalid synthetic label")
    if families["train"] & families["dev"]:
        raise ValueError("synthetic families leaked across train/dev")
    return train, dev


def expected_sources(weak: dict, original: dict) -> list[tuple[str, str | int]]:
    if weak.get("annotationLevel") != "automatic_unverified_partial_silver":
        raise ValueError("weak source provenance unexpected")
    if weak.get("eligibleForThreeHeadTraining") is not False or weak.get("independentHumanReview") is not False:
        raise ValueError("weak labels were promoted or provenance changed")
    if weak.get("sourceMetadataOnly") is not True or weak.get("isSealedGold") is not False:
        raise ValueError("invalid source-only original flags")
    if weak.get("split") != "train" or original.get("split") != "train":
        raise ValueError("non-training source was included")
    if weak.get("source") != original.get("source") or weak.get("suspectedFamily") != original.get("family"):
        raise ValueError("original source/family identity mismatch")
    if weak.get("textSHA256") != hashlib.sha256(original["text"].encode("utf-8")).hexdigest():
        raise ValueError("original source text digest mismatch")
    labels, statuses = weak.get("labels"), weak.get("headStatus")
    if not isinstance(labels, dict) or not isinstance(statuses, dict) or set(labels) != set(HEADS):
        raise ValueError("three-head input missing")
    expected = []
    if labels["riskType"] == "prompt_injection":
        if original["labels"].get("injection") != 1 or statuses.get("riskType") != "upstream_binary_weak_proposal":
            raise ValueError("injection source proposal mismatch")
        expected.append(("riskType", "prompt_injection"))
    elif labels["riskType"] == "destructive_action":
        if original["labels"].get("action_harm") != 1 or statuses.get("riskType") != "source_command_harm_weak_proposal":
            raise ValueError("action source proposal mismatch")
        expected.append(("riskType", "destructive_action"))
    elif labels["riskType"] != "uncertain" or statuses.get("riskType") != "abstain":
        raise ValueError("source negative/uncertain risk was invented")
    for task, tag in (("isCredentialLeak", "synthetic_credential_span_presence_proxy"),
                      ("isPrivateData", "synthetic_pii_span_presence_proxy")):
        if labels[task] == 1:
            if statuses.get(task) != tag or original["source"] not in ("nvidia", "gretel"):
                raise ValueError("unsupported credential/PII proposal")
            expected.append((task, 1))
        elif labels[task] is not None or statuses.get(task) != "abstain":
            raise ValueError("unknown binary was converted to negative")
    return expected


def stable_score(uid: str, task: str, label: str | int, seed: str) -> int:
    return int(hashlib.sha256((seed + ":" + task + ":" + str(label) + ":" + uid).encode("utf-8")).hexdigest(), 16)


def prepare(clean_dir: Path, weak_dir: Path, fixture_file: Path,
            gate_file: Path, dest: Path, per_positive: int, seed: str) -> dict:
    if per_positive < 1:
        raise ValueError("per-positive must be positive")
    if dest.exists() or not dest.parent.is_dir() or not dest.resolve().is_relative_to((REPO / ".training-data" / "laya").resolve()):
        raise ValueError("output must be a new ignored .training-data/laya directory")
    manifest = json.loads((clean_dir / "manifest.json").read_text(encoding="utf-8"))
    gate = json.loads(gate_file.read_text(encoding="utf-8"))
    if (manifest.get("totalRows") != 165593 or manifest.get("humanGoldCount") != 0
        or manifest.get("labelsNotHumanAdjudicated") is not True
        or manifest.get("counts", {}).get("train") != 116096):
        raise ValueError("unexpected clean source manifest")
    if (gate.get("status") != "NO_DETECTED_LEXICAL_LEAKAGE_NOT_SEMANTIC_GOLD"
        or gate.get("confirmedCrossSplitPairs") != 0
        or gate.get("safeForIndependentGoldBenchmark") is not False
        or gate.get("splitManifestSHA256") != sha(clean_dir / "manifest.json")
        or gate.get("splitFileSHA256", {}).get("train") != sha(clean_dir / "train.jsonl")):
        raise ValueError("clean split lexical gate or file digest invalid")
    if (clean_dir / "INCOMPLETE").exists() or (weak_dir / "INCOMPLETE").exists():
        raise ValueError("source annotations incomplete")
    fixture = json.loads(fixture_file.read_text(encoding="utf-8"))
    train_synthetic, dev_synthetic = validate_synthetic(fixture)
    weak_rows = {}
    for row in rows(weak_dir / "train-weak-labels.jsonl"):
        uid = row.get("id")
        if not isinstance(uid, str) or uid in weak_rows:
            raise ValueError("duplicate source weak ID")
        weak_rows[uid] = row
    if len(weak_rows) != 119616:
        raise ValueError("original train weak annotation population mismatch")

    selected: dict[tuple[str, str | int], list] = {task: [] for task in SOURCE_POSITIVE}
    counts = collections.Counter()
    seen = set()
    for source_row in rows(clean_dir / "train.jsonl"):
        uid = source_row.get("id")
        if not isinstance(uid, str) or uid in seen or uid not in weak_rows:
            raise ValueError("unknown or repeated original TRAIN ID")
        seen.add(uid)
        if not isinstance(source_row.get("text"), str) or not source_row["text"]:
            raise ValueError("blank original source text")
        found = expected_sources(weak_rows[uid], source_row)
        counts["clean_train_source_rows_checked"] += 1
        for task, label in found:
            entry = (task, label)
            counts[f"eligible:{task}:{label}"] += 1
            score = stable_score(uid, task, label, seed)
            # Max heap via negative score: retain deterministic smallest hashes.
            item = (-score, uid, source_row)
            heap = selected[entry]
            if len(heap) < per_positive:
                heapq.heappush(heap, item)
            elif item[0] > heap[0][0]:
                heapq.heapreplace(heap, item)
    if len(seen) != 116096:
        raise ValueError("not all cleaned original TRAIN rows were checked")
    for entry, heap in selected.items():
        if len(heap) < 100:
            raise ValueError(f"insufficient positive source evidence for {entry}")
    dest.mkdir(exist_ok=False)
    (dest / "INCOMPLETE").write_text("Source-mask preparation in progress\n", encoding="utf-8")
    head_counts = {"train": {}, "dev": {}}
    source_counts = {}
    for task in HEADS:
        path = dest / f"task-{task}-train.jsonl"
        with path.open("x", encoding="utf-8") as f:
            for row in train_synthetic:
                item = {"id": row["id"], "family": row["family"], "task": task,
                        "text": row["text"], "label": row["labels"][task],
                        "weight": 1.0, "origin": "synthetic_unreviewed_complete",
                        "language": row.get("language", "unknown")}
                f.write(json.dumps(item, ensure_ascii=False) + "\n")
            total = len(train_synthetic)
            for (head, label), heap in selected.items():
                if head != task:
                    continue
                chosen = sorted(heap, key=lambda item: (item[0], item[1]))
                source_counts[f"{head}:{label}"] = len(chosen)
                for _, uid, row in chosen:
                    item = {"id": uid, "family": row["family"], "task": head,
                            "text": row["text"], "label": label,
                            "weight": 0.3, "origin": "source_weak_positive_not_gold",
                            "language": "unknown", "source": row["source"]}
                    f.write(json.dumps(item, ensure_ascii=False) + "\n")
                total += len(chosen)
            head_counts["train"][task] = total
        with (dest / f"task-{task}-dev.jsonl").open("x", encoding="utf-8") as f:
            for row in dev_synthetic:
                item = {"id": row["id"], "family": row["family"],
                        "task": task, "text": row["text"],
                        "label": row["labels"][task], "weight": 1.0,
                        "origin": "synthetic_dev_unreviewed",
                        "language": row.get("language", "unknown")}
                f.write(json.dumps(item, ensure_ascii=False) + "\n")
        head_counts["dev"][task] = len(dev_synthetic)
    receipt = {
        "status": "EXPERIMENTAL_MASKED_SILVER_TRAIN_NOT_GOLD",
        "trainTaskCounts": head_counts["train"],
        "devTaskCounts": head_counts["dev"],
        "sampledSourcePositiveOnly": source_counts,
        "cleanOriginalTrainRowsVerified": len(seen),
        "allLabelsTaskSpecific": True,
        "unknownRiskNeverConvertedToNone": True,
        "unknownBinaryNeverConvertedToZero": True,
        "sourcePositiveWeight": 0.3,
        "syntheticCompleteWeight": 1.0,
        "noSourceValidationOrTestRowsRead": True,
        "testUsedForTuning": False,
        "testSealedGold": False,
        "independentGold": 0,
        "productionReady": False,
        "modelDeployed": False,
        "sourceHashes": {
            "cleanManifest": sha(clean_dir / "manifest.json"),
            "cleanTrain": sha(clean_dir / "train.jsonl"),
            "originalTrainWeak": sha(weak_dir / "train-weak-labels.jsonl"),
            "syntheticFixture": sha(fixture_file),
            "cleanGate": sha(gate_file),
        },
        "fileHashes": {p.name: sha(p) for p in sorted(dest.glob("task-*.jsonl"))},
        "warning": "Experimental masked weak supervision, synthetic DEV only; cannot measure real-world security, nor release a checkpoint."
    }
    (dest / "manifest.json").write_text(json.dumps(receipt, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (dest / "INCOMPLETE").unlink()
    return receipt


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--clean-dir", type=Path, required=True)
    p.add_argument("--weak-dir", type=Path, required=True)
    p.add_argument("--synthetic-fixture", type=Path, required=True)
    p.add_argument("--quality-gate", type=Path, required=True)
    p.add_argument("--out-dir", type=Path, required=True)
    p.add_argument("--per-positive", type=int, default=2000)
    p.add_argument("--seed", default="laya-masked-silver-research-20261029")
    args = p.parse_args()
    try:
        result = prepare(args.clean_dir, args.weak_dir, args.synthetic_fixture,
                         args.quality_gate, args.out_dir, args.per_positive, args.seed)
        print(json.dumps({
            "status": result["status"], "train": result["trainTaskCounts"],
            "dev": result["devTaskCounts"], "silver": result["sampledSourcePositiveOnly"],
            "gold": result["independentGold"], "readyForProduction": result["productionReady"]
        }, ensure_ascii=False))
        return 0
    except (ValueError, OSError, KeyError, TypeError, json.JSONDecodeError) as err:
        print(json.dumps({"status": "BLOCKED", "reason": str(err)[:380]}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
