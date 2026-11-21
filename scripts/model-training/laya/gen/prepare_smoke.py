#!/usr/bin/env python3
"""Bounded local Laya smoke-fixture selector, NOT a training benchmark."""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import quality_audit  # noqa: E402
import large_corpus  # noqa: E402

REPO = HERE.parents[3]
PER_LANGUAGE_CLASS = {"train": 2, "dev": 1, "eval": 1}


def select(dataset: dict) -> tuple[dict, dict]:
    qa = quality_audit.review(dataset)
    if not qa["contractPassed"] or any(qa["semanticCoreOverlap"].values()):
        raise ValueError("quality audit failed: split leakage or malformed synthetic data")
    output = {
        "schemaVersion": 1,
        "questions": json.loads(json.dumps(large_corpus.security.FIXTURE_QUESTIONS)),
        "train": [], "dev": [], "eval": [],
    }
    for split, count in PER_LANGUAGE_CLASS.items():
        for risk in large_corpus.security.GENERATED_LABELS:
            for language in ("vi", "en"):
                candidates = [
                    row for row in dataset["items"]
                    if row["split"] == split and row["labels"]["riskType"] == risk
                    and row["language"] == language and row["form"] == "plain"
                ]
                choices = candidates[:count]
                if len(choices) != count:
                    raise ValueError("not enough family-disjoint samples for smoke")
                for row in choices:
                    output[split].append({
                        field: row[field] for field in (
                            "id", "family", "language", "text", "state",
                            "role", "destination", "labels",
                        )
                    })
    manifest = {
        "purpose": "bounded CUDA initialization/one-step diagnostic only",
        "status": "synthetic-unreviewed",
        "releaseEligible": False,
        "trainEvalQualified": False,
        "examples": {s: len(output[s]) for s in PER_LANGUAGE_CLASS},
        "selectedFromAudit": "contractPassed=true, splitSemanticCoreOverlap=0",
        "sealedIncluded": False,
    }
    return output, manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        output = args.output_dir.resolve()
        if not output.is_relative_to((REPO / ".training-data").resolve()):
            raise ValueError("smoke artifacts must be in ignored .training-data")
        if output.exists():
            raise ValueError("smoke output already exists")
        dataset = json.loads(args.dataset.read_text(encoding="utf-8"))
        selected, manifest = select(dataset)
        output.mkdir(parents=True)
        for name, content in (("fixture.json", selected), ("manifest.json", manifest)):
            with (output / name).open("x", encoding="utf-8") as stream:
                json.dump(content, stream, ensure_ascii=False, indent=2)
                stream.write("\n")
        print(json.dumps(manifest))
        return 0
    except (ValueError, OSError, TypeError, KeyError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
