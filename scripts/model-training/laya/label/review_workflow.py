#!/usr/bin/env python3
"""AP-23 local *human* label verification handoff for synthetic TRAIN cases.

prepare -> independent blank submissions, no generator labels.
compare -> agreement, disagreements and candidate label-noise report. No
source gold is disclosed before both complete submissions are supplied.

Reviewers must fill labels themselves. Signatures/identity/independence
cannot be certified by this CLI. Never promotes reviewed proposals to gold,
sealed evaluation, or a production model. No network or user-log access.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import review

LABELS = review.LABELS
HEADS = review.HEADS


def _read_queue(path: Path) -> list[dict]:
    review._external(path)
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not records or any(not isinstance(row, dict) for row in records):
        raise ValueError("review queue must be nonempty JSONL objects")
    ids: set[str] = set()
    for row in records:
        if set(row) != {"id", "text", "language", "role", "destination", "form", "reviewedLabels"}:
            raise ValueError("blind review queue contains unexpected fields or missing context")
        uid = row["id"]
        if not isinstance(uid, str) or not uid or uid in ids:
            raise ValueError("blank or duplicate review queue ID")
        if row["reviewedLabels"] is not None:
            raise ValueError("blind review queue must never carry prefilled labels")
        if not isinstance(row["text"], str) or not row["text"]:
            raise ValueError("review text missing")
        ids.add(uid)
    return records


def _load_source(corpus_path: Path | dict, queue: list[dict]) -> tuple[dict, dict[str, dict]]:
    dataset = review.read_json(corpus_path) if isinstance(corpus_path, Path) else corpus_path
    rows = review._source_rows(dataset)
    ids = {row["id"] for row in queue}
    selected = [row for row in rows if row["id"] in ids]
    if len(selected) != len(queue):
        raise ValueError("review queue contains unknown or removed IDs")
    actual = {row["id"]: row for row in selected}
    for entry in queue:
        source = actual[entry["id"]]
        if source.get("split") != "train" or source.get("provenance", {}).get("source") not in ("synthetic", "synthetic-hard-negative"):
            raise ValueError("human synthetic audit only accepts unreviewed train cases")
        expected = {
            "id": source["id"], "text": source["text"], "language": source["language"],
            "role": source["role"], "destination": source["destination"],
            "form": source["form"], "reviewedLabels": None,
        }
        if entry != expected:
            raise ValueError("queue changed since corpus creation or contains hidden generator fields")
    return {"schemaVersion": 1, "task": "laya.security.synthetic.train.review", "items": selected}, actual


def _new_dir(path: Path) -> None:
    review._external(path)
    if path.exists():
        raise ValueError("review output directory already exists; refuse overwrite")
    path.mkdir()


def _jsonl(path: Path, records: list[dict]) -> None:
    with path.open("x", encoding="utf-8") as stream:
        for row in records:
            stream.write(json.dumps(row, ensure_ascii=False) + "\n")


def _json(path: Path, payload: dict) -> None:
    with path.open("x", encoding="utf-8") as stream:
        json.dump(payload, stream, ensure_ascii=False, indent=2)
        stream.write("\n")


def make_templates(queue: list[dict], output: Path) -> dict:
    # Each reviewer uses a *separate copy* of a blank template, then submits
    # independently. A shared folder alone cannot enforce actual independence.
    _new_dir(output)
    rows = [{"id": row["id"], "labels": None} for row in queue]
    _jsonl(output / "reviewer-one.blank.jsonl", rows)
    _jsonl(output / "reviewer-two.blank.jsonl", rows)
    summary = {
        "status": "awaiting_independent_human_review", "cases": len(queue),
        "blankLabels": True, "reviewersVerified": False, "sealedGold": 0,
        "eligibleForSealed": False,
        "instructions": (
            "Each rater reads the blind queue privately and replaces labels:null "
            "with riskType, isCredentialLeak, isPrivateData. Neither rater sees "
            "generator labels or the other rater's completed submission."
        ),
    }
    _json(output / "manifest.json", summary)
    return summary


def _validate_rating(label: dict) -> None:
    # Both binary heads are independently reviewed, including co-occurring
    # credential/PII signals that are not the primary risk class.
    review.validate_review_labels(label)


def compare(
    source: dict, queue: list[dict], first: dict[str, dict], second: dict[str, dict],
    name_one: str, name_two: str, decisions: dict[str, dict] | None = None,
) -> tuple[dict, list[dict], dict | None]:
    if not name_one.strip() or not name_two.strip() or name_one == name_two:
        raise ValueError("two different, non-empty human reviewer names required")
    items = source["items"]
    ids = {row["id"] for row in items}
    if set(first) != ids or set(second) != ids:
        raise ValueError("both completed review files must include exactly every queue ID")
    for labels in (*first.values(), *second.values(), *(decisions or {}).values()):
        _validate_rating(labels)
    kappa = {
        head: round(review.kappa(
            [first[row["id"]][head] for row in items],
            [second[row["id"]][head] for row in items],
        ), 6)
        for head in HEADS
    }
    conflicts = [row for row in queue if first[row["id"]] != second[row["id"]]]
    tasks = [
        {
            **row,
            "reviewerOneLabels": first[row["id"]],
            "reviewerTwoLabels": second[row["id"]],
            "adjudicatedLabels": None,
        }
        for row in conflicts
    ]
    decisions = decisions or {}
    if set(decisions) - {row["id"] for row in conflicts}:
        raise ValueError("adjudication contains IDs not present in disagreements")
    completed = len(decisions) == len(conflicts)
    # Do NOT compare against generator labels or leak per-class mislabels
    # until every independent review + required adjudication exists.
    proposal = None
    mismatch_counts = None
    if completed:
        proposal, _ = review.merge_reviews(source, first, second, name_one, name_two, decisions)
        diff = [
            (original["labels"]["riskType"], revised["labels"]["riskType"])
            for original, revised in zip(items, proposal["items"])
            if original["labels"] != revised["labels"]
        ]
        mismatch_counts = {
            "comparedAgainstUnreviewedGeneratorLabels": True,
            "disagreementsWithGenerator": len(diff),
            "byGeneratorRiskClass": dict(sorted(collections.Counter(before for before, _ in diff).items())),
            "notGoldAndNotModelAccuracy": True,
        }
    report = {
        "status": "review_proposal_only" if completed else "awaiting_human_adjudication",
        "cases": len(queue), "twoSubmissionsProvided": True,
        "reviewerIdentitiesSelfReported": [name_one, name_two],
        "independenceVerified": False,
        "interReviewerKappa": kappa,
        "belowAgreementThreshold": [head for head, value in kappa.items() if value < 0.80],
        "disagreementCount": len(conflicts), "adjudicatedDisagreements": len(decisions),
        "pendingDisagreements": len(conflicts) - len(decisions),
        "generatorComparison": mismatch_counts,
        "reviewedGold": 0, "eligibleForSealed": False,
        "trainOnlyNoSealedAccess": True,
    }
    return report, tasks, proposal


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Safe human-only blind-review protocol for Laya")
    sub = parser.add_subparsers(dest="action", required=True)
    prepare = sub.add_parser("prepare")
    prepare.add_argument("--queue", type=Path, required=True)
    prepare.add_argument("--dataset", type=Path, required=True)
    prepare.add_argument("--out-dir", type=Path, required=True)
    verify = sub.add_parser("compare")
    verify.add_argument("--queue", type=Path, required=True)
    verify.add_argument("--dataset", type=Path, required=True)
    verify.add_argument("--reviewer-one", type=Path, required=True)
    verify.add_argument("--reviewer-two", type=Path, required=True)
    verify.add_argument("--name-one", required=True)
    verify.add_argument("--name-two", required=True)
    verify.add_argument("--adjudication", type=Path)
    verify.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        queue = _read_queue(args.queue)
        if args.action == "prepare":
            _load_source(args.dataset, queue)
            report = make_templates(queue, args.out_dir)
        else:
            # Check queue hash-equivalence against original source before accepting
            # labels. Reviewer files stay outside the repo.
            source, _ = _load_source(args.dataset, queue)
            ids = {row["id"] for row in queue}
            for path in (args.reviewer_one, args.reviewer_two):
                review._external(path)
            first = review.parse_review(args.reviewer_one, ids)
            second = review.parse_review(args.reviewer_two, ids)
            adjudications = {}
            if args.adjudication:
                review._external(args.adjudication)
                adjudications = review.parse_review(args.adjudication, ids, sparse=True)
            report, disagreements, proposal = compare(
                source, queue, first, second, args.name_one, args.name_two, adjudications,
            )
            _new_dir(args.out_dir)
            _json(args.out_dir / "review-report.json", report)
            _jsonl(args.out_dir / "disagreements.jsonl", disagreements)
            if proposal:
                _json(args.out_dir / "review-proposal-not-gold.json", proposal)
        print(json.dumps(report, ensure_ascii=False))
        return 0
    except (OSError, TypeError, KeyError, ValueError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())