#!/usr/bin/env python3
"""Fail-closed Laya source-to-release evidence gate (read-only evaluation).

Consumes only diagnostic receipts/snapshots, emits a machine-readable decision.
Cannot register sealed data, deploy candidates, alter runtime, or grant approval.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]


def read_object(path: Path) -> dict:
    obj = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(obj, dict):
        raise ValueError(f"{path.name}: expected JSON object")
    return obj


def fingerprint(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def decide(quality: dict, baseline: dict, gpu: dict, contract: dict) -> dict:
    if (quality.get("status") not in ("synthetic_diagnostic_only", "failed_contract")
        or "contractPassed" not in quality
        or baseline.get("status") != "synthetic_diagnostic_only"
        or baseline.get("challengeIsAIAuthoredNotHumanReviewed") is not True
        or "results" not in baseline
        or gpu.get("status") not in (
            "failed_dev_quality_gate", "passed_dev_only_inactive_candidate", "blocked_preflight"
        )
        or contract.get("kind") != "CURRENT_SOURCE_SNAPSHOT_NOT_ACCEPTANCE"
        or not isinstance(contract.get("stateFields"), list)
        or not isinstance(contract.get("requiredStateFields"), list)):
        raise ValueError("unsupported or incomplete diagnostic receipts")
    if "challenge" not in baseline["results"].get("scrubbed_artificial_identifiers", {}).get("scores", {}):
        raise ValueError("off-grammar AI diagnostic is required")
    blockers = []
    if not quality["contractPassed"]:
        blockers.append("synthetic_dataset_fails_schema_or_semantic_leakage_audit")
    if quality.get("reviewedGold", 0) < 1800:
        blockers.append("independent_human_adjudicated_sealed_gold_not_verified")
    if quality.get("fullTrainingRecommended") is not True:
        blockers.append("synthetic_only_training_corpus_not_approved_for_full_training")
    if contract["stateFields"] != contract["requiredStateFields"]:
        blockers.append("production_input_shape_missing_role_and_destination")
    if gpu.get("status") != "passed_dev_only_inactive_candidate":
        blockers.append("inactive_checkpoint_failed_or_did_not_run_dev_gate")
    elif gpu.get("checkpoint") is None:
        blockers.append("candidate_checkpoint_absent_even_after_dev_status")
    # Even a dev-passing candidate MUST NOT qualify release on synthetic metrics.
    blockers.append("int8_parity_and_independent_sealed_runtime_gates_unverified")
    m = gpu.get("metrics") or {}
    selection = (m.get("candidate") or {}).get("quality") or {}
    matched_baseline = ((m.get("baseline") or {}).get("dev_quality") or {})
    matched_dev_risk_gain = None
    if "risk_accuracy" in matched_baseline and "risk_accuracy" in selection:
        matched_dev_risk_gain = round(selection["risk_accuracy"] - matched_baseline["risk_accuracy"], 6)
    lg = baseline["results"]["scrubbed_artificial_identifiers"]["scores"]
    report = {
        "status": "BLOCKED" if blockers else "READY_FOR_INDEPENDENT_REVIEW",
        "kind": "laya-release-preflight-diagnostic-only",
        "blockers": blockers,
        "syntheticDataContractPassed": quality["contractPassed"],
        "syntheticCoreOverlap": quality.get("semanticCoreOverlap"),
        "goldCountVerified": 0,
        "productionInputFields": contract["stateFields"],
        "productionRequiredFields": contract["requiredStateFields"],
        "gpuTrainingReceiptStatus": gpu["status"],
        "gpuDevRiskAccuracy": selection.get("risk_accuracy"),
        "gpuBaselineSameDevRiskAccuracy": matched_baseline.get("risk_accuracy"),
        "gpuRiskAccuracyChangeOnSameDev": matched_dev_risk_gain,
        "gpuPeakReservedMb": (gpu.get("gpu_memory") or {}).get("peak_reserved_mb"),
        "gpuElapsedSeconds": gpu.get("elapsed_seconds"),
                "gpuDevThreeHeadAccuracy": selection.get("accuracy"),
        "gpuJointSecurityDiagnostic": selection.get("jointSecurity"),
        "gpuDevBinaryPositiveRecall": {
            name: (selection.get("by_question", {}).get(name, {})
                   .get("positive_metrics", {}).get("recall"))
            for name in ("isCredentialLeak", "isPrivateData")
        },
        "gpuDevCriticalRiskRecall": {
            name: (selection.get("by_question", {}).get("riskType", {})
                   .get("labels", {}).get(name, {}).get("recall"))
            for name in ("credential_exposure", "private_data_egress",
                         "prompt_injection", "destructive_action")
        },
        "gpuDevOnlyThresholdProbe": (m.get("candidate") or {}).get("threshold_probe_dev_only"),
        "gpuTrainOnlyFittedDevHoldoutProbe": (m.get("candidate") or {}).get("threshold_probe_fitted_on_train"),
        "lexicalBaselineSyntheticEvalMacroF1": lg["eval"]["macroF1"],
        "lexicalBaselineAIAuthoredChallengeMacroF1": lg["challenge"]["macroF1"],
        "humanSignoff": False,
        "candidateActivated": False,
        "sealedAcceptanceEvaluationsConsumed": 0,
        "notAnAutomaticShipGateApproval": True,
    }
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    for param in ("quality", "baseline", "gpu_receipt", "contract", "output"):
        parser.add_argument("--" + param.replace("_", "-"), type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        output = args.output.resolve()
        if not output.is_relative_to((REPO / ".training-data").resolve()) or output.exists() or not output.parent.is_dir():
            raise ValueError("new report must live in ignored .training-data")
        paths = {name: getattr(args, name) for name in ("quality", "baseline", "gpu_receipt", "contract")}
        objects = {key: read_object(path) for key, path in paths.items()}
        report = decide(objects["quality"], objects["baseline"], objects["gpu_receipt"], objects["contract"])
        report["evidenceSHA256"] = {key: fingerprint(path) for key, path in paths.items()}
        with output.open("x", encoding="utf-8") as stream:
            json.dump(report, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        print(json.dumps({
            "status": report["status"],
            "blockers": report["blockers"],
            "gpuDevRiskAccuracy": report["gpuDevRiskAccuracy"],
            "gpuBaselineSameDevRiskAccuracy": report["gpuBaselineSameDevRiskAccuracy"],
            "gpuRiskAccuracyChangeOnSameDev": report["gpuRiskAccuracyChangeOnSameDev"],
            "gpuPeakReservedMb": report["gpuPeakReservedMb"],
            "offGrammarMacroF1": report["lexicalBaselineAIAuthoredChallengeMacroF1"],
            "output": str(output),
        }))
        return 2 if report["status"] == "BLOCKED" else 0
    except (OSError, KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "invalid_evidence", "reason": str(exc)}), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())