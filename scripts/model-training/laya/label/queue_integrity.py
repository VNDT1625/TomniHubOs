#!/usr/bin/env python3
"""Checksum snapshot of an unreviewed Laya train-only blind human review batch.

This is NOT a signature, identity verification, independent rating or gold.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import review  # noqa: E402
import review_workflow  # noqa: E402

KINDS = ("dataset", "queue", "rubric", "reviewer_one_blank", "reviewer_two_blank")
FORMAT = "laya.review-input-checksums.v1"


def _rubric_bytes(path: Path) -> bytes:
    """Pin the v1 rubric section only, not unrelated progress notes."""
    text = path.read_text(encoding="utf-8-sig")
    start = text.find("### 4.6 Label rubric v1")
    end = text.find("### 4.7 Metrics and gates", start + 1)
    if start < 0 or end < start:
        raise ValueError("canonical Laya rubric v1 section missing or changed")
    return text[start:end].replace("\\r\\n", "\\n").encode("utf-8")


def digest(path: Path, category: str = "") -> str:
    value = hashlib.sha256()
    if category == "rubric":
        value.update(_rubric_bytes(path))
    else:
        with path.open("rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                value.update(chunk)
    return value.hexdigest()


def check_inputs(paths: dict[str, Path]) -> int:
    if set(paths) != set(KINDS) or any(not path.is_file() for path in paths.values()):
        raise ValueError("five existing regular input files are required")
    blind = review_workflow._read_queue(paths["queue"])
    source, _ = review_workflow._load_source(paths["dataset"], blind)
    if any(row["split"] != "train" for row in source["items"]):
        raise ValueError("review must use unreviewed synthetic train only")
    expected = {row["id"] for row in blind}
    for key in ("reviewer_one_blank", "reviewer_two_blank"):
        path = paths[key]
        review._external(path)
        entries = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        ids = set()
        for row in entries:
            if not isinstance(row, dict) or set(row) != {"id", "labels"} or row["labels"] is not None:
                raise ValueError("reviewer sheet must have IDs and blank labels only")
            if not isinstance(row["id"], str) or row["id"] in ids:
                raise ValueError("duplicate or invalid reviewer ID")
            ids.add(row["id"])
        if ids != expected:
            raise ValueError("blank reviewer sheets must match blind queue IDs")
    _rubric_bytes(paths["rubric"])
    return len(blind)


def freeze(paths: dict[str, Path], output: Path) -> dict:
    review._external(output)
    if output.exists():
        raise ValueError("snapshot output must not exist")
    count = check_inputs(paths)
    manifest = {
        "format": FORMAT, "status": "awaiting_independent_human_reviews",
        "rubricHashScope": "canonical-section-4.6-only",
        "cases": count,
        "files": {name: {"path": str(paths[name].resolve()), "sha256": digest(paths[name], name)} for name in KINDS},
        "reviewersVerified": False, "reviewedGold": 0, "eligibleForSealed": False,
        "limitations": "Checksums are not signatures or independent human review.",
    }
    output.mkdir()
    with (output / "manifest.json").open("x", encoding="utf-8") as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    return manifest


def verify(manifest_path: Path) -> dict:
    review._external(manifest_path)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT or manifest.get("rubricHashScope") != "canonical-section-4.6-only":
        raise ValueError("invalid manifest format or rubric hashing scope")
    files = manifest.get("files")
    if not isinstance(files, dict) or set(files) != set(KINDS):
        raise ValueError("manifest needs five checksum entries")
    paths: dict[str, Path] = {}
    for name in KINDS:
        entry = files[name]
        if not isinstance(entry, dict) or set(entry) != {"path", "sha256"}:
            raise ValueError("invalid manifest entry")
        path = Path(entry["path"])
        if not path.is_absolute() or not path.is_file() or digest(path, name) != entry["sha256"]:
            raise ValueError(f"{name} changed or missing since snapshot")
        paths[name] = path
    count = check_inputs(paths)
    if count != manifest.get("cases"):
        raise ValueError("review case count changed")
    return {
        "status": "unreviewed_inputs_unchanged", "cases": count,
        "hashesMatch": True, "reviewedGold": 0, "eligibleForSealed": False,
        "limitations": "Cannot attest reviewer identity or independence.",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Local blind review input checksums, not human review")
    commands = parser.add_subparsers(dest="operation", required=True)
    create = commands.add_parser("freeze")
    for name in KINDS:
        create.add_argument("--" + name.replace("_", "-"), type=Path, required=True)
    create.add_argument("--out-dir", type=Path, required=True)
    confirm = commands.add_parser("verify")
    confirm.add_argument("--manifest", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        result = (
            freeze({name: getattr(args, name) for name in KINDS}, args.out_dir)
            if args.operation == "freeze" else verify(args.manifest)
        )
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())