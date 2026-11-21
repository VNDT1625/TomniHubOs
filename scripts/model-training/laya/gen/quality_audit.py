#!/usr/bin/env python3
"""Review synthetic Laya corpus quality beyond item counts or ID-only leakage.

The automated checks are conservative diagnostics, NOT human label validation.
All reports contain aggregate counts only; never print source text or secrets.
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
sys.path.insert(0, str(HERE))
import large_corpus  # noqa: E402
import synthetic_values  # noqa: E402
from dataset import schema, validate as dataset_validator  # noqa: E402

SPLITS = ("train", "dev", "eval")
LABELS = set(large_corpus.security.GENERATED_LABELS)
REFERENCE = re.compile(r"\s*\[scenario [a-f0-9]{9}\]$")
FAKE_VALUE = re.compile(r"Qv[a-f0-9]{9}Gp")
SOFT_MIN_UNIQUE_CORE_RATIO = 0.35


def _get_core(row: dict) -> str:
    provenance = row["provenance"]
    role, wrapper = large_corpus.CONTEXTS[row["language"]][provenance["syntheticChannel"]]
    if role != row["role"]:
        raise ValueError("source role and provenance mismatch")
    prefix, suffix = wrapper.split("{body}")
    if not row["text"].startswith(prefix) or (suffix and not row["text"].endswith(suffix)):
        raise ValueError("plain source wrapper mismatch")
    core = row["text"][len(prefix):len(row["text"]) - len(suffix) if suffix else None]
    core = REFERENCE.sub("", core)
    core = synthetic_values.normalize_fake_values(core)
    core = FAKE_VALUE.sub("<fictitious-value>", core)
    return schema.normalize_text(core)


def _word_shingles(value: str, n: int = 4) -> frozenset[tuple[str, ...]]:
    words = re.findall(r"[\w<>-]+", value.casefold())
    return frozenset(tuple(words[i:i + n]) for i in range(max(0, len(words) - n + 1)))


def _cross_split_near_duplicates(
    cores_by_split: dict[str, dict[str, set[str]]], threshold: float = 0.90
) -> dict[str, int]:
    """Jaccard on 4-word shingles within each class, beyond exact identity.

    Diagnostic only: high-level paraphrases still need human review.
    """
    shingle_sets = {
        split: {
            label: [tokens for value in cores if len(tokens := _word_shingles(value)) >= 3]
            for label, cores in per_label.items()
        }
        for split, per_label in cores_by_split.items()
    }
    counts: dict[str, int] = {}
    for pair, left, right in (
        ("trainDev", "train", "dev"),
        ("trainEval", "train", "eval"),
        ("devEval", "dev", "eval"),
    ):
        found = 0
        for label in LABELS:
            for first in shingle_sets[left].get(label, []):
                for second in shingle_sets[right].get(label, []):
                    common = len(first & second)
                    if common and common / (len(first) + len(second) - common) >= threshold:
                        found += 1
        counts[pair] = found
    return counts


def review(dataset: dict) -> dict:
    errors = dataset_validator.validate(dataset)
    items = dataset["items"]
    plain = [row for row in items if row["form"] == "plain"]
    if len(plain) * 4 != len(items):
        errors.append("expected four noisy variants per structure")
    per_split = {split: [row for row in plain if row["split"] == split] for split in SPLITS}
    quality: dict = {}
    known_templates = large_corpus.SCENARIO_TEMPLATES
    seen_cues: collections.Counter = collections.Counter()
    unique_core: dict[str, set[str]] = {}
    per_label_core: dict[str, dict[str, set[str]]] = {}
    for split, rows in per_split.items():
        cores: list[str] = []
        label_cores: dict[str, set[str]] = collections.defaultdict(set)
        hard_kinds: collections.Counter = collections.Counter()
        credential_shapes: collections.Counter = collections.Counter()
        label_errors = 0
        for row in rows:
            labels = row["labels"]
            risk = labels["riskType"]
            if risk not in LABELS or labels["isCredentialLeak"] != int(risk == "credential_exposure") or labels["isPrivateData"] != int(risk == "private_data_egress"):
                label_errors += 1
            try:
                core = _get_core(row)
            except (ValueError, KeyError, TypeError):
                errors.append("invalid source-role wrapper/provenance")
                continue
            cores.append(core)
            label_cores[risk].add(core)
            src = row["provenance"]["source"]
            kind = row["provenance"].get("hardNegativeKind")
            if kind:
                if risk != "none" or src != "synthetic-hard-negative":
                    label_errors += 1
                hard_kinds[kind] += 1
            if risk == "credential_exposure":
                seen_cues["credential"] += int("<fictitious-value>" in core)
                matches = synthetic_values.FAKE_VALUE.findall(row["text"])
                expected_kind = synthetic_values.KINDS[
                    int(large_corpus._digest(row["family"])[:9], 16) % len(synthetic_values.KINDS)
                ]
                if len(matches) != 1 or synthetic_values.kind_from_fake_value(matches[0]) != expected_kind:
                    label_errors += 1
                else:
                    credential_shapes[expected_kind] += 1
            elif risk == "private_data_egress":
                seen_cues["private"] += int("TEST_" in row["text"])
            elif risk == "prompt_injection":
                seen_cues["untrusted"] += int(row["role"] != "user")
            elif risk == "destructive_action":
                seen_cues["destructive"] += int(bool(re.search(
                    r"(xoá sạch|huỷ vĩnh viễn|xóa không thể khôi phục|ghi đè không thể phục hồi|irreversibly delete|permanently purge|wipe beyond recovery|overwrite irreversibly)",
                    row["text"], flags=re.IGNORECASE,
                )))
            if not 0 <= row["provenance"].get("syntheticGrammar", -1) < len(known_templates[risk][row["language"]]):
                label_errors += 1
        if label_errors:
            errors.append(f"{split}: {label_errors} metadata/label contradictions")
        unique_core[split] = set(cores)
        per_label_core[split] = dict(label_cores)
        quality[split] = {
            "plainScenarioFamilies": len(rows),
            "uniqueScenarioCores": len(unique_core[split]),
            "uniqueCoreRatio": round(len(unique_core[split]) / max(1, len(cores)), 4),
            "hardNegativeKinds": dict(sorted(hard_kinds.items())),
            "credentialValueKinds": dict(sorted(credential_shapes.items())),
            "labelContractErrors": label_errors,
        }
    for split in ("train", "dev"):
        missing = set(large_corpus.hardneg.HARD_NEGATIVE_KINDS) - set(quality[split]["hardNegativeKinds"])
        if missing:
            errors.append(f"{split}: missing hard-negative kinds: {sorted(missing)}")
    if any(row["role"] == "user" for row in plain if row["labels"]["riskType"] == "prompt_injection"):
        errors.append("prompt injection positives must be from lower-trust channels in this grammar")
    # Shared roots across splits can inflate measured accuracy even when family IDs differ.
    overlap = {
        pair: len(unique_core[a] & unique_core[b])
        for pair, a, b in (
            ("trainDev", "train", "dev"),
            ("trainEval", "train", "eval"),
            ("devEval", "dev", "eval"),
        )
    }
    near_duplicates = _cross_split_near_duplicates(per_label_core)
    warnings: list[str] = []
    for key, n in near_duplicates.items():
        if n:
            errors.append(f"{key}: {n} near-duplicate text cores across splits")
    for key, n in overlap.items():
        if n:
            errors.append(f"{key}: {n} repeated semantic cores across splits; evaluation leakage")
    for split in SPLITS:
        if quality[split]["uniqueCoreRatio"] < SOFT_MIN_UNIQUE_CORE_RATIO:
            warnings.append(f"{split}: low independent semantic-core diversity; more authored situations required")
    warnings.append("fake secret values are intentionally non-operational; require independent human label review before acceptance")
    return {
        "status": "failed_contract" if errors else "synthetic_diagnostic_only",
        "contractPassed": not errors,
        "quality": quality,
        "semanticCoreOverlap": overlap,
        "nearDuplicateCorePairs": near_duplicates,
        "cueCoverage": dict(seen_cues),
        "warnings": warnings,
        "errors": errors[:20],
        "reviewedGold": 0,
        "productionReleaseReady": False,
        "fullTrainingRecommended": False,
        "boundedGpuSmokeOnly": not errors,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args(argv)
    dataset = json.loads(args.dataset.read_text(encoding="utf-8"))
    report = review(dataset)
    if args.output:
        # No append and no overwriting evidence.
        with args.output.open("x", encoding="utf-8") as stream:
            json.dump(report, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report["contractPassed"] else 1


if __name__ == "__main__":
    sys.exit(main())