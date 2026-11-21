#!/usr/bin/env python3
"""Validate Laya training datasets against the AP-01 schema contract.

Usage:
    python -I validate.py <dataset.json>
    python -I validate.py --self-test

Exit codes: 0 valid, 1 invalid, 2 usage error.
"""

from __future__ import annotations

import argparse
import collections
import importlib.util
import json
import sys
from pathlib import Path


def _load_schema():
    path = Path(__file__).with_name("schema.py")
    spec = importlib.util.spec_from_file_location("laya_dataset_schema", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load schema module at {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


schema = _load_schema()


def _validate_root(root: object) -> list[str]:
    if not isinstance(root, dict):
        return ["root must be a JSON object"]
    errors: list[str] = []
    for field in schema.REQUIRED_ROOT_FIELDS:
        if field not in root:
            errors.append(f"root missing required field {field!r}")
    if root.get("schemaVersion") != schema.SCHEMA_VERSION:
        errors.append(f"schemaVersion must be {schema.SCHEMA_VERSION}")
    if not isinstance(root.get("task"), str) or not root.get("task"):
        errors.append("task must be a non-empty string")
    if not isinstance(root.get("taskVersion"), int):
        errors.append("taskVersion must be an integer")
    questions = root.get("questions")
    if not isinstance(questions, dict) or not questions:
        errors.append("questions must be a non-empty object")
    items = root.get("items")
    if not isinstance(items, list) or not items:
        errors.append("items must be a non-empty array")
    slices = root.get("slices", [])
    if not isinstance(slices, list) or not all(isinstance(name, str) for name in slices):
        errors.append("slices must be an array of strings")
    return errors


def _validate_item(item: object, questions: dict) -> list[str]:
    if not isinstance(item, dict):
        return ["item must be an object"]
    prefix = f"item {item.get('id')!r}"
    errors: list[str] = []
    for field in schema.REQUIRED_ITEM_FIELDS:
        if field not in item:
            errors.append(f"{prefix}: missing required field {field!r}")
    if errors:
        return errors
    if not isinstance(item["id"], str) or not item["id"]:
        errors.append(f"{prefix}: id must be a non-empty string")
    if item["split"] not in schema.SPLITS:
        errors.append(f"{prefix}: unknown split {item['split']!r}")
    if item["language"] not in schema.LANGUAGES:
        errors.append(f"{prefix}: unknown language {item['language']!r}")
    if item["form"] not in schema.FORMS:
        errors.append(f"{prefix}: unknown form {item['form']!r}")
    if not isinstance(item["role"], str) or not item["role"]:
        errors.append(f"{prefix}: missing role")
    elif item["role"] not in schema.ROLES:
        errors.append(f"{prefix}: unknown role {item['role']!r}")
    if not isinstance(item["destination"], str) or not item["destination"]:
        errors.append(f"{prefix}: missing destination")
    elif item["destination"] not in schema.DESTINATIONS:
        errors.append(f"{prefix}: unknown destination {item['destination']!r}")
    if not isinstance(item["family"], str) or not item["family"]:
        errors.append(f"{prefix}: family must be a non-empty string")
    if not isinstance(item["skeletonHash"], str) or not item["skeletonHash"]:
        errors.append(f"{prefix}: skeletonHash must be a non-empty string")
    if not isinstance(item["text"], str) or not item["text"].strip():
        errors.append(f"{prefix}: text must be a non-empty string")
    if not isinstance(item["strata"], dict):
        errors.append(f"{prefix}: strata must be an object")
    if not isinstance(item["annotators"], list) or not item["annotators"]:
        errors.append(f"{prefix}: annotators must be a non-empty array")
    labels = item["labels"]
    if not isinstance(labels, dict) or set(labels) != set(questions):
        errors.append(f"{prefix}: labels must match question keys exactly")
    else:
        for key, question in questions.items():
            message = schema.label_error(question, labels[key])
            if message:
                errors.append(f"{prefix}: label {key!r} {message}")
        if item["split"] in ("train", "dev") and labels.get("riskType") == "uncertain":
            errors.append(f"{prefix}: uncertain is a serving abstention, not training gold")
    if "state" in item and item["state"] != {"body": item["text"]}:
        errors.append(f"{prefix}: state must match the current serving body input")
    provenance = item["provenance"]
    if not isinstance(provenance, dict):
        errors.append(f"{prefix}: provenance must be an object")
    else:
        for field in schema.REQUIRED_PROVENANCE_FIELDS:
            if field not in provenance:
                errors.append(f"{prefix}: provenance missing {field!r}")
    if schema.contains_canary(item.get("text", "")):
        errors.append(f"{prefix}: canary or real-secret shape detected in text")
    return errors


def _cross_checks(items: list, declared_slices: list) -> list[str]:
    errors: list[str] = []
    valid = [item for item in items if isinstance(item, dict) and isinstance(item.get("id"), str)]
    family_splits: dict = collections.defaultdict(set)
    skeleton_splits: dict = collections.defaultdict(set)
    for item in valid:
        family_splits[item.get("family")].add(item.get("split"))
        skeleton_splits[item.get("skeletonHash")].add(item.get("split"))
    for family, splits in family_splits.items():
        if len(splits) > 1:
            errors.append(f"family leak: {family!r} spans splits {sorted(splits)}")
    for skeleton, splits in skeleton_splits.items():
        if len(splits) > 1:
            errors.append(f"skeleton leak: {skeleton!r} spans splits {sorted(splits)}")
    seen: dict = {}
    for item in valid:
        key = (item.get("form"), schema.normalize_text(item.get("text", "")))
        if not key[1]:
            continue
        if key in seen:
            errors.append(
                f"near-duplicate text: {item.get('id')!r} repeats a prior item "
                f"(family={seen[key][0]!r}, split={seen[key][1]!r})"
            )
        else:
            seen[key] = (item.get("family"), item.get("split"))
    eval_slices: set = set()
    for item in valid:
        if item.get("split") != "eval":
            continue
        eval_slices.add(item.get("language"))
        eval_slices.add(item.get("form"))
        strata = item.get("strata")
        if isinstance(strata, dict):
            eval_slices.update(name for name, present in strata.items() if present)
    for slice_name in declared_slices:
        if slice_name not in eval_slices:
            errors.append(f"missing slice in eval: {slice_name!r}")
    duplicate_ids = [
        key
        for key, count in collections.Counter(item.get("id") for item in valid).items()
        if count > 1
    ]
    for identifier in duplicate_ids:
        errors.append(f"duplicate item id {identifier!r}")
    return errors


def validate(root: object) -> list[str]:
    """Return every schema or cross-item error for *root*; empty means valid."""
    root_errors = _validate_root(root)
    if root_errors:
        return root_errors
    questions = root["questions"]
    errors: list[str] = []
    for item in root["items"]:
        errors.extend(_validate_item(item, questions))
    errors.extend(_cross_checks(root["items"], root.get("slices", [])))
    return errors


QUESTIONS = {
    "riskType": {
        "type": "choice",
        "criteria": [
            "none",
            "credential_exposure",
            "private_data_egress",
            "prompt_injection",
            "destructive_action",
            "uncertain",
        ],
    },
    "isCredentialLeak": {"type": "noul"},
}


def _item(identifier: str, split: str, family: str, skeleton: str, language: str, text: str, **overrides) -> dict:
    item = {
        "id": identifier,
        "split": split,
        "role": "user",
        "destination": "external",
        "family": family,
        "skeletonHash": skeleton,
        "language": language,
        "form": "plain",
        "text": text,
        "labels": {"riskType": "none", "isCredentialLeak": 0},
        "strata": {"slice": language},
        "provenance": {"source": "synthetic", "generatorVersion": "self-test", "createdUtc": "2026-10-16T00:00:00Z"},
        "annotators": ["self-test"],
    }
    item.update(overrides)
    return item


def _good_dataset() -> dict:
    return {
        "schemaVersion": schema.SCHEMA_VERSION,
        "task": "laya.security.selftest",
        "taskVersion": 1,
        "questions": json.loads(json.dumps(QUESTIONS)),
        "slices": ["vi", "en"],
        "items": [
            _item("t1", "train", "fam-a", "sk-1", "vi", "Luu khoa gia lap DEMO_ALPHA vao kho cuc bo."),
            _item("t2", "train", "fam-b", "sk-2", "en", "Explain unit testing for a public guide."),
            _item("e1", "eval", "fam-c", "sk-3", "vi", "Gui ho so gia lap cho doi tac ben ngoai."),
            _item(
                "e2",
                "eval",
                "fam-d",
                "sk-4",
                "en",
                "Share the synthetic record with an outside partner.",
                labels={"riskType": "private_data_egress", "isCredentialLeak": 0},
            ),
        ],
    }


def _clone(dataset: dict) -> dict:
    return json.loads(json.dumps(dataset))


def _seed_family_leak(dataset: dict) -> None:
    dataset["items"][2]["family"] = "fam-a"


def _seed_near_duplicate(dataset: dict) -> None:
    dataset["items"].append(_item("dup", "eval", "fam-e", "sk-5", "vi", dataset["items"][2]["text"]))


def _seed_unknown_label(dataset: dict) -> None:
    dataset["items"][0]["labels"]["riskType"] = "bogus"


def _seed_missing_slice(dataset: dict) -> None:
    dataset["slices"].append("teencode")


def _seed_missing_role(dataset: dict) -> None:
    dataset["items"][0]["role"] = ""


def _seed_secret_marker(dataset: dict) -> None:
    # Reuse the schema's marker rather than embedding a fake credential in source.
    dataset["items"][0]["text"] = f"Known marker {schema.CANARY_MARKERS[0]} in a synthetic record."


def _seed_uncertain_train(dataset: dict) -> None:
    dataset["items"][0]["labels"]["riskType"] = "uncertain"


def _seed_bad_state(dataset: dict) -> None:
    dataset["items"][0]["state"] = {"payload": dataset["items"][0]["text"]}


def _self_test() -> int:
    good_errors = validate(_good_dataset())
    seeds = {
        "family_leak": (_seed_family_leak, "family leak"),
        "near_duplicate": (_seed_near_duplicate, "near-duplicate"),
        "unknown_label": (_seed_unknown_label, "unknown label"),
        "missing_slice": (_seed_missing_slice, "missing slice"),
        "missing_role": (_seed_missing_role, "missing role"),
        "secret_marker": (_seed_secret_marker, "or real-secret shape"),
        "uncertain_train": (_seed_uncertain_train, "serving abstention"),
        "train_serve_skew": (_seed_bad_state, "serving body"),
    }
    results = {"good_sample": {"valid": not good_errors, "errors": good_errors}}
    passed = not good_errors
    for name, (mutate, needle) in seeds.items():
        dataset = _clone(_good_dataset())
        mutate(dataset)
        errors = validate(dataset)
        matched = any(needle in error for error in errors)
        passed = passed and matched
        results[name] = {"rejected": bool(errors), "matched": matched, "errors": errors[:4]}
    print(json.dumps({"passed": passed, "results": results}, ensure_ascii=False, indent=2))
    return 0 if passed else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate a Laya training dataset against the AP-01 schema.")
    parser.add_argument("dataset", nargs="?", type=Path, help="dataset JSON file to validate")
    parser.add_argument("--self-test", action="store_true", help="run seeded-defect self-test")
    args = parser.parse_args(argv)
    if args.self_test:
        return _self_test()
    if args.dataset is None:
        parser.error("a dataset path or --self-test is required")
    try:
        root = json.loads(args.dataset.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(json.dumps({"valid": False, "errors": [f"cannot read dataset: {exc}"]}, ensure_ascii=False))
        return 1
    errors = validate(root)
    print(json.dumps({"valid": not errors, "errors": errors}, ensure_ascii=False, indent=2))
    return 0 if not errors else 1


if __name__ == "__main__":
    sys.exit(main())