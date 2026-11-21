#!/usr/bin/env python3
"""Offline source-isolation and duplicate audit; no external candidate is gold.

Detect exact overlaps with existing synthetic corpora, suspicious upstream
train/test near-duplicates and cross-split source template-family collisions.
No source text is written to reports, only aggregate counts.
"""
from __future__ import annotations

import argparse
import collections
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from import_public_security import norm_text, sha


def fingerprints(text: str) -> set[str]:
    tokens = re.findall(r"\w+", norm_text(text))
    tokens = [re.sub(r"\d+", "0", token) for token in tokens]
    if len(tokens) < 5:
        return {" ".join(tokens)} if tokens else set()
    return {" ".join(tokens[i:i + 4]) for i in range(len(tokens) - 3)}


def duplicate_audit(train: list[dict], holdout: list[dict], existing: list[dict] | None = None) -> dict:
    existing = existing or []
    known_norms = {norm_text(row["text"]) for row in existing}
    train_norms = {norm_text(row["text"]) for row in train}
    test_norms = {norm_text(row["text"]) for row in holdout}
    inter = train_norms & test_norms
    source_overlap = {
        "train": sum(norm_text(row["text"]) in known_norms for row in train),
        "holdout": sum(norm_text(row["text"]) in known_norms for row in holdout),
    }
    # Use a bounded inverted shingle index. This is a prefilter and can miss
    # paraphrases; preserve this caveat in the report.
    index: dict[str, list[int]] = collections.defaultdict(list)
    sampled = [fingerprints(row["text"]) for row in train]
    for i, grams in enumerate(sampled):
        for shingle in grams:
            index[shingle].append(i)
    suspect_count = 0
    max_similarity = 0.0
    for row in holdout:
        grams = fingerprints(row["text"])
        if not grams:
            continue
        rare = sorted(grams, key=lambda g: len(index.get(g, ())))[:8]
        candidates: set[int] = set()
        for gram in rare:
            docs = index.get(gram, [])
            if len(docs) <= 200:
                candidates.update(docs)
        if any(
            (similarity := len(grams & sampled[i]) / len(grams | sampled[i])) >= 0.82
            for i in candidates if sampled[i]
        ):
            suspect_count += 1
            max_similarity = 0.82  # threshold reached; do not leak text/pairs
    families_train = {r["originFamily"] for r in train}
    families_test = {r["originFamily"] for r in holdout}
    return {
        "status": "requires_human_review",
        "trainCount": len(train), "upstreamHoldoutCount": len(holdout),
        "exactTrainTestOverlap": len(inter),
        "exactOverlapWithExistingSynthetic": source_overlap,
        "nearDuplicateHoldoutCasesAtLeast082": suspect_count,
        "originFamilyOverlapCount": len(families_train & families_test),
        "originFamilyIsHeuristicNotSemanticIndependenceProof": True,
        "shingleAuditMayMissParaphrases": True,
        "goldCount": 0, "trainableNow": 0, "evaluationCertified": False,
    }


def load_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--stage-dir", type=Path, required=True)
    parser.add_argument("--exclude-dataset", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if not args.stage_dir.is_dir() or args.output.exists() or args.output.parent.resolve() != args.stage_dir.resolve():
            raise ValueError("audit output must be new within an existing stage directory")
        train = load_jsonl(args.stage_dir / "train_candidate.jsonl")
        holdout = load_jsonl(args.stage_dir / "upstream_holdout_quarantine.jsonl")
        existing = []
        if args.exclude_dataset:
            existing = json.loads(args.exclude_dataset.read_text(encoding="utf-8"))["items"]
        result = duplicate_audit(train, holdout, existing)
        result["stageSourceSHA256"] = sha((args.stage_dir / "audit.json").read_bytes())
        with args.output.open("x", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(json.dumps(result))
        return 0
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "error": str(exc)[:240]}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
