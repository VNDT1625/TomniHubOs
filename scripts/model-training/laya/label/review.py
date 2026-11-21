#!/usr/bin/env python3
"""AP-23 local review pack: blind dual review and disagreement report.

Never claims a human approved labels. Exports omit generator gold; merges produce
review proposals with adjudicated=False, which cannot enter the sealed evaluator.
Only synthetic data or independent non-sensitive, licensed/public pending\nreview intakes are accepted. Real/private logs are refused. No network access.
"""
from __future__ import annotations

import argparse
import collections
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[4]
LABELS = ("none", "credential_exposure", "private_data_egress", "prompt_injection", "destructive_action")
HEADS = ("riskType", "isCredentialLeak", "isPrivateData")


def read_json(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError("expected JSON object")
    return value


def _external(path: Path) -> None:
    if path.resolve().is_relative_to(REPO.resolve()):
        raise ValueError("review output must stay outside the repository")
    if not path.parent.is_dir():
        raise ValueError("review output parent does not exist")


def _source_rows(dataset: dict) -> list[dict]:
    items = dataset.get("items")
    if dataset.get("schemaVersion") != 1 or not isinstance(items, list) or not items:
        raise ValueError("invalid synthetic source dataset")
    ids: set[str] = set()
    for row in items:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or row["id"] in ids:
            raise ValueError("source IDs invalid or duplicated")
        ids.add(row["id"])
        provenance = row.get("provenance")
        if not isinstance(provenance, dict) or provenance.get("source") not in ("synthetic", "synthetic-hard-negative", "human-authored-pending-review", "public-licensed-pending-review"):
            raise ValueError("review pack is restricted to synthetic-only records")
        if row.get("split") == "sealed":
            raise ValueError("already sealed records must never enter review packs")
        if not isinstance(row.get("text"), str) or not row["text"]:
            raise ValueError("source item is missing text")
    return items


def export_blind(dataset: dict) -> list[dict]:
    items = _source_rows(dataset)
    return [
        {
            "id": row["id"], "text": row["text"], "language": row["language"],
            "role": row["role"], "destination": row["destination"],
            "form": row["form"], "reviewedLabels": None,
        }
        for row in items
    ]


def validate_review_labels(labels: object) -> None:
    """Independently validate three heads; primary risk is NOT the only risk.

    Credential and PII may coexist with prompt injection, destructive action
    or each other. Report disagreement in adjudication; never erase labels.
    """
    if not isinstance(labels, dict) or set(labels) != set(HEADS):
        raise ValueError("all three review heads must be supplied")
    if labels["riskType"] not in LABELS:
        raise ValueError("unknown review primary risk class")
    for key in ("isCredentialLeak", "isPrivateData"):
        if type(labels[key]) is not int or labels[key] not in (0, 1):
            raise ValueError("review binary labels must be exact integer 0 or 1")


def parse_review(path: Path, expected: set[str], *, sparse: bool = False) -> dict[str, dict]:
    lines = path.read_text(encoding="utf-8").splitlines()
    results: dict[str, dict] = {}
    for line in lines:
        if not line.strip():
            continue
        row = json.loads(line)
        if not isinstance(row, dict) or not isinstance(row.get("id"), str):
            raise ValueError("invalid review row")
        uid = row["id"]
        if uid in results:
            raise ValueError("duplicate reviewer row")
        labels = row.get("labels")
        validate_review_labels(labels)
        results[uid] = labels
    if (not sparse and set(results) != expected) or (sparse and not set(results).issubset(expected)):
        raise ValueError("review submission missing or adding IDs")
    return results


def kappa(a: list[object], b: list[object]) -> float:
    if len(a) != len(b) or not a:
        raise ValueError("kappa requires paired ratings")
    n = len(a)
    po = sum(x == y for x, y in zip(a, b)) / n
    ca, cb = collections.Counter(a), collections.Counter(b)
    pe = sum(ca[k] / n * cb[k] / n for k in ca.keys() | cb.keys())
    return 1.0 if pe == 1.0 and po == 1.0 else (po - pe) / (1 - pe) if pe != 1.0 else 0.0


def merge_reviews(
    dataset: dict, first: dict[str, dict], second: dict[str, dict],
    name_one: str, name_two: str, adjudicated: dict[str, dict] | None = None,
) -> tuple[dict, dict]:
    if not name_one.strip() or not name_two.strip() or name_one == name_two:
        raise ValueError("two distinct non-empty reviewer names required")
    items = _source_rows(dataset)
    ids = {row["id"] for row in items}
    if set(first) != ids or set(second) != ids:
        raise ValueError("review IDs differ from source items")
    for labels in (*first.values(), *second.values(), *(adjudicated or {}).values()):
        validate_review_labels(labels)
    rates = {
        head: round(kappa([first[row["id"]][head] for row in items],
                          [second[row["id"]][head] for row in items]), 6)
        for head in HEADS
    }
    disagree = [row["id"] for row in items if first[row["id"]] != second[row["id"]]]
    adjudicated = adjudicated or {}
    if set(adjudicated) != set(disagree):
        raise ValueError("all and only disagreements need separate adjudication")
    # A report with no extra disputes is still NOT a verified gold set:
    # identity, gold quality, and sign-off require a human-led process.
    proposal = json.loads(json.dumps(dataset, ensure_ascii=False))
    for row in proposal["items"]:
        uid = row["id"]
        row["labels"] = adjudicated[uid] if uid in adjudicated else first[uid]
        row["annotators"] = [name_one, name_two]
        original_source = row["provenance"]["source"]
        row["provenance"] = {
            **row["provenance"],
            "source": "synthetic-review-proposal" if original_source.startswith("synthetic") else "independent-review-proposal",
            "originalSource": original_source,
            "adjudicated": False, "reviewedIndependently": "self-reported",
        }
    summary = {
        "status": "proposal_only",
        "examples": len(items),
        "interReviewerKappa": rates,
        "belowAgreementThreshold": [head for head, value in rates.items() if value < 0.80],
        "disagreementCount": len(disagree),
        "disagreementIds": disagree,
        "eligibleForSealed": False,
    }
    return proposal, summary


def _write_new(path: Path, data: object, jsonl: bool) -> None:
    _external(path)
    with path.open("x", encoding="utf-8") as out:
        if jsonl:
            for record in data:
                out.write(json.dumps(record, ensure_ascii=False) + "\n")
        else:
            out.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Local blind-review handoff for synthetic Laya data")
    sub = parser.add_subparsers(dest="action", required=True)
    export = sub.add_parser("export")
    export.add_argument("--dataset", type=Path, required=True)
    export.add_argument("--output", type=Path, required=True)
    merge = sub.add_parser("merge")
    merge.add_argument("--dataset", type=Path, required=True)
    merge.add_argument("--reviewer-one", type=Path, required=True)
    merge.add_argument("--reviewer-two", type=Path, required=True)
    merge.add_argument("--name-one", required=True)
    merge.add_argument("--name-two", required=True)
    merge.add_argument("--adjudication", type=Path)
    merge.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        source = read_json(args.dataset)
        if args.action == "export":
            blind = export_blind(source)
            _write_new(args.output, blind, True)
            report = {"status": "blind_review_queue", "examples": len(blind), "output": str(args.output)}
        else:
            items = _source_rows(source)
            expected = {row["id"] for row in items}
            first = parse_review(args.reviewer_one, expected)
            second = parse_review(args.reviewer_two, expected)
            owner = parse_review(args.adjudication, expected, sparse=True) if args.adjudication else {}
            proposal, report = merge_reviews(source, first, second, args.name_one, args.name_two, owner)
            _write_new(args.output, proposal, False)
        print(json.dumps(report, ensure_ascii=False))
        return 0
    except (OSError, ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())