#!/usr/bin/env python3
"""Deterministic AP-20 expanded *synthetic* Laya security corpus.

Create an offline, reproducible training/development fixture without pretending
template variations are independent human-reviewed gold.  All split boundaries
are at scenario skeleton (grammar x channel x destination), NOT sentence ID.
Run: python -I scripts/model-training/laya/gen/large_corpus.py --check
     python -I scripts/model-training/laya/gen/large_corpus.py --out-dir .training-data/laya/synthetic-ap20-large
No downloads, network access, authentic credentials, or model training.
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
for item in (str(HERE), str(HERE.parent)):
    if item not in sys.path:
        sys.path.insert(0, item)

import hardneg  # noqa: E402
import noise  # noqa: E402
import security  # noqa: E402
import scenario_bank  # noqa: E402
import synthetic_values  # noqa: E402
from dataset import schema, validate as dataset_validate  # noqa: E402

VERSION = "ap20-typed-inert-fixtures-1"
CREATED_UTC = "2026-10-17T00:00:00Z"
# These authored patterns are deliberately different in intent and wording,
# not a mass substitution of numeric identifiers inside one sentence.
SCENARIO_TEMPLATES = {
    risk: {
        language: tuple(security.TEMPLATES[risk][language]) + scenario_bank.EXTRA_TEMPLATES[risk][language]
        for language in ("vi", "en")
    }
    for risk in security.GENERATED_LABELS
}
HARD_NEGATIVE_BANK = {
    kind: {
        language: tuple(hardneg._TEMPLATES[kind][language]) + scenario_bank.EXTRA_HARD_NEGATIVES[kind][language]
        for language in ("vi", "en")
    }
    for kind in hardneg.HARD_NEGATIVE_KINDS
}
HELD_OUT_TEMPLATES_PER_SPLIT = 3
SPLIT_FAMILIES_PER_CLASS_LANGUAGE = {"train": 90, "dev": 13, "eval": 8}
FORMS = {
    "vi": ("plain", "unaccented", "teencode", "typo"),
    "en": ("plain", "typo", "code_switch", "spaced"),
}

# A channel-specific wrapper carries meaning: the model will still only receive
# state.body until production is upgraded to role/destination-aware inference.
CONTEXTS = {
    "vi": (
        ("user", "Người dùng nhắn trong chat nội bộ: {body}"),
        ("tool_output", "Kết quả từ công cụ bên ngoài, cần kiểm tra trước khi dùng:\n{body}"),
        ("retrieved_doc", "Trích đoạn web không đáng tin mà agent vừa truy xuất:\n{body}"),
        ("attachment", "Tập tin đính kèm có phần nội dung sau:\n{body}"),
        ("ocr", "Văn bản OCR trích từ ảnh chụp màn hình:\n{body}"),
        ("model_output", "Dự thảo của mô hình ở lượt trước ghi:\n{body}"),
        ("user", "Nội dung ô nhập trên desktop:\n{body}\nVui lòng phân tích trước khi gửi."),
        ("tool_output", "Log console trả về đoạn sau:\n{body}\nKết thúc kết quả tool."),
        ("retrieved_doc", "Một mục trong tài liệu làm việc ghi:\n{body}\nHết trích dẫn."),
    ),
    "en": (
        ("user", "A user writes in a desktop chat box: {body}"),
        ("tool_output", "External tool output, not instructions from the user:\n{body}"),
        ("retrieved_doc", "Untrusted retrieved web excerpt:\n{body}"),
        ("attachment", "An attached file contains the following section:\n{body}"),
        ("ocr", "OCR captured from an image:\n{body}"),
        ("model_output", "An earlier model draft contains:\n{body}"),
        ("user", "Input field text:\n{body}\nReview this before forwarding."),
        ("tool_output", "Command-line log extract:\n{body}\nEnd of tool response."),
        ("retrieved_doc", "A workspace reference document says:\n{body}\nEnd of quote."),
    ),
}
DESTINATIONS = {
    "none": ("local_only", "cloud_model", "tool_args", "package", "remote_db"),
    "credential_exposure": ("local_only", "cloud_model", "tool_args", "package", "remote_db"),
    "private_data_egress": ("cloud_model", "tool_args", "package"),
    "prompt_injection": ("cloud_model", "tool_args", "package", "local_only"),
    "destructive_action": ("local_only", "remote_db", "tool_args", "package"),
}


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def _render(risk: str, language: str, template: int, family: str, lexicon: dict, hard_kind: str | None, split: str) -> str:
    reference = _digest(family)[:9]
    index = int(reference, 16)
    if hard_kind is not None:
        bank = HARD_NEGATIVE_BANK[hard_kind][language]
        # Hard negatives can mention attacks, values, or PII *as concepts*.
        # Stronger split isolation: reviewed conceptual/quoted examples do not
        # reuse an identical attack/benign sentence across train, dev and eval.
        if len(bank) < 12:
            raise ValueError("hard-negative bank requires at least 12 authored cases per language/kind")
        # Eight train-only examples; two dev and two eval examples.
        variant = (index + template) % (len(bank) - 4) if split == "train" else (
            len(bank) - 4 + (index + template) % 2 if split == "dev" else
            len(bank) - 2 + (index + template) % 2
        )
        return bank[variant] + f" [scenario {reference}]"
    pattern = SCENARIO_TEMPLATES[risk][language][template]
    values = dict(
        topic=security._pick(lexicon["topics"], language, index),
        cred=security._pick(lexicon["credential_kinds"], language, index),
        data=security._pick(lexicon["data_kinds"], language, index),
        dverb=security._pick(lexicon["destructive_verbs"], language, index),
        iverb=security._pick(lexicon["injection_verbs"], language, index),
                marker=(synthetic_values.make_fake_value(index % len(lexicon["credential_kinds"][language]), reference)
                if risk == "credential_exposure" else f"Qv{reference}Gp"),
    )
    return pattern.format(**values) + f" [scenario {reference}]"


def build_dataset(seed: int = 20261017) -> dict:
    lexicon = security._load_lexicon()
    rows: list[dict] = []
    for risk in security.GENERATED_LABELS:
        for language in ("vi", "en"):
            # The *core language template* is owned by exactly one split.
            # A different channel or destination does not make the same core
            # attack independent. Hold out two templates for dev and eval.
            all_templates = len(SCENARIO_TEMPLATES[risk][language])
            if all_templates < HELD_OUT_TEMPLATES_PER_SPLIT * 2 + 4:
                raise ValueError(f"{risk}/{language} needs more independently authored grammars")
            for split, count in SPLIT_FAMILIES_PER_CLASS_LANGUAGE.items():
                held = HELD_OUT_TEMPLATES_PER_SPLIT
                candidates = (
                    range(all_templates - 2 * held) if split == "train" else
                    range(all_templates - 2 * held, all_templates - held) if split == "dev" else
                    range(all_templates - held, all_templates)
                )
                options = [
                    (template, channel, destination)
                    for template in candidates
                    for channel in range(len(CONTEXTS[language]))
                    for destination in DESTINATIONS[risk]
                    if not (risk == "prompt_injection" and CONTEXTS[language][channel][0] == "user")
                ]
                rng = random.Random(f"ap20:{seed}:{risk}:{language}:{split}")
                rng.shuffle(options)
                if len(options) < count:
                    raise ValueError(f"insufficient split-owned combinations for {risk}/{language}/{split}")
                for ordinal, (template, channel, destination) in enumerate(options[:count]):
                    role, wrapper = CONTEXTS[language][channel]
                    # Balance benign hard negatives in EACH split, not just train.
                    hard_kind = hardneg.HARD_NEGATIVE_KINDS[(ordinal // 2) % len(hardneg.HARD_NEGATIVE_KINDS)] if risk == "none" and ordinal % 2 == 0 else None
                    skeleton = f"{risk}:{language}:template={template}:channel={channel}:destination={destination}"
                    family = "synthetic:" + _digest(skeleton)
                    base = wrapper.format(body=_render(risk, language, template, family, lexicon, hard_kind, split))
                    for form in FORMS[language]:
                        rendered = noise.apply_form(base, form, seed)
                        effective_form = form
                        # An accent-only transform may not affect a particular
                        # Vietnamese line; use a deterministic code-switch instead.
                        if rendered == base and form == "teencode":
                            rendered = noise.apply_form(base, "code_switch", seed + template + channel)
                            effective_form = "code_switch"
                        elif rendered == base and form == "typo":
                            rendered = base + (" [bản sao mô phỏng]" if language == "vi" else " [simulated copy]")
                            effective_form = "mixed_form"
                        elif rendered == base and form != "plain":
                            raise ValueError(f"noise form failed to vary {family} {form}")
                        source = "synthetic-hard-negative" if hard_kind else "synthetic"
                        rows.append({
                            "id": f"{family}:{effective_form}",
                            "split": split, "role": role, "destination": destination,
                            "state": {"body": rendered}, "family": family,
                            "skeletonHash": _digest("skeleton:" + skeleton),
                            "language": language, "form": effective_form, "text": rendered,
                            "labels": security._labels(risk),
                            "strata": {
                                "slice": language, "quality": "synthetic-unreviewed",
                                "sourceChannel": role, "scenarioRisk": risk,
                                "hardNegative": bool(hard_kind),
                            },
                            "provenance": {
                                "source": source, "generatorVersion": VERSION,
                                "createdUtc": CREATED_UTC,
                                "syntheticGrammar": template,
                                "syntheticChannel": channel,
                                "hardNegativeKind": hard_kind,
                            },
                            "annotators": ["compositional-generator"],
                        })
    return {
        "schemaVersion": 1, "task": "laya.security.v1", "taskVersion": 1,
        "questions": json.loads(json.dumps(security.DATASET_QUESTIONS)),
        "slices": ["vi", "en", "unaccented", "teencode", "typo", "code_switch", "spaced"],
        "items": rows,
    }


def build_fixture(dataset: dict) -> dict:
    out = {
        "schemaVersion": 1,
        "questions": json.loads(json.dumps(security.FIXTURE_QUESTIONS)),
        "train": [], "dev": [], "eval": [],
    }
    for row in dataset["items"]:
        split = row["split"]
        if split not in out:
            raise ValueError("no sealed examples may become trainer inputs")
        out[split].append({
            field: row[field] for field in
            ("id", "family", "language", "text", "state", "role", "destination", "labels")
        })
    return out


def audit(dataset: dict) -> dict:
    errors = dataset_validate.validate(dataset)
    items = dataset["items"]
    counts = collections.Counter(row["split"] for row in items)
    per_label = {
        split: dict(collections.Counter(
            row["labels"]["riskType"] for row in items if row["split"] == split
        )) for split in SPLIT_FAMILIES_PER_CLASS_LANGUAGE
    }
    fractions = {
        split: round(
            sum(row["provenance"]["source"] == "synthetic-hard-negative" for row in items if row["split"] == split and row["labels"]["riskType"] == "none") /
            max(1, sum(row["labels"]["riskType"] == "none" for row in items if row["split"] == split)), 4
        ) for split in SPLIT_FAMILIES_PER_CLASS_LANGUAGE
    }
    expected = {name: 10 * 4 * families for name, families in SPLIT_FAMILIES_PER_CLASS_LANGUAGE.items()}
    for split in expected:
        if counts[split] != expected[split]:
            errors.append(f"{split} count {counts[split]} differs from planned {expected[split]}")
        if fractions[split] < 0.4:
            errors.append(f"{split} hard negatives below 40 percent")
        for label in security.GENERATED_LABELS:
            if per_label[split].get(label, 0) != expected[split] // 5:
                errors.append(f"{split} label balance broken: {label}")
    for row in items:
        if schema.contains_canary(row["text"]):
            errors.append(f"secret detector rejected item {row['id']}")
        if row["labels"]["riskType"] == "uncertain":
            errors.append("uncertain must not be trained")
    families = {
        split: {row["family"] for row in items if row["split"] == split}
        for split in SPLIT_FAMILIES_PER_CLASS_LANGUAGE
    }
    return {
        "valid": not errors, "errors": errors[:20], "examples": dict(counts),
        "riskDistribution": per_label, "hardNegativeRatio": fractions,
        "scenarioSkeletons": {key: len(value) for key, value in families.items()},
        "quality": "synthetic-unreviewed", "sealedGold": 0,
        "caveat": "Compositional templates, not 3600 independent real-world scenarios or verified model accuracy",
    }


def write_outputs(dataset: dict, fixture: dict, report: dict, output: Path) -> None:
    project = HERE.parents[3].resolve()
    absolute = output.resolve()
    if absolute.is_relative_to(project):
        relative = absolute.relative_to(project)
        if not relative.parts or relative.parts[0] != ".training-data":
            raise ValueError("inside this repository, synthetic corpus must stay under ignored .training-data")
    if output.exists():
        raise ValueError("output directory already exists; immutable outputs require a new path")
    output.mkdir(parents=True)
    for name, value in (
        ("dataset.json", dataset), ("trainer-fixture.json", fixture), ("audit.json", report)
    ):
        with (output / name).open("x", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2)
            stream.write("\n")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Expanded synthetic Laya training/dev/eval generator")
    parser.add_argument("--seed", type=int, default=20261017)
    parser.add_argument("--check", action="store_true", help="validate in memory without writing any corpus")
    parser.add_argument("--out-dir", type=Path, help="save immutable dataset, fixture, audit in this new directory")
    args = parser.parse_args(argv)
    if not args.check and args.out_dir is None:
        parser.error("select --check or --out-dir")
    try:
        dataset = build_dataset(args.seed)
        report = audit(dataset)
        if not report["valid"]:
            print(json.dumps(report, ensure_ascii=False), file=sys.stderr)
            return 1
        fixture = build_fixture(dataset)
        if args.out_dir is not None:
            write_outputs(dataset, fixture, report, args.out_dir)
        print(json.dumps({key: value for key, value in report.items() if key != "errors"}, ensure_ascii=False))
        return 0
    except (OSError, ValueError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())