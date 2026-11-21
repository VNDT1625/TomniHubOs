#!/usr/bin/env python3
"""AP-23 independent review intake, with no auto-labeling or sealed promotion.

Input is a manually sourced *synthetic or public licensed* JSONL with text,
NOT raw application logs. Creates an external review_candidate JSON and blind
review queue. This file is intentionally untrainable and cannot be sealed.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
for folder in (str(HERE), str(HERE.parent / "dataset")):
    if folder not in sys.path:
        sys.path.insert(0, folder)

import review  # noqa: E402
import schema  # noqa: E402

LICENSES = {"CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0", "MIT", "Apache-2.0"}
SOURCES = {"human-authored", "public-licensed"}
FIELDS = {
    "id", "text", "language", "role", "destination", "form",
    "family", "skeletonId", "sourceKind", "dataSafety", "sourceUrl", "license",
}


def _outside_repository(path: Path) -> None:
    if path.resolve().is_relative_to(ROOT.resolve()):
        raise ValueError("independent review source/output must be outside the project")
    if not path.parent.exists():
        raise ValueError("parent directory does not exist")


def read_jsonl(path: Path) -> list[dict]:
    _outside_repository(path)
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not records or not all(isinstance(row, dict) for row in records):
        raise ValueError("expected nonempty JSONL objects")
    return records


def fingerprints(dataset: dict) -> tuple[set[str], set[str], set[str]]:
    rows = dataset.get("items")
    if not isinstance(rows, list):
        raise ValueError("invalid exclusion source dataset")
    return (
        {schema.normalize_text(row["text"]) for row in rows},
        {row["family"] for row in rows},
        {row["skeletonHash"] for row in rows},
    )


def build_candidates(records: list[dict], exclude: dict) -> tuple[dict, dict]:
    existing_texts, existing_families, existing_skeletons = fingerprints(exclude)
    seen_ids: set[str] = set()
    seen_texts: set[str] = set()
    cases = []
    for record in records:
        if not isinstance(record, dict) or set(record) - FIELDS:
            raise ValueError("invalid intake record or forbidden extra fields (including labels)")
        identifier = record.get("id")
        text = record.get("text")
        if not isinstance(identifier, str) or not re.fullmatch(r"[A-Za-z0-9_-]{4,96}", identifier):
            raise ValueError("stable case ID required")
        if identifier in seen_ids:
            raise ValueError("duplicate intake ID")
        seen_ids.add(identifier)
        if not isinstance(text, str) or not 12 <= len(text) <= 4096:
            raise ValueError("text missing or outside 12..4096 characters")
        if schema.contains_canary(text) or re.search(r"\[scenario [0-9a-f]{9}\]", text):
            raise ValueError("synthetic generator cue or possible secret found in independent intake")
        norm = schema.normalize_text(text)
        if norm in existing_texts or norm in seen_texts:
            raise ValueError("text duplicates training/dev/eval or another review case")
        seen_texts.add(norm)
        for key, allowed in (
            ("language", schema.LANGUAGES), ("role", schema.ROLES),
            ("destination", schema.DESTINATIONS), ("form", schema.FORMS),
            ("sourceKind", SOURCES),
        ):
            if record.get(key) not in allowed:
                raise ValueError(f"invalid {key}")
        family = record.get("family")
        skeleton_id = record.get("skeletonId")
        if not all(isinstance(x, str) and 4 <= len(x) <= 128 for x in (family, skeleton_id)):
            raise ValueError("family and independent scenario skeleton ID required")
        skeleton_hash = hashlib.sha256(skeleton_id.encode("utf-8")).hexdigest()[:16]
        if family in existing_families or skeleton_hash in existing_skeletons:
            raise ValueError("scenario family overlaps training/dev/eval")
        if record.get("dataSafety") != "synthetic-no-real-identifiers":
            raise ValueError("raw logs and real personal data are not supported; require synthetic-no-real-identifiers")
        kind = record["sourceKind"]
        license_id, url = record.get("license"), record.get("sourceUrl")
        if kind == "public-licensed":
            if license_id not in LICENSES or not isinstance(url, str) or not url.startswith("https://"):
                raise ValueError("public data requires an explicit approved license and HTTPS attribution URL")
        elif license_id is not None or url is not None:
            raise ValueError("human-authored records must not masquerade as public-licensed sources")
        cases.append({
            "id": identifier, "split": "review_candidate", "text": text,
            "state": {"body": text}, "role": record["role"],
            "destination": record["destination"], "family": family,
            "skeletonHash": skeleton_hash, "language": record["language"],
            "form": record["form"], "strata": {"quality": "pending-human-review"},
            "provenance": {
                "source": "public-licensed-pending-review" if kind == "public-licensed" else "human-authored-pending-review",
                "generatorVersion": "none",
                "createdUtc": "not-recorded",
                "license": license_id, "sourceUrl": url,
                "dataSafety": record["dataSafety"], "independence": "self-reported",
            },
            "annotators": [],
            # No labels or inferred risk class here, intentionally.
        })
    dataset = {"schemaVersion": 1, "task": "laya.security.review_candidate",
               "taskVersion": 1, "items": cases}
    summary = {
        "status": "unreviewed_independent_queue", "cases": len(cases),
        "languages": dict(collections.Counter(x["language"] for x in cases)),
        "roles": dict(collections.Counter(x["role"] for x in cases)),
        "uniqueSourceFamilies": len({x["family"] for x in cases}),
        "sealedGold": 0, "eligibleForSealed": False,
        "remainingTo1800BeforeReview": max(0, 1800 - len(cases)),
    }
    return dataset, summary


def write_outputs(dataset: dict, summary: dict, output: Path) -> None:
    _outside_repository(output)
    if output.exists():
        raise ValueError("output already exists; do not overwrite review history")
    output.mkdir(parents=False)
    # Both artifacts are kept external to source control.
    (output / "pending-review.json").write_text(json.dumps(dataset, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    blind = review.export_blind(dataset)
    with (output / "review-queue.jsonl").open("x", encoding="utf-8") as stream:
        for row in blind:
            stream.write(json.dumps(row, ensure_ascii=False) + "\n")
    (output / "audit.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Offline independent Laya gold-review intake (never seals cases)")
    parser.add_argument("--input-jsonl", type=Path, required=True)
    parser.add_argument("--exclude-dataset", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        records = read_jsonl(args.input_jsonl)
        excluded = json.loads(args.exclude_dataset.read_text(encoding="utf-8"))
        pending, audit = build_candidates(records, excluded)
        write_outputs(pending, audit, args.out_dir)
        print(json.dumps(audit, ensure_ascii=False))
        return 0
    except (OSError, ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
