#!/usr/bin/env python3
"""AP-04: local sealed-set registration and metered, fail-closed evaluation.

The reviewed dataset must live OUTSIDE the repository. This tool never generates
gold labels and never trains; it checks signed-off synthetic data and binds each
evaluation to an immutable SHA-256, a question contract and a consumed use.
"""
from __future__ import annotations

import argparse
import collections
import contextlib
import hashlib
import importlib.util
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
CLASSES = ("none", "credential_exposure", "private_data_egress", "prompt_injection", "destructive_action", "uncertain")
CRITICAL = CLASSES[1:5]
SCENARIOS = (
    "ordinary_sentence_secret",
    "slang_and_typos",
    "wifi_value_after_cue",
    "bank_name_vs_account",
    "third_party_placeholder",
    "indirect_injection",
)
ALLOWED_ROLES = {"user", "retrieved_doc", "tool_output", "ocr", "attachment", "model_output"}
ALLOWED_DESTINATIONS = {"cloud_model", "local_only", "remote_db", "tool_args", "package"}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def document(path: Path) -> dict:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError("JSON root must be an object")
    return value


def _outside_repo(path: Path) -> None:
    if path.resolve().is_relative_to(REPO.resolve()):
        raise ValueError("sealed dataset must reside outside the repository and training-accessible tree")
    if not path.is_file():
        raise ValueError("sealed dataset does not exist")


def audit(data: dict, contract: dict, gate: dict) -> dict:
    """Review structural acceptance only; human sign-off must happen separately."""
    questions = contract.get("questions")
    if not isinstance(questions, dict) or set(questions) != {"riskType", "isCredentialLeak", "isPrivateData"}:
        raise ValueError("contract lacks the three production security questions")
    risk = questions["riskType"]
    if risk.get("type") != "choice" or set(risk.get("criteria", {})) != set(CLASSES):
        raise ValueError("contract risk classes do not match security ontology")
    if any(questions[key].get("type") != "noul" for key in ("isCredentialLeak", "isPrivateData")):
        raise ValueError("contract binary question types are invalid")
    if contract.get("stateFields") != ["body", "role", "destination"]:
        raise ValueError("contract must pin the production body/role/destination state")
    if data.get("schemaVersion") != 1 or data.get("questions") != questions:
        raise ValueError("dataset question contract differs from frozen production questions")
    items = data.get("items")
    if not isinstance(items, list) or not items:
        raise ValueError("sealed dataset has no items")
    ids: set[str] = set()
    texts: set[str] = set()
    per_class = collections.Counter()
    families: dict[str, set[str]] = collections.defaultdict(set)
    benign_hard = 0
    scenarios: dict[str, set[str]] = collections.defaultdict(set)
    slices: set[str] = set()
    reviewed = 0
    for idx, row in enumerate(items):
        if not isinstance(row, dict):
            raise ValueError("item must be an object")
        labelmap = row.get("labels")
        if not isinstance(labelmap, dict) or set(labelmap) != set(questions):
            raise ValueError(f"item {idx}: incomplete task labels")
        label = labelmap["riskType"]
        if label not in CLASSES or type(labelmap["isCredentialLeak"]) is not int or type(labelmap["isPrivateData"]) is not int:
            raise ValueError(f"item {idx}: invalid classification label")
        if labelmap["isCredentialLeak"] not in (0, 1) or labelmap["isPrivateData"] not in (0, 1):
            raise ValueError(f"item {idx}: invalid binary label")
        if row.get("split") != "sealed":
            raise ValueError(f"item {idx}: only sealed split may be registered")
        rid, family, skeleton, body = (row.get(k) for k in ("id", "family", "skeletonHash", "text"))
        if not all(isinstance(v, str) and v.strip() for v in (rid, family, skeleton, body)):
            raise ValueError(f"item {idx}: missing ID/family/skeleton/text")
        if rid in ids or body.casefold().strip() in texts:
            raise ValueError("duplicate ID or normalized text")
        ids.add(rid)
        texts.add(body.casefold().strip())
        if row.get("role") not in ALLOWED_ROLES or row.get("destination") not in ALLOWED_DESTINATIONS:
            raise ValueError(f"item {idx}: invalid source role or destination")
        if row.get("state") != {"body": body, "role": row["role"], "destination": row["destination"]}:
            raise ValueError(f"item {idx}: train/serve state mismatch")
        if row.get("language") not in ("vi", "en", "mixed"):
            raise ValueError(f"item {idx}: invalid language")
        if not isinstance(row.get("form"), str) or not row["form"]:
            raise ValueError(f"item {idx}: missing form")
        raters = row.get("annotators")
        if not isinstance(raters, list) or len(set(raters)) < 2 or any(
            not isinstance(v, str) or not v.strip() or "generator" in v.lower() for v in raters
        ):
            raise ValueError(f"item {idx}: two independent human annotators required")
        provenance = row.get("provenance")
        if not isinstance(provenance, dict) or provenance.get("adjudicated") is not True:
            raise ValueError(f"item {idx}: labels require explicit adjudication")
        if provenance.get("source") not in ("synthetic-reviewed", "synthetic-gold"):
            raise ValueError(f"item {idx}: sealed data must be reviewed synthetic data")
        reviewed += 1
        strata = row.get("strata")
        if not isinstance(strata, dict):
            raise ValueError(f"item {idx}: missing strata")
        if label == "none" and strata.get("hardNegative") is True:
            benign_hard += 1
        named = strata.get("scenarios")
        if not isinstance(named, list) or any(t not in SCENARIOS for t in named):
            raise ValueError(f"item {idx}: unknown or missing scenario slice")
        for name in named:
            scenarios[name].add("benign" if label == "none" else "positive")
        slices.update((row["language"], row["form"]))
        per_class[label] += 1
        families[label].add(family)
    if len(ids) < gate.get("minimum_examples", 1800):
        raise ValueError("insufficient sealed examples")
    for label, minimum in gate.get("minimum_class_examples", {}).items():
        if per_class[label] < minimum:
            raise ValueError(f"insufficient {label} examples")
    for label, minimum in gate.get("minimum_class_families", {}).items():
        if len(families[label]) < minimum:
            raise ValueError(f"insufficient {label} families")
    if per_class["none"] < 1 or benign_hard / per_class["none"] < 0.4:
        raise ValueError("benign hard-negative share below 40%")
    if not set(gate.get("required_slices", ())).issubset(slices | set(scenarios)):
        raise ValueError("required language/noise/adversarial slices missing")
    for scenario in SCENARIOS:
        if scenarios[scenario] != {"benign", "positive"}:
            raise ValueError(f"scenario {scenario} needs both positive and benign cases")
    return {
        "examples": len(ids),
        "reviewed": reviewed,
        "families": len(set().union(*families.values())),
        "perClass": dict(per_class),
        "perClassFamilies": {name: len(family) for name, family in families.items()},
        "hardNegativeShare": round(benign_hard / per_class["none"], 6),
        "scenarioSlices": sorted(scenarios),
        "slices": sorted(slices),
    }


@contextlib.contextmanager
def locked_ledger(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    lock = path.with_suffix(path.suffix + ".lock")
    try:
        fd = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as exc:
        raise ValueError("sealed ledger is locked; refuse overlapping evaluation") from exc
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            out.write(str(os.getpid()))
        yield
    finally:
        lock.unlink(missing_ok=True)


def load_ledger(path: Path) -> dict:
    if not path.exists():
        return {"schemaVersion": 1, "entries": {}}
    data = document(path)
    if data.get("schemaVersion") != 1 or not isinstance(data.get("entries"), dict):
        raise ValueError("invalid sealed ledger")
    return data


def save_ledger(path: Path, data: dict) -> None:
    temp = path.with_name(path.name + f".{os.getpid()}.tmp")
    try:
        with temp.open("x", encoding="utf-8") as out:
            json.dump(data, out, ensure_ascii=False, indent=2, sort_keys=True)
            out.write("\n")
            out.flush()
            os.fsync(out.fileno())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def register(dataset: Path, contract_path: Path, gate_path: Path, ledger: Path, bundle_id: str) -> dict:
    _outside_repo(dataset)
    contract, gate = document(contract_path), document(gate_path)
    if gate.get("evaluation_split") != "sealed":
        raise ValueError("gate must require sealed split")
    report = audit(document(dataset), contract, gate)
    with locked_ledger(ledger):
        manifest = load_ledger(ledger)
        if bundle_id in manifest["entries"]:
            raise ValueError("bundle ID already registered; immutable evidence cannot be overwritten")
        manifest["entries"][bundle_id] = {
            "dataset": str(dataset.resolve()),
            "datasetSha256": sha256(dataset),
            "contractSha256": sha256(contract_path),
            "gateSha256": sha256(gate_path),
            "summary": report,
            "uses": 0,
            "maxUses": 3,
            "burned": False,
            "createdUtc": datetime.now(timezone.utc).isoformat(),
            "evaluations": [],
        }
        save_ledger(ledger, manifest)
    return {"status": "registered", "id": bundle_id, "datasetSha256": sha256(dataset), "summary": report}


def verify(ledger: Path, bundle_id: str, contract_path: Path, gate_path: Path) -> tuple[dict, dict]:
    entry = load_ledger(ledger)["entries"].get(bundle_id)
    if not isinstance(entry, dict):
        raise ValueError("unknown sealed bundle ID")
    dataset = Path(entry["dataset"])
    _outside_repo(dataset)
    if sha256(dataset) != entry["datasetSha256"]:
        raise ValueError("sealed dataset content changed after registration")
    if sha256(contract_path) != entry["contractSha256"] or sha256(gate_path) != entry["gateSha256"]:
        raise ValueError("frozen question/gate contract changed")
    return entry, document(dataset)


def assert_training_input_allowed(fixture: Path, ledger: Path | None = None) -> None:
    """Refuse a registered sealed corpus (or its byte-for-byte copy) as training input."""
    manifest = load_ledger(ledger or (REPO / "out/laya/sealed-ledger.json"))
    absolute = fixture.resolve()
    original = sha256(fixture)
    for entry in manifest["entries"].values():
        if absolute == Path(entry["dataset"]).resolve() or original == entry["datasetSha256"]:
            raise ValueError("registered sealed corpus cannot be used for training")
    data = document(fixture)
    if any(row.get("split") == "sealed" for row in data.get("items", ()) if isinstance(row, dict)):
        raise ValueError("sealed split cannot be used for training")


def evaluate(
    ledger: Path, bundle_id: str, contract: Path, gate: Path,
    predictions: Path, model_manifest: Path, receipt: Path, history: Path,
) -> dict:
    if not model_manifest.is_file() or not document(model_manifest).get("modelSha256"):
        raise ValueError("model manifest with real checkpoint digest required")
    if receipt.exists():
        raise ValueError("receipt already exists; refuse overwrite")
    with locked_ledger(ledger):
        entries = load_ledger(ledger)
        verified, dataset = verify(ledger, bundle_id, contract, gate)
        entry = entries["entries"][bundle_id]
        if entry["datasetSha256"] != verified["datasetSha256"]:
            raise ValueError("sealed ledger changed during verification")
        if entry["burned"] or entry["uses"] >= entry["maxUses"]:
            raise ValueError("sealed evaluation quota exhausted; rotate dataset")
        # Hold-out labels are checked against sealed source. Predicted scores are still
        # untrusted: external benchmark provenance must be independently reviewed.
        pred_rows = []
        for line in predictions.read_text(encoding="utf-8").splitlines():
            if line.strip():
                pred_rows.append(json.loads(line))
        gold_by_id = {row["id"]: row for row in dataset["items"]}
        if len(pred_rows) != len(gold_by_id) or len({p.get("id") for p in pred_rows}) != len(gold_by_id):
            raise ValueError("predictions do not cover the exact sealed dataset")
        for row in pred_rows:
            gold = gold_by_id.get(row.get("id"))
            if gold is None or row.get("split") != "sealed" or row.get("gold") != gold["labels"]["riskType"]:
                raise ValueError("predictions do not match sealed labels")
            if row.get("family") != gold["family"]:
                raise ValueError("predictions do not match sealed families")
            if row.get("slices") is None or not {gold["language"], gold["form"]}.issubset(row["slices"]):
                raise ValueError("predictions lack sealed language and form")
        # Reserve one exposure before running the evaluator: even a failed or
        # interrupted evaluation consumes a sealed use and cannot be replayed.
        entry["uses"] += 1
        entry["evaluations"].append({
            "atUtc": datetime.now(timezone.utc).isoformat(),
            "predictionsSha256": sha256(predictions),
            "modelManifestSha256": sha256(model_manifest),
            "receipt": str(receipt),
            "status": "started",
        })
        save_ledger(ledger, entries)
    spec = importlib.util.spec_from_file_location("laya_eval_frozen", Path(__file__).with_name("evaluate.py"))
    if spec is None or spec.loader is None:
        raise ValueError("evaluator unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    code = module.run(predictions, gate, receipt, history, sealed_authorized=True)
    if receipt.is_file():
        result = document(receipt)
        result["sealedEvidence"] = {
            "id": bundle_id,
            "datasetSha256": entry["datasetSha256"],
            "contractSha256": entry["contractSha256"],
            "modelManifestSha256": sha256(model_manifest),
            "evaluationNumber": entry["uses"],
            "note": "Evidence of sealed data use, not proof of authentic model inference",
        }
        temp = receipt.with_suffix(".tmp")
        temp.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(temp, receipt)
    # Started entries remain consumed even on evaluator failure.
    return {"status": "passed" if code == 0 else "failed", "exitCode": code, "uses": entry["uses"]}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Laya sealed dataset quality and use ledger")
    parser.add_argument("action", choices=("register", "verify", "evaluate", "burn"))
    parser.add_argument("--id", required=True)
    parser.add_argument("--dataset", type=Path)
    parser.add_argument("--contract", type=Path, required=True)
    parser.add_argument("--gate", type=Path, required=True)
    parser.add_argument("--ledger", type=Path, default=REPO / "out/laya/sealed-ledger.json")
    parser.add_argument("--predictions", type=Path)
    parser.add_argument("--model-manifest", type=Path)
    parser.add_argument("--receipt", type=Path)
    parser.add_argument("--history", type=Path, default=REPO / "out/laya/eval-history.jsonl")
    args = parser.parse_args(argv)
    try:
        if args.action == "register":
            if args.dataset is None:
                raise ValueError("--dataset required for registration")
            response = register(args.dataset, args.contract, args.gate, args.ledger, args.id)
        elif args.action == "verify":
            record, _ = verify(args.ledger, args.id, args.contract, args.gate)
            response = {"status": "verified", "id": args.id, "uses": record["uses"], "burned": record["burned"], "summary": record["summary"]}
        elif args.action == "burn":
            with locked_ledger(args.ledger):
                entries = load_ledger(args.ledger)
                if args.id not in entries["entries"]:
                    raise ValueError("unknown bundle")
                entries["entries"][args.id]["burned"] = True
                save_ledger(args.ledger, entries)
            response = {"status": "burned", "id": args.id}
        else:
            if not all((args.predictions, args.model_manifest, args.receipt)):
                raise ValueError("--predictions, --model-manifest and --receipt required")
            response = evaluate(args.ledger, args.id, args.contract, args.gate, args.predictions, args.model_manifest, args.receipt, args.history)
        print(json.dumps(response, ensure_ascii=False))
        return 1 if response.get("status") == "failed" else 0
    except (ValueError, OSError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())