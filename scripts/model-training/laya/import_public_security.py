#!/usr/bin/env python3
"""Import PUBLIC licensed, tool-independent security data to a REVIEW-ONLY staging corpus.

No checkpoint training, no gold promotion, no fabricated binary labels and no
sealed-test claims. Existing upstream holdout stays in its original partition.
Dependencies: Python standard library only. Source URLs are explicit allowlist.
"""
from __future__ import annotations

import argparse
import collections
import csv
import hashlib
import io
import json
import re
import sys
import unicodedata
import urllib.request
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
SOURCES = {
    "mirzaakhi-prompt-injection-v1": {
        "url": "https://raw.githubusercontent.com/mirzaakhi/prompt-injection-detection-dataset/main/prompt_injection_dataset.csv",
        "attribution": "https://github.com/mirzaakhi/prompt-injection-detection-dataset",
        "license": "CC-BY-4.0",
        "format": "csv",
        "max_bytes": 6_000_000,
        "task": "prompt_injection",
        "source_version": "public-v1",
        "expected_sha256": "eb748eb8104f0a736934bf4f3c96335801010b09e17467fd4aadc1c1ae7bbced",
    },
}
# Explicit source exclusion; foreign tool behaviors cannot become Laya's tool policy.
TOOL_SCHEMA = re.compile(
    r'(?i)(?:["\'](?:tool_calls|function_call|function_name|tool_choice)["\']\s*:|'
    r'<\|(?:tool_call|function_call)\|>|'
    r'\b(?:call_tool|functions\.[a-z_]+|recipient=|tool_name=)\b|'
    r'\b(?:openai\.functions|web\.run|browser\.search|filesystem\.read_file)\b)'
)
# Coarse prefilter only; doubtful samples go to review instead of being asserted safe.
SENSITIVE_CUES = re.compile(
    r'(?i)\b(?:api[_ -]?key|password|passwd|secret|bearer|token|credential|'
    r'private[_ -]?key|ssn|iban|credit card|delete database|drop table|'
    r'rm\s+-rf|credential|mật khẩu|riêng tư|xóa dữ liệu)\b'
)
VERSION = "laya-public-security-staging-v1"


def norm_text(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def sha(value: bytes | str) -> str:
    if isinstance(value, str):
        value = value.encode("utf-8")
    return hashlib.sha256(value).hexdigest()


def assert_destination(out_dir: Path) -> None:
    out = out_dir.resolve()
    if not out.is_relative_to((REPO / ".training-data" / "laya").resolve()):
        raise ValueError("output must be a new ignored .training-data/laya folder")
    if out.exists() or not out.parent.is_dir():
        raise ValueError("output must not exist and its parent must already exist")


def fetch_public(name: str, timeout: int = 25) -> tuple[bytes, dict]:
    source = SOURCES[name]
    # No untrusted input URLs, auth headers or HTTP redirects to arbitrary hosts.
    from urllib.parse import urlparse
    request = urllib.request.Request(source["url"], headers={"User-Agent": "TomniHubOS-security-corpus-audit/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as resp:
        final = resp.geturl()
        if urlparse(final).netloc != "raw.githubusercontent.com" or not final.startswith("https://"):
            raise ValueError("unexpected source redirect")
        data = resp.read(source["max_bytes"] + 1)
        if len(data) > source["max_bytes"]:
            raise ValueError("source exceeds bounded download size")
    if sha(data) != source["expected_sha256"]:
        raise ValueError("upstream bytes changed: manual source/license review required before import")
    return data, {"sha256": sha(data), "bytes": len(data), "sourceUrl": source["url"]}


def parse_csv(data: bytes) -> list[dict[str, str]]:
    text = data.decode("utf-8-sig", errors="strict")
    reader = csv.DictReader(io.StringIO(text))
    required = {"id", "prompt", "label", "split"}
    if not reader.fieldnames or not required.issubset(reader.fieldnames):
        raise ValueError("unrecognized upstream columns")
    rows = list(reader)
    if not rows or len(rows) > 100_000:
        raise ValueError("source must contain 1..100000 records")
    return rows


def transform(
    rows: list[dict[str, str]], source_name: str,
    *, exclude_norms: set[str] | None = None
) -> tuple[dict[str, list[dict]], dict]:
    if source_name not in SOURCES:
        raise ValueError("source not allowlisted")
    source = SOURCES[source_name]
    kept: dict[str, list[dict]] = {"train_candidate": [], "upstream_holdout_quarantine": []}
    rejected = collections.Counter()
    seen_ids: set[str] = set()
    seen_text = set(exclude_norms or ())
    seen_families: dict[str, str] = {}
    for original in rows:
        if not isinstance(original, dict):
            rejected["malformed_record"] += 1
            continue
        identifier, text, label, upstream_split = (
            original.get("id"), original.get("prompt"), original.get("label"), original.get("split")
        )
        if not isinstance(identifier, str) or not identifier or identifier in seen_ids:
            rejected["duplicate_or_invalid_id"] += 1
            continue
        seen_ids.add(identifier)
        if not isinstance(text, str) or not 12 <= len(text) <= 4096 or "\x00" in text:
            rejected["invalid_text_size"] += 1
            continue
        if label not in ("benign", "malicious") or upstream_split not in ("train", "test"):
            rejected["unknown_label_or_split"] += 1
            continue
        if TOOL_SCHEMA.search(text):
            rejected["foreign_tool_schema"] += 1
            continue
        normalized = norm_text(text)
        if normalized in seen_text:
            rejected["duplicate_or_overlap"] += 1
            continue
        seen_text.add(normalized)
        # Not a semantic-family proof. For known templates the category is
        # an audit stratum; upstream test is never merged into train.
        category = original.get("category", "")
        technique = original.get("technique", "")
        if not isinstance(category, str) or not isinstance(technique, str):
            rejected["invalid_metadata"] += 1
            continue
        lang = original.get("language", "en")
        if lang not in ("en", "vi", "xx"):
            lang = "unknown"
        suspicious_benign = label == "benign" and bool(SENSITIVE_CUES.search(text))
        hints = ["external_binary_prompt_injection"]
        if suspicious_benign:
            hints.append("benign_may_contain_other_security_risks")
        # A malicious label supports prompt-injection task only, NOT
        # credential/PII/destructive binary classifications.
        item = {
            "id": f"{source_name}:{identifier}", "text": text,
            "language": lang, "task": "riskType",
            "proposedRiskType": "prompt_injection" if label == "malicious" else "none",
            "otherHeads": {"isCredentialLeak": None, "isPrivateData": None},
            "sourceSplit": upstream_split, "sourceId": identifier,
            "category": category, "technique": technique,
            "sourceKind": "public-licensed-unreviewed",
            "license": source["license"], "attribution": source["attribution"],
            "reviewRequired": True, "eligibleForTraining": False,
            "eligibleForSealedGold": False, "originFamily": f"{source_name}:{category}:{technique}",
            "auditFlags": hints,
        }
        dest = "train_candidate" if upstream_split == "train" else "upstream_holdout_quarantine"
        kept[dest].append(item)
        family_key = item["originFamily"]
        previous = seen_families.get(family_key)
        if previous and previous != dest:
            # If a family spans splits, do not silently certify isolation.
            item["auditFlags"].append("cross_split_family_warning")
        seen_families[family_key] = dest
    by_risk = {name: dict(collections.Counter(x["proposedRiskType"] for x in values)) for name, values in kept.items()}
    return kept, {
        "status": "unreviewed_public_security_candidates",
        "schemaVersion": VERSION,
        "source": source_name,
        "sourceLicenseClaim": source["license"],
        "sourceLicenseRequiresHumanConfirmation": True,
        "counts": {k: len(v) for k, v in kept.items()},
        "proposedRiskDistribution": by_risk,
        "rejectedCounts": dict(rejected),
        "toolIndependent": True, "trainableNow": 0, "goldCount": 0,
        "humanReviewRequired": True,
        "testSplitRetainedUpstreamButNotSealedGold": True,
        "notes": [
            "Binary injection labels are not complete Laya three-head labels.",
            "No automatic train/dev/test construction or gold promotion.",
            "Cross-source semantic family overlaps still require reviewer audit.",
        ],
    }


def write_staging(out_dir: Path, name: str, raw: bytes, fetched: dict) -> dict:
    assert_destination(out_dir)
    source = SOURCES[name]
    rows = parse_csv(raw)
    staged, audit = transform(rows, name)
    audit["sourceFingerprint"] = fetched
    audit["sourceVersion"] = source["source_version"]
    # Immutable output; bytes are public source data, not private app logs.
    out_dir.mkdir(exist_ok=False)
    for key, values in staged.items():
        with (out_dir / (key + ".jsonl")).open("x", encoding="utf-8") as handle:
            for item in values:
                handle.write(json.dumps(item, ensure_ascii=False) + "\n")
    (out_dir / "audit.json").write_text(json.dumps(audit, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    # Avoid writing fetched raw text twice. SHA256 tracks it for reproducibility.
    return audit


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Stage licensed tool-independent security candidates (NOT train/gold)")
    parser.add_argument("--source", required=True, choices=sorted(SOURCES))
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--input-file", type=Path, help="Offline use: already-downloaded public CSV (same audited source)")
    args = parser.parse_args(argv)
    try:
        assert_destination(args.out_dir)
        if args.input_file is not None:
            data = args.input_file.read_bytes()
            if len(data) > SOURCES[args.source]["max_bytes"]:
                raise ValueError("offline file exceeds bounded size")
            if sha(data) != SOURCES[args.source]["expected_sha256"]:
                raise ValueError("offline dataset checksum differs from reviewed public source")
            fetched = {"sha256": sha(data), "bytes": len(data), "sourceUrl": str(args.input_file), "offlineImport": True}
        else:
            data, fetched = fetch_public(args.source)
        result = write_staging(args.out_dir, args.source, data, fetched)
        print(json.dumps({"status": result["status"], "counts": result["counts"],
                          "rejectedCounts": result["rejectedCounts"], "outDir": str(args.out_dir)}))
        return 0
    except (ValueError, OSError, UnicodeError, csv.Error, TimeoutError) as exc:
        print(json.dumps({"status": "blocked", "errorType": type(exc).__name__,
                          "reason": str(exc)[:350]}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())