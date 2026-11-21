#!/usr/bin/env python3
"""Export a blind, bounded HUMAN review packet from public security staging.

No suggested labels in the blind queue. Source labels live only in the
separate provenance key; no data is promoted to train or independent gold.
No model/API calls, no foreign-tool behavior reconstruction.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]


def load_jsonl(path: Path) -> list[dict]:
    if not path.is_file():
        raise ValueError("missing required local staged source")
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def choose(rows: list[dict], count: int, *, salt: str) -> list[dict]:
    if count < 0:
        raise ValueError("negative sample request")
    ordered = sorted(rows, key=lambda x: hashlib.sha256((salt + x["id"]).encode()).hexdigest())
    return ordered[:count]


def prepare(injection: list[dict], pii_groups: list[list[dict]], *,
            per_class: int = 40, per_pii_source: int = 20) -> tuple[list[dict], dict]:
    if not 1 <= per_class <= 500 or not 1 <= per_pii_source <= 100:
        raise ValueError("review batch limits exceeded")
    candidates = [x for x in injection if x.get("sourceSplit") == "train"
                  and x.get("reviewRequired") is True and not x.get("eligibleForTraining")]
    selected = []
    for cls in ("prompt_injection", "none"):
        group = [x for x in candidates if x.get("proposedRiskType") == cls]
        if len(group) < per_class:
            raise ValueError("insufficient original train-split security records")
        selected.extend(choose(group, per_class, salt="laya-review-security:"+cls))
    for source_index, group in enumerate(pii_groups):
        filtered = [x for x in group if x.get("task") == "pii_span_review_only"
                    and x.get("reviewRequired") and x.get("noAutomaticEgressInference")]
        if len(filtered) < per_pii_source:
            raise ValueError("insufficient original PII review candidates")
        selected.extend(choose(filtered, per_pii_source, salt=f"laya-pii-review:{source_index}:"))
    blind, source_key = [], []
    seen = set()
    for row in selected:
        rid = "review_" + hashlib.sha256(row["id"].encode()).hexdigest()[:20]
        if rid in seen:
            raise ValueError("duplicate case ID across source files")
        seen.add(rid)
        blind.append({
            "id": rid, "text": row["text"], "language": row.get("language", "unknown"),
            "questionKeys": ["riskType", "isCredentialLeak", "isPrivateData"],
            "role": None, "destination": None,
            "contextMissing": True,
            "needsHumanLabels": True, "notSealedGold": True,
        })
        source_key.append({
            "id": rid, "originalId": row["id"],
            "sourceLicenseClaim": row.get("license", row.get("sourceLicenseClaim")),
            "attribution": row.get("attribution"),
            "sourceSplit": row.get("sourceSplit", "train"),
            "proposedRiskType": row.get("proposedRiskType"),
            "reportedPiiSpanTypes": row.get("evidence", {}).get("reportedPiiSpanTypes"),
            "notAdjudicated": True,
        })
    return blind, {
        "status": "blind_review_queue_not_gold",
        "count": len(blind),
        "provenance": source_key,
        "noSealedCases": True,
        "noAutomaticTrainingEligibility": True,
        "needsTwoIndependentReviewers": True,
        "notes": "Missing role/destination must remain unknown, not guessed; do not infer egress from PII.",
    }


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--injection-stage", type=Path, required=True)
    p.add_argument("--pii-stage", type=Path, action="append", default=[], required=True)
    p.add_argument("--out-dir", type=Path, required=True)
    p.add_argument("--per-class", type=int, default=40)
    p.add_argument("--per-pii-source", type=int, default=20)
    args = p.parse_args(argv)
    try:
        output = args.out_dir.resolve()
        if not output.is_relative_to((REPO / ".training-data" / "laya").resolve()) or output.exists() or not output.parent.is_dir():
            raise ValueError("new immutable review output must be under .training-data/laya")
        # Reject direct use of the upstream holdout partition by design.
        injection = load_jsonl(args.injection_stage / "train_candidate.jsonl")
        groups = [load_jsonl(p / "pii_review_candidates.jsonl") for p in args.pii_stage]
        blind, registry = prepare(injection, groups, per_class=args.per_class, per_pii_source=args.per_pii_source)
        output.mkdir(exist_ok=False)
        with (output / "blind-review-queue.jsonl").open("x", encoding="utf-8") as file:
            for row in blind:
                file.write(json.dumps(row, ensure_ascii=False) + "\n")
        (output / "review-source-key.json").write_text(json.dumps(registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({"status": registry["status"], "count": registry["count"],
                          "trainingEligible": False, "output": str(output)}))
        return 0
    except (ValueError, OSError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)[:200]}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
