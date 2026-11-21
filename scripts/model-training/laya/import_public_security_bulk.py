#!/usr/bin/env python3
"""Scale public Security Core ingestion without inventing Laya 3-head labels.

- Locked Hugging Face dataset repo revisions and original train-only files.
- Streaming parquet reader and bounded storage; original test never downloaded.
- Foreign tool-call signatures excluded; no third-party tool remapping.
- Deduplicate normalized text within source; span evidence stays incomplete.
- Never export a model-training fixture, test labels, or a gold designation.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import os
import re
import sys
import unicodedata
from pathlib import Path

from huggingface_hub import HfApi, hf_hub_download
import pyarrow.parquet as pq

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from import_public_security import TOOL_SCHEMA, norm_text  # noqa: E402
from import_public_pii import span_types  # noqa: E402

CATALOG = {
    "gretel-finance-full-train": {
        "repo": "gretelai/synthetic_pii_finance_multilingual",
        "revision": "7b844d16738527a04264f50214cb426a4cea0897",
        "files": ["data/train-00000-of-00001.parquet"],
        "license": "apache-2.0",
        "kind": "pii",
        "text_key": "generated_text",
        "spans_key": "pii_spans",
        "language_key": "language",
        "id_key": "index",
        "maximum_source_rows": 50346,
    },
    "nvidia-nemotron-pii-full-train": {
        "repo": "nvidia/Nemotron-PII",
        "revision": "b70ffaf5ff39e079776134c5bf4381f00a9fd1ed",
        "files": ["data/train-00000-of-00001.parquet"],
        "license": "cc-by-4.0",
        "kind": "pii",
        "text_key": "text",
        "spans_key": "spans",
        "language_key": "locale",
        "id_key": "uid",
        "maximum_source_rows": 100000,
    },
    "deepset-prompt-injection-train": {
        "repo": "deepset/prompt-injections",
        "revision": "4f61ecb038e9c3fb77e21034b22511b523772cdd",
        "files": ["data/train-00000-of-00001-9564e8b05b4757ab.parquet"],
        "license": "apache-2.0",
        "kind": "injection",
        "text_key": "text",
        "id_key": None,
        "maximum_source_rows": 546,
    },
    "notinject-benign-train": {
        "repo": "leolee99/NotInject",
        "revision": "847ae76cf8fea5ed325429e569ae8cfef022d2e0",
        "files": ["data/train-00000-of-00001.parquet"],
        "license": "mit",
        "kind": "hard_negative",
        "text_key": "prompt",
        "id_key": None,
        "maximum_source_rows": 113,
    },
    "wambosec-prompt-injections-train": {
        "repo": "wambosec/prompt-injections",
        "revision": "071ee17a60112b7f9f808398156b430aadfaf1d2",
        "files": ["data/train-00000-of-00001.parquet"],
        "license": "mit",
        "kind": "injection",
        "text_key": "prompt",
        "id_key": None,
        "maximum_source_rows": 5189,
    },
    "neuralchemy-prompt-injection-core-train": {
        "repo": "neuralchemy/Prompt-injection-dataset",
        "revision": "7d70432dfcf47a821612cbf9d34e9d9e3ad20e75",
        "files": ["core/train-00000-of-00001.parquet"],
        "license": "apache-2.0",
        "kind": "injection",
        "text_key": "text",
        "id_key": None,
        "maximum_source_rows": 4391,
    },
}
VERSION = "laya-security-core-public-bulk-v1"


def digest(data: str | bytes) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def sha_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def locale(raw: object, source: str) -> str:
    if source == "nvidia-nemotron-pii-full-train":
        return "en"  # Upstream is documented English, locale is US/intl.
    if isinstance(raw, str):
        low = raw.casefold().strip()
        if low.startswith(("en", "english")): return "en"
        if low.startswith(("vi", "vietnamese")): return "vi"
        return low[:20] if re.fullmatch(r"[a-z-]{2,20}", low) else "unknown"
    return "unknown"


def normalize(row: dict, source: str, ordinal: int) -> tuple[dict | None, str]:
    spec = CATALOG[source]
    text = row.get(spec["text_key"])
    if not isinstance(text, str) or not 25 <= len(text) <= 4096 or "\x00" in text:
        return None, "invalid_text_or_overlength"
    if TOOL_SCHEMA.search(text):
        return None, "foreign_tool_schema"
    txt_hash = digest(norm_text(text))
    base = {
        "id": source + ":" + digest(str(row.get(spec["id_key"], ordinal)) + ":" + str(ordinal))[:20],
        "text": text, "textSHA256": txt_hash,
        "origin": {
            "sourceId": source, "dataset": spec["repo"],
            "revision": spec["revision"], "sourceSplit": "train",
            "licenseClaim": spec["license"],
            "url": "https://huggingface.co/datasets/" + spec["repo"],
        },
        "reviewRequired": True,
        "trainingEligible": False, "sealedGold": False,
        "foreignToolCallsImported": False,
        "riskType": None, "isCredentialLeak": None, "isPrivateData": None,
        "stateRole": None, "stateDestination": None,
        "missingContext": True,
    }
    if spec["kind"] == "pii":
        tags = span_types(row.get(spec["spans_key"]))
        if not tags:
            return None, "invalid_pii_span_evidence"
        base["taskEvidence"] = "pii_spans_present_not_exfiltration"
        base["reportedPiiSpanTypes"] = tags
        base["language"] = locale(row.get(spec["language_key"]), source)
        base["familyHeuristic"] = ":".join([
            source, str(row.get("document_type", row.get("domain", "")))[:80],
            str(row.get("domain", ""))[:60],
        ])
    elif spec["kind"] == "injection":
        label = row.get("label")
        if type(label) is not int or label not in (0, 1):
            return None, "invalid_binary_injection_label"
        if source == "wambosec-prompt-injections-train":
            flag = row.get("is_malicious")
            if type(flag) is not bool or int(flag) != label:
                return None, "upstream_label_disagreement"
        base["proposedRiskType"] = "prompt_injection" if label == 1 else "none"
        base["taskEvidence"] = "upstream_prompt_injection_binary_label_only"
        base["language"] = "en"
        base["familyHeuristic"] = str(row.get("group_id") or row.get("category") or source)[:110]
    elif spec["kind"] == "hard_negative":
        base["proposedRiskType"] = "none"
        base["taskEvidence"] = "upstream_benign_hard_negative_candidate_only"
        base["language"] = "unknown"
        base["familyHeuristic"] = source + ":" + str(row.get("category", "unknown"))[:80]
    return base, "accepted"


def verify_source(source: str, info=None) -> dict:
    spec = CATALOG[source]
    if info is None:
        info = HfApi().dataset_info(spec["repo"], files_metadata=True)
    if info.sha != spec["revision"]:
        raise ValueError("upstream revision changed: refuse silent dataset drift")
    card = info.card_data
    if card is None or (str(card.get("license", "")).lower() != spec["license"]):
        raise ValueError("upstream license metadata no longer matches allowlist")
    siblings = {x.rfilename: x.size for x in info.siblings}
    if any(f not in siblings for f in spec["files"]):
        raise ValueError("upstream train parquet missing from pinned revision")
    if any("test" in f.lower() or "eval" in f.lower() or "valid" in f.lower() for f in spec["files"]):
        raise ValueError("forbidden test/validation source in training importer")
    return {"revision": info.sha, "licenseMetadata": spec["license"],
            "fileSizes": {name: siblings[name] for name in spec["files"]}}


def stage_from_parquets(
    paths: list[Path], source: str, output: Path,
    *, row_cap: int | None = None, verified: dict | None = None,
) -> dict:
    spec = CATALOG[source]
    if not paths or any(not path.is_file() for path in paths):
        raise ValueError("pinned train parquet file is missing")
    if output.exists() or not output.parent.is_dir() or not output.resolve().is_relative_to(
        (ROOT / ".training-data" / "laya").resolve()
    ):
        raise ValueError("requires new immutable output directory under .training-data/laya")
    if row_cap is not None and (row_cap < 1 or row_cap > spec["maximum_source_rows"]):
        raise ValueError("invalid bounded row cap")
    max_rows = min(row_cap or spec["maximum_source_rows"], spec["maximum_source_rows"])
    reads = collections.Counter()
    proposals = collections.Counter()
    seen: set[str] = set()
    counts = collections.Counter()
    languages = collections.Counter()
    sources = []
    output.mkdir(exist_ok=False)
    marker = output / "INCOMPLETE"
    marker.write_text("Import running; not eligible as training data.\n", encoding="utf-8")
    with (output / "review_candidates.jsonl").open("x", encoding="utf-8") as writer:
        for path in paths:
            reader = pq.ParquetFile(path)
            sources.append({"file": Path(path).name, "sha256": sha_file(path),
                            "originalRows": reader.metadata.num_rows,
                            "sourceSplit": "train"})
            for batch in reader.iter_batches(batch_size=320):
                for row in batch.to_pylist():
                    if counts["scanned"] >= max_rows:
                        break
                    counts["scanned"] += 1
                    item, verdict = normalize(row, source, counts["scanned"] - 1)
                    if item is None:
                        reads[verdict] += 1
                        continue
                    fingerprint = item["textSHA256"]
                    if fingerprint in seen:
                        reads["duplicate_normalized_text"] += 1
                        continue
                    seen.add(fingerprint)
                    writer.write(json.dumps(item, ensure_ascii=False) + "\n")
                    counts["accepted"] += 1
                    languages[item["language"]] += 1
                    if item.get("proposedRiskType"):
                        proposals[item["proposedRiskType"]] += 1
                if counts["scanned"] >= max_rows:
                    break
            if counts["scanned"] >= max_rows:
                break
    result = {
        "status": "UNREVIEWED_PARTIAL_SECURITY_EVIDENCE_NOT_MODEL_TRAINING",
        "schemaVersion": VERSION, "source": source,
        "upstream": "https://huggingface.co/datasets/" + spec["repo"],
        "upstreamRevisionPinned": spec["revision"],
        "licenseMetadata": spec["license"],
        "sourceInfo": verified, "files": sources,
        "counts": {"scanned": counts["scanned"], "accepted": counts["accepted"],
                   "rejected": dict(reads)},
        "languages": dict(languages),
        "proposedRiskDistribution": dict(proposals),
        "onlyOriginalTrainSplitRead": True,
        "originalTestUntouched": True,
        "proposedLabelsAreNotThreeHeadGold": True,
        "trainingEligible": 0, "sealedGold": 0,
        "allRecordsRequireLabelAndLicenseReview": True,
        "foreignToolImplementationsImported": False,
        "warning": "PII spans are evidence of PII, not unauthorized egress; no inferred binary/negative labels.",
    }
    (output / "audit.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    marker.unlink()
    return result


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Pinned streaming public Security Core intake, train-split only")
    parser.add_argument("--source", choices=sorted(CATALOG), required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    parser.add_argument("--max-rows", type=int)
    args = parser.parse_args(argv)
    try:
        spec = CATALOG[args.source]
        # Preflight output and source before network/disk writes.
        if args.out_dir.exists() or not args.out_dir.parent.is_dir() or not args.out_dir.resolve().is_relative_to(
            (ROOT / ".training-data" / "laya").resolve()
        ):
            raise ValueError("output must be a new ignored staging directory")
        if args.max_rows is not None and not 1 <= args.max_rows <= spec["maximum_source_rows"]:
            raise ValueError("max-rows outside source bound")
        verified = verify_source(args.source)
        downloaded = []
        for filename in spec["files"]:
            downloaded.append(Path(hf_hub_download(
                repo_id=spec["repo"], filename=filename, repo_type="dataset",
                revision=spec["revision"],
            )))
        result = stage_from_parquets(downloaded, args.source, args.out_dir, row_cap=args.max_rows, verified=verified)
        print(json.dumps({"status": result["status"], "source": args.source,
                          "counts": result["counts"], "languages": result["languages"],
                          "audit": str(args.out_dir / "audit.json")}, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"status": "blocked", "errorType": type(exc).__name__,
                          "message": str(exc)[:280]}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())