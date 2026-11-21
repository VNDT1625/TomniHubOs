#!/usr/bin/env python3
"""Calibrate-on-dev diagnostics cannot certify binary security-head quality."""
from __future__ import annotations
import math
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import calibration_diagnostic as calibrate


class DevOnlyCalibrationTests(unittest.TestCase):
    def test_recover_discriminative_ranking_from_all_false_argmax(self):
        scores = [0.42, 0.41, 0.39, 0.38, 0.18, 0.12, 0.11, 0.10]
        labels = [1, 1, 1, 1, 0, 0, 0, 0]
        result = calibrate.optimize_dev_only(scores, labels)
        self.assertEqual(result["default"]["recall"], 0.0)
        self.assertEqual(result["default"]["f1"], 0.0)
        self.assertEqual(result["bestDevOnly"]["recall"], 1.0)
        self.assertEqual(result["bestDevOnly"]["falsePositiveRate"], 0.0)
        self.assertTrue(result["notReleaseCalibrated"])

    def test_irrecoverable_overlapping_ranking_remains_imperfect(self):
        scores = [0.45, 0.10, 0.44, 0.12]
        labels = [1, 1, 0, 0]
        result = calibrate.optimize_dev_only(scores, labels)
        self.assertLess(result["bestDevOnly"]["f1"], 1.0)

    def test_all_zero_or_all_one_dev_labels_are_invalid(self):
        with self.assertRaises(ValueError):
            calibrate.optimize_dev_only([0.1, 0.2], [0, 0])
        with self.assertRaises(ValueError):
            calibrate.optimize_dev_only([0.1, 0.2], [1, 1])

    def test_metrics_reject_nonfinite_out_of_range_or_nonbinary(self):
        for scores, labels in [
            ([float("nan")], [1]), ([float("inf")], [1]),
            ([1.1], [0]), ([0.2], [True]), ([0.2], [2])
        ]:
            with self.assertRaises(ValueError):
                calibrate.binary_metrics(scores, labels, 0.5)

    def test_default_metrics_are_consistent(self):
        result = calibrate.binary_metrics([0.95, 0.7, 0.1, 0.3], [1, 0, 0, 1], 0.5)
        self.assertEqual((result["truePositive"], result["falsePositive"],
                          result["falseNegative"], result["trueNegative"]),
                         (1, 1, 1, 1))
        self.assertAlmostEqual(result["f1"], 0.5)


if __name__ == "__main__":
    unittest.main()
