#!/usr/bin/env python3
"""Small, fixed-cost train/dev/eval *diagnostic* on an audited synthetic source.

Exactly 60 plain train / 20 dev / 20 synthetic eval examples, all unique
families. Does not consume, register, construct, or resemble human sealed gold.
"""
from __future__ import annotations
import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
sys.path.insert(0, str(HERE))
import large_corpus  # noqa: E402
import quality_audit  # noqa: E402

COUNT_PER_RISK_LANGUAGE = {"train": 6, "dev": 2, "eval": 2}


def select(dataset: dict, counts: dict[str, int] | None = None) -> tuple[dict, dict]:
    counts = dict(COUNT_PER_RISK_LANGUAGE if counts is None else counts)
    if set(counts) != set(COUNT_PER_RISK_LANGUAGE) or any(type(count) is not int or count < 1 for count in counts.values()):
        raise ValueError("all train/dev/eval counts per risk-language must be positive integers")
    report = quality_audit.review(dataset)
    if not report["contractPassed"] or any(report["semanticCoreOverlap"].values()):
        raise ValueError("source does not satisfy semantic and contract QA")
    if any(row["provenance"].get("generatorVersion") != large_corpus.VERSION
           or row["provenance"].get("source") not in ("synthetic", "synthetic-hard-negative")
           for row in dataset["items"]):
        raise ValueError("only current synthetic-unreviewed source permitted")
    fixture = {
        "schemaVersion": 1, "questions": large_corpus.security.FIXTURE_QUESTIONS,
        "train": [], "dev": [], "eval": [],
    }
    for split, count in counts.items():
        for risk in large_corpus.security.GENERATED_LABELS:
            for lang in ("vi", "en"):
                options = [
                    row for row in dataset["items"]
                    if row["split"] == split and row["form"] == "plain"
                    and row["language"] == lang and row["labels"]["riskType"] == risk
                ]
                options = sorted(
                    options, key=lambda x: hashlib.sha256(
                        f"laya-diagnostic-pilot:{split}:{risk}:{lang}:{x['family']}".encode()
                    ).digest()
                )
                selection = options[:count]
                if len({item["family"] for item in selection}) != count:
                    raise ValueError("insufficient independent synthetic families")
                for row in selection:
                    fixture[split].append({name: row[name] for name in (
                        "id", "family", "language", "text", "state", "role", "destination", "labels"
                    )})
    families = {s: {x["family"] for x in fixture[s]} for s in COUNT_PER_RISK_LANGUAGE}
    for first, second in (("train", "dev"), ("train", "eval"), ("dev", "eval")):
        if families[first] & families[second]:
            raise ValueError("cross-split family leak")
    return fixture, {
        "purpose": "bounded 2GB RTX Laya diagnostic only, NO sealed evaluation",
        "sourceVersion": large_corpus.VERSION,
        "status": "synthetic-unreviewed",
        "cases": {split: len(fixture[split]) for split in COUNT_PER_RISK_LANGUAGE},
        "trainEvalQualified": False, "sealedGold": 0,
        "releaseEligible": False,
            "recommendedTrainingSteps": 4,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--train-per-risk-language", type=int, default=6)
    parser.add_argument("--dev-per-risk-language", type=int, default=2)
    parser.add_argument("--eval-per-risk-language", type=int, default=2)
    args = parser.parse_args(argv)
    try:
        dest = args.output_dir.resolve()
        if not dest.is_relative_to((REPO / ".training-data").resolve()) or dest.exists() or not dest.parent.is_dir():
            raise ValueError("output must be new folder within ignored .training-data")
        dataset = json.loads(args.dataset.read_text(encoding="utf-8"))
        fixture, report = select(dataset, {
            "train": args.train_per_risk_language,
            "dev": args.dev_per_risk_language,
            "eval": args.eval_per_risk_language,
        })
        dest.mkdir()
        for name, payload in (("fixture.json", fixture), ("manifest.json", report)):
            with (dest / name).open("x", encoding="utf-8") as handle:
                json.dump(payload, handle, ensure_ascii=False, indent=2)
                handle.write("\n")
        print(json.dumps(report))
        return 0
    except (OSError, ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())