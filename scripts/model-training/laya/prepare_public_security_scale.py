#!/usr/bin/env python3
"""Cross-source dedup and deterministic 50k-scale BLIND review intake.

NO labels inferred, NO test merged, NO model training, NO gold promotion.
Reads only original TRAIN subsets from pinned public datasets, and optionally
excludes existing synthetic corpus and one upstream injection holdout.
Output under ignored .training-data/laya is immutable with completion marker.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import heapq
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(HERE))
from import_public_security import norm_text  # noqa: E402

SOURCES = {
    "mirzaakhi": ("public-security-mirzaakhi-20261026", "train_candidate.jsonl", 5000),
    "deepset": ("public-security-deepset-train-scale-20261026", "review_candidates.jsonl", 1000),
    "notinject": ("public-security-notinject-train-scale-20261026", "review_candidates.jsonl", 1000),
    "wambosec": ("public-security-wambosec-train-scale-20261026", "review_candidates.jsonl", 6000),
    "neuralchemy": ("public-security-neuralchemy-train-scale-20261026", "review_candidates.jsonl", 5000),
    "nvidia": ("public-security-nvidia-full-train-20261026", "review_candidates.jsonl", 17000),
    "gretel": ("public-security-gretel-full-train-20261026", "review_candidates.jsonl", 11000),
    "actionrisk": ("public-security-action-risk-train-20261026", "review_candidates.jsonl", 8000),
}
VERSION = "public-security-review-scale-v2"
SOURCE_AUDITS = {
    "mirzaakhi": "mirzaakhi-prompt-injection-v1",
    "deepset": "deepset-prompt-injection-train",
    "notinject": "notinject-benign-train",
    "wambosec": "wambosec-prompt-injections-train",
    "neuralchemy": "neuralchemy-prompt-injection-core-train",
    "nvidia": "nvidia-nemotron-pii-full-train",
    "gretel": "gretel-finance-full-train",
    "actionrisk": "yannelli/cli-command-risk",
}



def signature(text: str) -> str:
    return hashlib.sha256(norm_text(text).encode("utf-8")).hexdigest()


def iter_jsonl(path: Path):
    if not path.is_file():
        raise ValueError("missing staged input: " + str(path))
    with path.open(encoding="utf-8") as file:
        for line in file:
            if line.strip():
                item = json.loads(line)
                if not isinstance(item, dict) or not isinstance(item.get("text"), str):
                    raise ValueError("staged record missing text")
                yield item


def stage_sources(root: Path, synthetic: Path | None = None) -> tuple[dict, dict, dict]:
    excluded = set()
    synthetic_count = 0
    if synthetic:
        material = json.loads(synthetic.read_text(encoding="utf-8"))
        for item in material.get("items", []):
            excluded.add(signature(item["text"]))
            synthetic_count += 1
    original_holdout = root / "public-security-mirzaakhi-20261026" / "upstream_holdout_quarantine.jsonl"
    heldout_hashes = {signature(row["text"]) for row in iter_jsonl(original_holdout)}
    exclude_all = excluded | heldout_hashes
    seen: set[str] = set()
    ranked: dict[str, list[tuple[str, str]]] = {}
    rejected = collections.Counter()
    total = collections.Counter()
    cross = collections.Counter()
    for name, (folder, filename, _) in SOURCES.items():
        directory = root / folder
        audit = json.loads((directory / "audit.json").read_text(encoding="utf-8"))
        if audit.get("source") != SOURCE_AUDITS[name]:
            raise ValueError("staged source manifest mismatch: " + name)
        if audit.get("trainingEligible", audit.get("trainableNow", 0)) not in (False, 0):
            raise ValueError("unexpected promoted training corpus")
        if (directory / "INCOMPLETE").exists():
            raise ValueError("source has incomplete ingestion receipt")
        rank = []
        for row in iter_jsonl(directory / filename):
            total[name] += 1
            split = row.get("sourceSplit") or row.get("origin", {}).get("sourceSplit")
            if split != "train":
                raise ValueError("source test sample appeared in train candidate file")
            if row.get("eligibleForTraining") is True or row.get("trainingEligible") is True:
                raise ValueError("unexpected preapproved model sample")
            digest = signature(row["text"])
            if digest in exclude_all:
                cross["collision_with_synthetic_or_heldout"] += 1
                rejected[name] += 1
                continue
            if digest in seen:
                cross["cross_source_or_internal_duplicate"] += 1
                rejected[name] += 1
                continue
            seen.add(digest)
            rank.append((hashlib.sha256((VERSION + ":" + name + ":" + row["id"]).encode()).hexdigest(), row["id"]))
        ranked[name] = rank
    return {
        "ranked": ranked, "total": dict(total), "rejected": dict(rejected),
        "unique": len(seen),
        "syntheticExcludedCount": synthetic_count,
        "heldoutExcludedCount": len(heldout_hashes),
        "collisions": dict(cross),
    }, excluded, heldout_hashes


def prepare(root: Path, out_dir: Path, *, synthetic: Path | None = None,
            quotas: dict[str, int] | None = None) -> dict:
    if out_dir.exists() or not out_dir.parent.is_dir() or not out_dir.resolve().is_relative_to(root.resolve()):
        raise ValueError("output must be a new ignored security staging directory")
    status, excluded, heldout = stage_sources(root, synthetic)
    req = {name: maximum for name, (_, _, maximum) in SOURCES.items()}
    if quotas:
        if set(quotas) != set(req) or any(type(x) is not int or x < 0 or x > req[name] for name, x in quotas.items()):
            raise ValueError("unapproved source quotas")
        req = dict(quotas)
    selection = {
        name: {rid for _, rid in sorted(status["ranked"][name])[:req[name]]}
        for name in req
    }
    out_dir.mkdir(exist_ok=False)
    marker = out_dir / "INCOMPLETE"
    marker.write_text("Review-only staging incomplete: never train from this directory.\n", encoding="utf-8")
    total_written = 0
    counts = collections.Counter()
    labels = collections.Counter()
    provenance = collections.Counter()
    review_file = out_dir / "blind_review_queue.jsonl"
    keys_file = out_dir / "review_provenance_key.jsonl"
    with review_file.open("x", encoding="utf-8") as blind, keys_file.open("x", encoding="utf-8") as key:
        for name, (folder, filename, _) in SOURCES.items():
            for row in iter_jsonl(root / folder / filename):
                if row["id"] not in selection[name]:
                    continue
                source_id = row["id"]
                key_id = "review_" + hashlib.sha256((VERSION + ":" + source_id).encode()).hexdigest()[:24]
                blind.write(json.dumps({
                    "id": key_id, "text": row["text"],
                    "language": row.get("language", "unknown"),
                    "role": None, "destination": None,
                    "missingContext": True, "needsIndependentAnnotation": True,
                    "labelQuestions": ["riskType", "isCredentialLeak", "isPrivateData"],
                    "sealedGold": False, "trainingEligible": False,
                }, ensure_ascii=False) + "\n")
                source = row.get("origin") or {}
                key.write(json.dumps({
                    "id": key_id, "source": name, "originalId": source_id,
                    "sourceSplit": "train", "sourceRevision": source.get("revision"),
                    "licenseClaim": source.get("licenseClaim", row.get("license", row.get("licenseMetadata"))),
                    "originalLabelProposal": row.get("proposedRiskType"),
                    "reportedPiiTypes": row.get("reportedPiiSpanTypes", row.get("evidence", {}).get("reportedPiiSpanTypes")),
                    "annotationNotCompleted": True,
                }, ensure_ascii=False) + "\n")
                counts[name] += 1
                total_written += 1
                if row.get("proposedRiskType"):
                    labels[row["proposedRiskType"]] += 1
                else:
                    labels["unlabeled_PII_context"] += 1
                provenance[row.get("language", "unknown")] += 1
    report = {
        "status": "UNREVIEWED_PUBLIC_SECURITY_BLIND_INTAKE_ONLY",
        "schemaVersion": VERSION,
        "sourceTotals": status["total"], "uniqueAfterExactCrossSourceAndExclusion": status["unique"],
        "sourceRejectedForOverlap": status["rejected"], "collisionAudit": status["collisions"],
        "previousSyntheticExcludedRecords": status["syntheticExcludedCount"],
        "originalUpstreamTestExcludedRecords": status["heldoutExcludedCount"],
        "blindReviewCount": total_written,
        "blindReviewBySource": dict(counts),
        "upstreamLabelProposalsInSeparateKey": dict(labels),
        "languageDistribution": dict(provenance),
        "sourceOriginalTestNeverMerged": True,
        "knownSemanticFamilyIndependenceEstablished": False,
        "semanticNearDuplicateAuditStillNeeded": True,
        "licenseHumanReviewRequired": True,
        "needsTwoIndependentReviewersForGold": True,
        "trainableThreeHeadRows": 0, "sealedGold": 0,
        "warning": "50k review intake is NOT 50k train-ready examples: neither PII egress nor binary labels are inferred.",
    }
    (out_dir / "audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    marker.unlink()
    return report


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--synthetic-exclude", type=Path)
    args = parser.parse_args(argv)
    try:
        root = REPO / ".training-data" / "laya"
        report = prepare(root, args.out_dir, synthetic=args.synthetic_exclude)
        print(json.dumps({"status": report["status"],
                          "uniqueCandidates": report["uniqueAfterExactCrossSourceAndExclusion"],
                          "reviewCount": report["blindReviewCount"],
                          "bySource": report["blindReviewBySource"],
                          "trainable": 0, "sealedGold": 0,
                          "audit": str(args.out_dir / "audit.json")}, ensure_ascii=False))
        return 0
    except (ValueError, OSError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "error": str(exc)[:250]}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())