"""Exclusive, fail-closed CUDA experiment preflight for shared TomniHubOS host.

The desktop Laya sidecar must never compete with a training process.
This prevents unexpected OOM and avoids disrupting another agent's GPU
work. Does NOT kill, pause, or modify any foreign process.
"""
from __future__ import annotations

import os
import re
import subprocess


def parse_compute_pids(stdout: str) -> set[int]:
    lines = [line.strip() for line in stdout.splitlines() if line.strip()]
    result = set()
    for line in lines:
        if "No running processes found" in line:
            continue
        first = line.split(",", 1)[0].strip().strip('"')
        if not re.fullmatch(r"[0-9]+", first):
            raise ValueError("cannot reliably identify active GPU compute process")
        result.add(int(first))
    return result


def assert_exclusive_gpu(
    cap_mb: int,
    *,
    compute_result: str | None = None,
    free_mb: int | None = None,
    own_pid: int | None = None,
    margin_mb: int = 384,
) -> dict:
    if cap_mb < 1 or margin_mb < 0:
        raise ValueError("invalid GPU memory contract")
    if compute_result is None:
        read = subprocess.run(
            ["nvidia-smi", "--query-compute-apps=pid,process_name",
             "--format=csv,noheader"], capture_output=True, text=True,
            timeout=10, shell=False, check=False,
        )
        if read.returncode:
            raise RuntimeError("GPU process enumeration unavailable: aborting shared-host training")
        compute_result = read.stdout
    if free_mb is None:
        read = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=10, shell=False, check=False,
        )
        if read.returncode:
            raise RuntimeError("GPU free-memory query unavailable: aborting shared-host training")
        values = [line.strip() for line in read.stdout.splitlines() if line.strip()]
        if len(values) != 1 or not values[0].isdigit():
            raise RuntimeError("unsupported GPU memory report: cannot prove resource exclusivity")
        free_mb = int(values[0])
    current = own_pid if own_pid is not None else os.getpid()
    others = sorted(parse_compute_pids(compute_result) - {current})
    if others:
        raise RuntimeError(
            "GPU_BUSY_SHARED_HOST: other compute processes are active; "
            "refusing to disrupt an existing Laya sidecar or other agent"
        )
    if free_mb < cap_mb + margin_mb:
        raise RuntimeError(
            "GPU_INSUFFICIENT_FREE_MEMORY: refuse CUDA job with less than "
            "requested cap plus safety margin"
        )
    return {
        "exclusive": True,
        "otherComputeProcesses": 0,
        "freeMemoryMiB": free_mb,
        "capMiB": cap_mb,
        "safetyMarginMiB": margin_mb,
    }
