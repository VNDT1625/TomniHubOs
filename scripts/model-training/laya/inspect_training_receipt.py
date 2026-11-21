#!/usr/bin/env python3
"""Read-only status of an existing Laya trial; never start/terminate jobs."""
from __future__ import annotations
import argparse
import json
import subprocess
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dir", type=Path, required=True)
    parser.add_argument("--pid", type=int)
    args = parser.parse_args()
    target = args.dir
    out = {"exists": target.is_dir(), "receiptPresent": (target / "receipt.json").is_file()}
    if out["receiptPresent"]:
        try:
            data = json.loads((target / "receipt.json").read_text(encoding="utf-8"))
            out["status"] = data.get("status")
            out["elapsedSeconds"] = data.get("elapsed_seconds")
            out["riskAccuracy"] = (
                data.get("metrics", {}).get("candidate", {}).get("quality", {}).get("risk_accuracy")
            )
        except (OSError, ValueError) as ex:
            out["receiptError"] = type(ex).__name__
    if args.pid:
        try:
            command = subprocess.run(
                [
                    "powershell.exe", "-NoProfile", "-Command",
                    f"(Get-CimInstance Win32_Process -Filter 'ProcessId={args.pid}').CommandLine",
                ],
                capture_output=True, text=True, timeout=12,
            ).stdout
            out["processRunning"] = bool(command.strip())
            out["processKind"] = (
                "laya_train_and_evaluate" if "train_and_evaluate.py" in command
                else ("unrelated_process" if command.strip() else "not_found")
            )
        except (OSError, subprocess.TimeoutExpired) as ex:
            out["processInspection"] = type(ex).__name__
    if target.is_dir():
        trial_dir = target / "trials"
        out["trialFolders"] = [p.name for p in trial_dir.iterdir()] if trial_dir.is_dir() else []
    print(json.dumps(out))


if __name__ == "__main__":
    main()
