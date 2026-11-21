#!/usr/bin/env python3
"""Compare local Laya head trials only on an identical synthetic DEV fingerprint.

Never assert production performance. Refuse stale/modified fixture paths and
mixed DEV sets even when two receipts share headline counts.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
ROOT = (REPO / ".training-data").resolve()


def checksum(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_record(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("receipt must be JSON object")
    return data


def _dev_signature(fixture: dict) -> tuple[str, int]:
    rows = fixture.get("dev")
    if not isinstance(rows, list) or not rows:
        raise ValueError("invalid dev subset")
    if any(row.get("split") == "sealed" for row in rows):
        raise ValueError("sealed data is not available to diagnostics")
    ids = [row.get("id") for row in rows]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate dev record IDs")
    fingerprints = [{
        "id": row["id"], "family": row["family"],
        "language": row["language"], "state": row["state"],
        "labels": row["labels"],
    } for row in rows]
    serialized = json.dumps(sorted(fingerprints, key=lambda x: x["id"]),
                            sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest(), len(rows)


def read_trial(receipt_path: Path) -> dict:
    if not receipt_path.resolve().is_relative_to(ROOT):
        raise ValueError("only ignored .training-data Laya receipts are allowed")
    receipt = load_record(receipt_path)
    if receipt.get("status") not in ("failed_dev_quality_gate", "passed_dev_only_inactive_candidate"):
        raise ValueError("not a completed local GPU model trial")
    raw_fixture = Path(receipt["fixture"]["path"])
    fixture_path = raw_fixture if raw_fixture.is_absolute() else REPO / raw_fixture
    if not fixture_path.resolve().is_relative_to(ROOT):
        raise ValueError("trial fixture is not synthetic-training-local")
    if checksum(fixture_path) != receipt["fixture"]["sha256"]:
        raise ValueError("modified/invalid trial fixture checksum")
    fixture = load_record(fixture_path)
    identity, n = _dev_signature(fixture)
    scores = receipt["metrics"]["candidate"]["quality"]
    if scores["by_question"]["riskType"]["examples"] != n:
        raise ValueError("receipt model metrics do not cover the entire dev set")
    binary = {
        name: dict(scores["by_question"][name]["positive_metrics"])
        for name in ("isCredentialLeak", "isPrivateData")
    }
    critical = {
        name: scores["by_question"]["riskType"]["labels"][name]["recall"]
        for name in ("credential_exposure", "private_data_egress",
                     "prompt_injection", "destructive_action")
    }
    return {
        "receipt_sha256": checksum(receipt_path),
        "receipt_path": str(receipt_path),
        "status": receipt["status"],
        "dev_fingerprint": identity, "dev_examples": n,
        "train_examples": receipt["fixture"]["train_examples"],
        "seed": receipt["seed"],
        "model_base_checkpoint_sha256": receipt["base_checkpoint"]["hashes"]["model.safetensors"],
        "dev_risk_accuracy": scores["risk_accuracy"],
        "dev_three_head_accuracy": scores["accuracy"],
        "dev_binary_positive_metrics": binary,
        "dev_critical_class_recall": critical,
        "training": {
            "lr": receipt["metrics"]["selected_trial"]["learning_rate"],
            "epochs": receipt["metrics"]["selected_trial"]["steps"],
            "binary_balance": receipt["metrics"]["trials"][0]["training"].get("balanced_binary_minibatches"),
            "risk_multiplier": receipt["metrics"]["trials"][0]["training"].get("risk_loss_multiplier", 1.0),
            "optimizer_updates": receipt["metrics"]["trials"][0]["training"].get("optimizer_updates"),
        },
    }


def compare(paths: list[Path]) -> dict:
    if len(paths) < 2 or len({p.resolve() for p in paths}) != len(paths):
        raise ValueError("need at least two unique local receipts")
    trials = [read_trial(path) for path in paths]
    signatures = {trial["dev_fingerprint"] for trial in trials}
    bases = {trial["model_base_checkpoint_sha256"] for trial in trials}
    if len(signatures) != 1 or len(bases) != 1:
        raise ValueError("unpaired DEV or different base checkpoints: comparison refused")
    baseline = trials[0]
    deltas = []
    for trial in trials[1:]:
        deltas.append({
            "receipt_path": trial["receipt_path"],
            "paired_against": baseline["receipt_path"],
            "risk_accuracy_change": round(trial["dev_risk_accuracy"] - baseline["dev_risk_accuracy"], 6),
            "binary_recall_change": {
                name: round(trial["dev_binary_positive_metrics"][name]["recall"] -
                            baseline["dev_binary_positive_metrics"][name]["recall"], 6)
                for name in ("isCredentialLeak", "isPrivateData")
            },
        })
    return {
        "status": "paired_synthetic_dev_diagnostic_only",
        "dev_examples": baseline["dev_examples"],
        "dev_fingerprint": baseline["dev_fingerprint"],
        "trials": trials,
        "deltas_relative_to_first_trial": deltas,
        "notRealWorldModelAccuracy": True, "notSealedOrGold": True,
        "candidateActivated": False, "releaseAuthorized": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--receipts", nargs="+", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        target = args.output.resolve()
        if not target.is_relative_to(ROOT) or target.exists() or not target.parent.is_dir():
            raise ValueError("output must be new ignored .training-data file")
        report = compare(args.receipts)
        with target.open("x", encoding="utf-8") as out:
            json.dump(report, out, ensure_ascii=False, indent=2)
            out.write("\n")
        print(json.dumps({
            "status": report["status"],
            "devExamples": report["dev_examples"],
            "trials": len(report["trials"]),
            "riskAccuracies": [round(t["dev_risk_accuracy"], 4) for t in report["trials"]],
            "binaryRecalls": [{
                k: round(t["dev_binary_positive_metrics"][k]["recall"], 4)
                for k in ("isCredentialLeak", "isPrivateData")
            } for t in report["trials"]],
            "output": str(target),
        }))
        return 0
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "UNPAIRED_OR_INVALID", "reason": str(exc)}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
