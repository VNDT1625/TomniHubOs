#!/usr/bin/env python3
"""Generate a blind, balanced HUMAN-review queue from synthetic TRAIN cases.

Never uses sealed/eval/dev as training gold; never promotes synthetic labels.
The queue intentionally hides the generator gold and class distribution.
All review files are stored outside the source repository.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import random
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "gen"))
import large_corpus  # noqa: E402
import review  # noqa: E402


def sample_cases(dataset: dict, *, per_class_language: int = 10, seed: int = 20261017) -> tuple[dict, dict]:
    if per_class_language < 2 or per_class_language > 100 or per_class_language % 2:
        raise ValueError("per-class-language sample count must be even and between 2 and 100")
    rows = review._source_rows(dataset)
    if not rows or any(row.get("provenance", {}).get("generatorVersion") != large_corpus.VERSION for row in rows):
        raise ValueError("review sampling requires an up-to-date synthetic-only corpus")
    selected = []
    for risk in large_corpus.security.GENERATED_LABELS:
        for language in ("vi", "en"):
            base = [
                row for row in rows
                if row["split"] == "train"
                and row["language"] == language
                and row["form"] == "plain"
                and row["labels"]["riskType"] == risk
            ]
            def choose(options: list[dict], amount: int) -> list[dict]:
                ranked = sorted(
                    options,
                    key=lambda item: hashlib.sha256(
                        f"{seed}:{item['family']}".encode("utf-8")
                    ).hexdigest(),
                )
                chosen = []
                known_families = set()
                for row in ranked:
                    if row["family"] not in known_families:
                        known_families.add(row["family"])
                        chosen.append(row)
                    if len(chosen) >= amount:
                        break
                if len(chosen) != amount:
                    raise ValueError("not enough independent train families to make review queue")
                return chosen
            if risk == "none":
                hard = [row for row in base if row["strata"].get("hardNegative") is True]
                easy = [row for row in base if row["strata"].get("hardNegative") is not True]
                selected.extend(choose(hard, per_class_language // 2))
                selected.extend(choose(easy, per_class_language // 2))
            else:
                selected.extend(choose(base, per_class_language))
    seen = {row["family"] for row in selected}
    if len(seen) != len(selected):
        raise ValueError("review pack leaked an augmentation family")
    proposed = {"schemaVersion": 1, "task": "laya.security.synthetic.train.review",
                "items": selected}
    preview = review.export_blind(proposed)
    # Sorting by class in the exported queue compromises blind review.
    # Shuffle with a domain-separated seed and never expose generator labels.
    random.Random(f"laya-blind-queue:{seed}").shuffle(preview)
    if any("labels" in item for item in preview):
        raise ValueError("review queue leaked generator labels")
    summary = {
        "status": "blind_synthetic_train_review_queue",
        "syntheticOnly": True, "reviewedByHumans": False, "sealedGold": 0,
        "examples": len(preview), "uniqueTrainFamilies": len(seen),
        "languageCounts": dict(collections.Counter(row["language"] for row in selected)),
        "generatorVersion": large_corpus.VERSION,
        "seed": seed,
        "perClassLanguage": per_class_language,
    }
    return {"queue": preview, "metadata": summary}, summary


def write_queue(pack: dict, output: Path) -> None:
    review._external(output)
    if output.exists():
        raise ValueError("review pack directory already exists")
    output.mkdir(parents=False)
    with (output / "blind-train-review.jsonl").open("x", encoding="utf-8") as stream:
        for row in pack["queue"]:
            stream.write(json.dumps(row, ensure_ascii=False) + "\n")
    with (output / "manifest.json").open("x", encoding="utf-8") as stream:
        json.dump(pack["metadata"], stream, ensure_ascii=False, indent=2)
        stream.write("\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Prepare small, blind synthetic train review batches")
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--per-class-language", type=int, default=10)
    parser.add_argument("--seed", type=int, default=20261017)
    args = parser.parse_args(argv)
    try:
        dataset = json.loads(args.dataset.read_text(encoding="utf-8"))
        pack, report = sample_cases(dataset, per_class_language=args.per_class_language, seed=args.seed)
        write_queue(pack, args.out_dir)
        print(json.dumps(report, ensure_ascii=False))
        return 0
    except (ValueError, OSError, TypeError, KeyError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())