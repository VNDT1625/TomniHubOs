#!/usr/bin/env python3
"""Stage bounded LICENSED synthetic PII span evidence, never infer an egress label.

Datasets-server public train split ONLY. Provenance/fingerprint preserved;
no user logs, tool calls, classifier training, or test-set relabeling.
"""
from __future__ import annotations

import argparse
import ast
import collections
import hashlib
import json
import re
import sys
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
CATALOG = {
    "nvidia-nemotron-pii": {
        "dataset": "nvidia/Nemotron-PII",
        "license": "CC-BY-4.0",
        "url": "https://huggingface.co/datasets/nvidia/Nemotron-PII",
        "count": 100000,
        "text_key": "text",
        "spans_key": "spans",
        "id_key": "uid",
        "language_key": "locale",
    },
    "gretel-finance-pii": {
        "dataset": "gretelai/synthetic_pii_finance_multilingual",
        "license": "Apache-2.0",
        "url": "https://huggingface.co/datasets/gretelai/synthetic_pii_finance_multilingual",
        "count": 50346,
        "text_key": "generated_text",
        "spans_key": "pii_spans",
        "id_key": "index",
        "language_key": "language",
    },
}


def clean_lang(raw: object) -> str:
    if not isinstance(raw, str):
        return "unknown"
    lower = raw.lower()
    return "en" if lower.startswith(("en", "english")) else ("vi" if lower.startswith(("vi", "vietnamese")) else "other")


def span_types(spans: object) -> list[str]:
    if isinstance(spans, str):
        if len(spans) > 50000:
            return []
        try:
            spans = json.loads(spans)
        except json.JSONDecodeError:
            # Some upstream PII cards serialize spans as Python repr,
            # not JSON. literal_eval parses literals only, never code.
            try:
                spans = ast.literal_eval(spans)
            except (ValueError, SyntaxError, TypeError, RecursionError):
                return []
    if not isinstance(spans, list):
        return []
    types = set()
    for s in spans:
        if isinstance(s, str):
            try:
                s = json.loads(s)
            except json.JSONDecodeError:
                continue
        if not isinstance(s, dict):
            continue
        for key in ("label", "type", "entity_type", "tag", "pii_type", "entity"):
            t = s.get(key)
            if isinstance(t, str) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_ -]{0,70}", t):
                types.add(t.lower().replace(" ", "_"))
                break
    return sorted(types)[:100]


def normalize_row(row: dict, provider: str, offset: int) -> dict | None:
    meta = CATALOG[provider]
    text = row.get(meta["text_key"])
    if not isinstance(text, str) or not 25 <= len(text) <= 4096 or "\x00" in text:
        return None
    # Sourced from published SYNTHETIC datasets; label is span evidence
    # only. Neither credential exposure nor exfiltration may be inferred.
    kind = span_types(row.get(meta["spans_key"]))
    if not kind:
        return None
    ident = str(row.get(meta["id_key"], offset))[:96]
    return {
        "id": provider + ":" + hashlib.sha256(f"{ident}:{offset}".encode()).hexdigest()[:16],
        "text": text,
        "evidence": {"reportedPiiSpanTypes": kind},
        "language": clean_lang(row.get(meta["language_key"])),
        "task": "pii_span_review_only",
        "sourceSplit": "train",
        "sourceId": ident,
        "sourceKind": "public-synthetic-unreviewed",
        "sourceLicenseClaim": meta["license"], "attribution": meta["url"],
        "requiresSpanValidation": True,
        "riskType": None, "isPrivateData": None, "isCredentialLeak": None,
        "noAutomaticEgressInference": True,
        "eligibleForTraining": False, "eligibleForSealedGold": False,
        "reviewRequired": True,
    }


def offsets(total: int, sample: int, page: int) -> list[tuple[int, int]]:
    if sample < 1 or sample > 500 or page < 1 or page > 100:
        raise ValueError("bounded public PII sample count 1..500 and page size 1..100 required")
    counts = []
    left = sample
    parts = (sample + page - 1) // page
    for i in range(parts):
        length = min(page, left)
        start = (total - length) * i // max(parts, 1)
        counts.append((start, length))
        left -= length
    return counts


def fetch_rows(provider: str, start: int, length: int) -> list[dict]:
    meta = CATALOG[provider]
    url = "https://datasets-server.huggingface.co/rows?" + urllib.parse.urlencode({
        "dataset": meta["dataset"], "config": "default", "split": "train",
        "offset": start, "length": length,
    })
    req = urllib.request.Request(url, headers={"User-Agent": "TomniHubOS-security-data-intake/1.0"})
    with urllib.request.urlopen(req, timeout=24) as resp:
        if urllib.parse.urlparse(resp.geturl()).netloc != "datasets-server.huggingface.co":
            raise ValueError("untrusted Hugging Face redirect")
        wire = resp.read(1_250_001)
        if len(wire) > 1_250_000:
            raise ValueError("dataset page exceeds strict transfer size")
    data = json.loads(wire)
    return [entry["row"] for entry in data["rows"] if isinstance(entry.get("row"), dict)]


def collect(provider: str, sample: int = 200, page_size: int = 50, getter=None) -> tuple[list[dict], dict]:
    if provider not in CATALOG:
        raise ValueError("source not allowlisted")
    getter = getter or fetch_rows
    rows = []
    rejected = collections.Counter()
    seen = set()
    fetched_pages = []
    for start, size in offsets(CATALOG[provider]["count"], sample, page_size):
        page = getter(provider, start, size)
        fetched_pages.append({"offset": start, "count": len(page)})
        for row in page:
            normalized = normalize_row(row, provider, start)
            if normalized is None:
                rejected["invalid_or_missing_pii_evidence"] += 1
                continue
            fingerprint = hashlib.sha256(unicodedata.normalize("NFKC", normalized["text"]).casefold().encode()).hexdigest()
            if fingerprint in seen:
                rejected["duplicate"] += 1
                continue
            seen.add(fingerprint)
            rows.append(normalized)
    return rows, {
        "status": "synthetic_pii_span_review_only",
        "source": provider,
        "upstream": CATALOG[provider]["url"],
        "sourceLicenseClaim": CATALOG[provider]["license"],
        "licenseHumanReviewRequired": True,
        "sampling": "deterministic_spaced_upstream_train_only_not_random_or_representative",
        "pages": fetched_pages, "accepted": len(rows), "rejected": dict(rejected),
        "reportedPiiTypeDistribution": dict(collections.Counter(x for row in rows for x in row["evidence"]["reportedPiiSpanTypes"])),
        "trainingEligible": False, "goldCount": 0, "separateToolSchemasImported": False,
        "warning": "PII span present does NOT imply an unauthorized egress event or binary head label",
    }


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--source", choices=sorted(CATALOG), required=True)
    p.add_argument("--sample", type=int, default=200)
    p.add_argument("--out-dir", type=Path, required=True)
    args = p.parse_args(argv)
    try:
        out = args.out_dir.resolve()
        if (not out.is_relative_to((REPO / ".training-data" / "laya").resolve())
            or out.exists() or not out.parent.is_dir()):
            raise ValueError("new immutable output must be in ignored .training-data/laya")
        # Validate before network access.
        offsets(CATALOG[args.source]["count"], args.sample, 50)
        rows, audit = collect(args.source, args.sample)
        if not rows:
            raise ValueError("zero PII records passed schema checks")
        out.mkdir(exist_ok=False)
        with (out / "pii_review_candidates.jsonl").open("x", encoding="utf-8") as file:
            for row in rows:
                file.write(json.dumps(row, ensure_ascii=False) + "\n")
        (out / "audit.json").write_text(json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({"status": audit["status"], "accepted": audit["accepted"],
                          "rejected": audit["rejected"], "output": str(out)}))
        return 0
    except (OSError, ValueError, KeyError, TimeoutError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "type": type(exc).__name__,
                          "reason": str(exc)[:280]}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())