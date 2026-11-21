#!/usr/bin/env python3
"""GPU ownership guard protects the live desktop Laya sidecar."""
from __future__ import annotations
import sys
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import gpu_preflight as gpu


class GpuPreflightTests(unittest.TestCase):
    def test_rejects_other_gpu_python_process(self):
        with self.assertRaisesRegex(RuntimeError, "GPU_BUSY_SHARED_HOST"):
            gpu.assert_exclusive_gpu(
                2048, compute_result="68572, C:\\Python\\python.exe",
                free_mb=2628, own_pid=1000
            )

    def test_refuses_even_if_gpu_free_memory_is_large(self):
        with self.assertRaisesRegex(RuntimeError, "GPU_BUSY"):
            gpu.assert_exclusive_gpu(
                2048, compute_result="1001, laya_sidecar.py",
                free_mb=4000, own_pid=1000,
            )

    def test_self_gpu_process_is_allowed_with_margin(self):
        result = gpu.assert_exclusive_gpu(
            2048, compute_result="1000, python.exe",
            free_mb=2628, own_pid=1000,
        )
        self.assertTrue(result["exclusive"])
        self.assertEqual(result["otherComputeProcesses"], 0)

    def test_rejects_insufficient_free_memory(self):
        with self.assertRaisesRegex(RuntimeError, "GPU_INSUFFICIENT"):
            gpu.assert_exclusive_gpu(
                2048, compute_result="", free_mb=2200, own_pid=1000,
            )

    def test_handles_empty_process_list(self):
        self.assertEqual(gpu.parse_compute_pids(""), set())
        self.assertEqual(gpu.parse_compute_pids("No running processes found"), set())

    def test_unparseable_pid_fails_closed(self):
        with self.assertRaises(ValueError):
            gpu.parse_compute_pids("[Not Supported], process.exe")
        with self.assertRaises(ValueError):
            gpu.parse_compute_pids("abc, process.exe")

    def test_query_failure_does_not_open_gpu(self):
        fake = Mock(returncode=1, stdout="", stderr="restricted")
        with patch.object(gpu.subprocess, "run", return_value=fake):
            with self.assertRaisesRegex(RuntimeError, "enumeration unavailable"):
                gpu.assert_exclusive_gpu(2048)

    def test_missing_memory_query_fails_closed(self):
        first = Mock(returncode=0, stdout="", stderr="")
        second = Mock(returncode=1, stdout="", stderr="restricted")
        with patch.object(gpu.subprocess, "run", side_effect=[first, second]):
            with self.assertRaisesRegex(RuntimeError, "free-memory query unavailable"):
                gpu.assert_exclusive_gpu(2048)

    def test_invalid_request_does_not_invoke_external_process(self):
        with patch.object(gpu.subprocess, "run") as proc:
            with self.assertRaises(ValueError):
                gpu.assert_exclusive_gpu(-1)
            proc.assert_not_called()


if __name__ == "__main__":
    unittest.main()
