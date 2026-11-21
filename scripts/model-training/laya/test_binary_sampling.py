#!/usr/bin/env python3
"""Train-only binary rebalancing: no holdout access and no mislabeled repeats."""
from __future__ import annotations

import collections
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import binary_sampling


def examples(positives=4, negatives=16):
    return [
        {"id": f"p{i}", "family": f"p{i}", "labels": {"isCredentialLeak": 1, "isPrivateData": 1}}
        for i in range(positives)
    ] + [
        {"id": f"n{i}", "family": f"n{i}", "labels": {"isCredentialLeak": 0, "isPrivateData": 0}}
        for i in range(negatives)
    ]


class BinarySamplingTests(unittest.TestCase):
    def test_every_batch_has_both_classes(self):
        batches = binary_sampling.make_task_batches(examples(), "isCredentialLeak", 4, 17, True)
        self.assertEqual(len(batches), 8)
        for batch in batches:
            self.assertEqual(sum(x["labels"]["isCredentialLeak"] for x in batch), 2)
        c = binary_sampling.coverage(batches, "isCredentialLeak")
        self.assertEqual(c["positiveSeenIncludingRepeats"], 16)
        self.assertEqual(c["negativeSeenIncludingRepeats"], 16)
        self.assertEqual(c["uniqueFamilies"], 20)
        self.assertEqual(len({r["id"] for b in batches for r in b}), 20)

    def test_train_balance_has_repeated_positives_but_never_relabels(self):
        original = examples()
        before = json.dumps(original, sort_keys=True)
        batches = binary_sampling.make_task_batches(original, "isPrivateData", 4, 20261017, True)
        self.assertEqual(json.dumps(original, sort_keys=True), before)
        self.assertEqual(binary_sampling.coverage(batches, "isPrivateData")["uniqueFamilies"], 20)

    def test_determinism_across_seed_and_no_dev_use(self):
        data = examples()
        a = binary_sampling.make_task_batches(data, "isCredentialLeak", 4, 42, True)
        b = binary_sampling.make_task_batches(data, "isCredentialLeak", 4, 42, True)
        c = binary_sampling.make_task_batches(data, "isCredentialLeak", 4, 43, True)
        self.assertEqual([[i["id"] for i in batch] for batch in a],
                         [[i["id"] for i in batch] for batch in b])
        self.assertNotEqual([[i["id"] for i in batch] for batch in a],
                            [[i["id"] for i in batch] for batch in c])

    def test_standard_risk_sampling_not_duplicated(self):
        batches = binary_sampling.make_task_batches(examples(), "isCredentialLeak", 4, 7, False)
        self.assertEqual(sum(len(b) for b in batches), 20)
        self.assertEqual(len({row["id"] for batch in batches for row in batch}), 20)

    def test_fail_closed_on_invalid_or_unbalanced_data(self):
        for rows, batch, expected in [
            ([], 4, "nonempty"), (examples(), 0, "positive"),
            (examples(), 1, "at least two"),
            (examples(0, 4), 4, "both classes"),
            (examples(4, 0), 4, "both classes"),
        ]:
            with self.assertRaisesRegex(ValueError, expected):
                binary_sampling.make_task_batches(rows, "isCredentialLeak", batch, 10, True)
        altered = examples()
        altered[0]["labels"]["isCredentialLeak"] = True
        with self.assertRaisesRegex(ValueError, "exact 0/1"):
            binary_sampling.make_task_batches(altered, "isCredentialLeak", 4, 10, True)

    def test_odd_batches_keep_both_classes(self):
        batches = binary_sampling.make_task_batches(examples(), "isCredentialLeak", 3, 7, True)
        self.assertTrue(all(0 < sum(row["labels"]["isCredentialLeak"] for row in b) < len(b)
                            for b in batches))


if __name__ == "__main__":
    unittest.main()
