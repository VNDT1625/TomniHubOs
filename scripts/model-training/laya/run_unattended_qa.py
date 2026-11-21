#!/usr/bin/env python3
"""One-shot unattended *diagnostic* Laya QA pipeline.

Runs all self-service synthetic QA, a lexical risk baseline, an off-grammar
AI-authored challenge, a bounded pilot fixture, current production contract
readout and fail-closed release preflight. GPU tuning only with --run-gpu.
No sealed gold reads, private logs, network providers, commits or activation.

Exit 0: diagnostic completed, release preflight not blocked (not approval).
Exit 2: diagnostic completed and release preflight BLOCKED, expected without gold.
Exit 3: an input/preflight/tool run failed; never treat missing evidence as PASS.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DATA_ROOT = REPO / ".training-data"
CHECKPOINT_RELATIVE = Path("scripts/model-training/laya")


def _within_ignored(path: Path) -> bool:
    return path.resolve().is_relative_to(DATA_ROOT.resolve())


def _run(argv: list[str], *, seconds: int, capture: bool = False) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(argv, cwd=str(REPO), text=True, input="", capture_output=True,
                            shell=False, timeout=seconds, check=False)
    if result.returncode:
        print(json.dumps({
            "step": Path(argv[1]).name if len(argv) > 1 else Path(argv[0]).name,
            "exitCode": result.returncode,
            # Include limited diagnostic output, not the training/corpus contents.
            "stderrLast": (result.stderr or "")[-700:],
            "stdoutLast": (result.stdout or "")[-500:],
        }, ensure_ascii=False), file=sys.stderr)
    return result


def run(dataset: Path, output_dir: Path, gpu_receipt: Path | None,
        checkpoint_cache: Path | None, run_gpu: bool) -> dict:
    if not _within_ignored(dataset) or not dataset.is_file():
        raise ValueError("only a local .training-data synthetic dataset is accepted")
    if not _within_ignored(output_dir) or output_dir.exists() or not output_dir.parent.is_dir():
        raise ValueError("output must be a fresh directory under ignored .training-data")
    if run_gpu == (gpu_receipt is not None):
        raise ValueError("specify exactly one: --run-gpu or --gpu-receipt")
    if run_gpu and (checkpoint_cache is None or not (checkpoint_cache / "rl_agent_config.json").is_file()):
        raise ValueError("GPU run needs an existing compatible local checkpoint")
    if gpu_receipt and (not _within_ignored(gpu_receipt) or not gpu_receipt.is_file()):
        raise ValueError("GPU receipt must be in ignored .training-data")
    output_dir.mkdir()
    stages = []
    python = sys.executable
    py = lambda rel: str(REPO / CHECKPOINT_RELATIVE / rel)
    def step(name: str, cmd: list[str], seconds: int = 120, accepted: set[int] = {0}) -> subprocess.CompletedProcess[str]:
        result = _run(cmd, seconds=seconds)
        stages.append({"name": name, "exitCode": result.returncode, "passed": result.returncode in accepted})
        if result.returncode not in accepted:
            raise RuntimeError(f"{name} did not complete with an accepted exit code")
        return result

    step("audit", [python, "-I", py("gen/quality_audit.py"),
                   "--dataset", str(dataset), "--output", str(output_dir / "quality.json")])
    step("fixed_ai_challenge", [python, "-I", py("gen/off_grammar_challenge.py"),
                               "--output", str(output_dir / "off-grammar-challenge.json")])
    step("two_lexical_baselines", [
        python, "-I", py("gen/local_baseline.py"), "--dataset", str(dataset),
        "--challenge", str(output_dir / "off-grammar-challenge.json"),
        "--output", str(output_dir / "lexical-baseline.json"),
    ])
    step("bounded_pilot_fixture", [
        python, "-I", py("gen/prepare_pilot.py"), "--dataset", str(dataset),
        "--output-dir", str(output_dir / "pilot"),
    ])
    if run_gpu:
        source = output_dir / "gpu"
        step("bounded_cuda_pilot", [
            python, "-I", py("train_and_evaluate.py"),
            "--fixture", str(output_dir / "pilot" / "fixture.json"),
            "--checkpoint-cache", str(checkpoint_cache), "--output-dir", str(source),
            "--device", "cuda", "--steps", "2", "--training-mode", "head-only",
            "--bounded-trials", "1", "--train-batch-size", "4",
            "--max-gpu-memory-mb", "2048", "--benchmark-repeats", "1",
            "--minimum-eval-examples", "20", "--seed", "20261017",
        ], seconds=240, accepted={0, 1})
        used_receipt = source / "receipt.json"
        if not used_receipt.is_file():
            raise RuntimeError("training did not emit a receipt")
    else:
        used_receipt = gpu_receipt
    contract_cmd = ["bunx", "tsx", py("exportProductionContract.ts")]
    # No shell or ambient package installs requested: bunx resolves local tooling.
    contract_result = step("production_shape_snapshot", contract_cmd, seconds=60)
    contract = json.loads(contract_result.stdout)
    (output_dir / "production-contract.json").write_text(
        json.dumps(contract, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    result = step("release_preflight", [
        python, "-I", py("gates/release_preflight.py"),
        "--quality", str(output_dir / "quality.json"),
        "--baseline", str(output_dir / "lexical-baseline.json"),
        "--gpu-receipt", str(used_receipt),
        "--contract", str(output_dir / "production-contract.json"),
        "--output", str(output_dir / "release-gate.json"),
    ], seconds=40, accepted={0, 2})
    decision = json.loads((output_dir / "release-gate.json").read_text(encoding="utf-8"))
    summary = {
        "status": decision["status"],
        "schemaVersion": 1,
        "allDiagnosticStagesExecuted": True,
        "stages": stages,
        "goldApproved": False, "candidateActivated": False,
        "releaseBlockers": decision["blockers"],
        "reportPath": str(output_dir / "release-gate.json"),
    }
    (output_dir / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dataset", required=True, type=Path)
    parser.add_argument("--out-dir", required=True, type=Path)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--gpu-receipt", type=Path)
    group.add_argument("--run-gpu", action="store_true")
    parser.add_argument("--checkpoint-cache", type=Path)
    args = parser.parse_args(argv)
    try:
        summary = run(args.dataset, args.out_dir, args.gpu_receipt, args.checkpoint_cache, args.run_gpu)
        print(json.dumps({k: value for k, value in summary.items() if k != "stages"}, ensure_ascii=False))
        return 2 if summary["status"] == "BLOCKED" else 0
    except (OSError, TypeError, ValueError, KeyError, RuntimeError, subprocess.TimeoutExpired, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "UNVERIFIED", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
