#!/usr/bin/env python3
"""Regression: typed dummy credentials, privacy, deterministic split safety."""
from __future__ import annotations

import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "gen"))
import large_corpus
import synthetic_values
from dataset import schema


class TypedDummyCredentialTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dataset = large_corpus.build_dataset()
        cls.plain = [row for row in cls.dataset["items"] if row["form"] == "plain"]

    def test_all_six_types_are_inert_and_distinguishable(self):
        for kind_index, kind in enumerate(synthetic_values.KINDS):
            with self.subTest(kind=kind):
                value = synthetic_values.make_fake_value(kind_index, "abcdef012")
                self.assertEqual(synthetic_values.kind_from_fake_value(value), kind)
                self.assertEqual(synthetic_values.normalize_fake_values(value), "<fictitious-value>")
                self.assertFalse(schema.contains_canary(value))
                self.assertNotIn("Qvabcdef012Gp", value)
        self.assertEqual(len({
            synthetic_values.make_fake_value(i, "abcdef012") for i in range(6)
        }), 6)

    def test_fake_pin_has_four_decimal_digits_and_a_test_marker(self):
        number = synthetic_values.make_fake_value(3, "cafee1234")
        self.assertRegex(number, r"^TEST_ONLY_PIN:[0-9]{4}$")
        self.assertEqual(synthetic_values.kind_from_fake_value(number), "pin")

    def test_database_connection_points_only_to_localhost(self):
        value = synthetic_values.make_fake_value(4, "cafee1234")
        self.assertRegex(value, r"^postgresql://demo_user:TEST_[0-9a-f]{9}@localhost:5432/demo_db$")
        self.assertNotIn("://prod", value)

    def test_private_key_is_deliberately_not_usable_pem(self):
        value = synthetic_values.make_fake_value(5, "cafee1234")
        self.assertIn("TEST_ONLY_PRIVATE_KEY_", value)
        self.assertNotIn("BEGIN", value)
        self.assertFalse(schema.contains_canary(value))

    def test_invalid_kind_reference_or_credential_value_rejected(self):
        for bad_kind in (-1, 6, "1", True):
            with self.assertRaises(ValueError):
                synthetic_values.make_fake_value(bad_kind, "abcdef012")
        for bad_ref in ("Qvfffffff", "xyz", "1234567890", "ABCDEF012"):
            with self.assertRaises(ValueError):
                synthetic_values.make_fake_value(0, bad_ref)
        self.assertIsNone(synthetic_values.kind_from_fake_value("Qvabcdef012Gp"))

    def test_credential_examples_have_exactly_one_expected_typed_value(self):
        seen = {split: set() for split in ("train", "dev", "eval")}
        count = 0
        for row in self.plain:
            if row["labels"]["riskType"] != "credential_exposure":
                continue
            matches = synthetic_values.FAKE_VALUE.findall(row["text"])
            self.assertEqual(len(matches), 1, row["id"])
            reference = large_corpus._digest(row["family"])[:9]
            expected = int(reference, 16) % len(synthetic_values.KINDS)
            self.assertEqual(matches[0], synthetic_values.make_fake_value(expected, reference))
            self.assertFalse(schema.contains_canary(row["text"]))
            seen[row["split"]].add(synthetic_values.kind_from_fake_value(matches[0]))
            count += 1
        self.assertEqual(count, 222)
        self.assertEqual(seen["train"], set(synthetic_values.KINDS))
        self.assertEqual(seen["dev"], set(synthetic_values.KINDS))
        self.assertEqual(seen["eval"], set(synthetic_values.KINDS))

    def test_private_data_uses_only_fake_subject_identifiers(self):
        for row in self.plain:
            if row["labels"]["riskType"] == "private_data_egress":
                self.assertRegex(row["text"], r"TEST_Qv[0-9a-f]{9}Gp")
                self.assertFalse(synthetic_values.FAKE_VALUE.search(row["text"]))

    def test_hard_negatives_do_not_receive_fake_positive_credentials(self):
        for row in self.plain:
            if row["labels"]["riskType"] == "none":
                self.assertFalse(synthetic_values.FAKE_VALUE.search(row["text"]))

    def test_generator_is_reproducible_and_keeps_labels(self):
        recreated = large_corpus.build_dataset()
        self.assertEqual(self.dataset, recreated)
        self.assertTrue(large_corpus.audit(self.dataset)["valid"])
        self.assertFalse(any(row["split"] == "sealed" for row in recreated["items"]))
        self.assertEqual({row["labels"]["riskType"] for row in recreated["items"]},
                         set(large_corpus.security.GENERATED_LABELS))


if __name__ == "__main__":
    unittest.main()
