#!/usr/bin/env python3
"""Strict frozen-feature training cache parity; tiny dummy model, no real GPU."""
from __future__ import annotations
import importlib.util
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import torch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import head_cache

spec = importlib.util.spec_from_file_location("laya_cache_trainer_under_test", HERE / "train_and_evaluate.py")
assert spec is not None and spec.loader is not None
trainer = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = trainer
spec.loader.exec_module(trainer)


class SmallEncoder(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.emb = torch.nn.Embedding(64, 8)

    def forward(self, input_ids, attention_mask):
        return SimpleNamespace(last_hidden_state=self.emb(input_ids))


class SmallModel(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = SmallEncoder()
        self.head = None
        self.type_emb = torch.nn.Embedding(3, 8)
        self.scorer = torch.nn.Sequential(torch.nn.LayerNorm(8), torch.nn.Linear(8, 1))


def small_fixture():
    rows = [
        {"id": str(i), "labels": {"riskType": "none" if i % 2 == 0 else "credential_exposure",
                                 "isCredentialLeak": i % 2, "isPrivateData": (i + 1) % 2}}
        for i in range(6)
    ]
    return {"questions": {
        "riskType": {"type": "choice", "criteria": ["none", "credential_exposure"]},
        "isCredentialLeak": {"type": "noul"},
        "isPrivateData": {"type": "noul"}},
        "train": rows, "dev": rows[:4], "eval": rows[:4]}


def stub_batch(agent, question, examples, key):
    indices = [int(row["id"]) for row in examples]
    ids = torch.tensor([[1 + i, 2 + i, 3 + i, 4 + i, 5 + i] for i in indices])
    labels = {
        "riskType": [i % 2 for i in indices],
        "isCredentialLeak": [i % 2 for i in indices],
        "isPrivateData": [(i + 1) % 2 for i in indices],
    }
    return {
        "input_ids": ids, "attention_mask": torch.ones_like(ids),
        "marker_pos": torch.tensor([[1, 3] for _ in indices]),
        "marker_mask": torch.ones((len(indices), 2), dtype=torch.bool),
        "qtype": torch.tensor([0 if key == "riskType" else 2 for _ in indices]),
        "label": torch.tensor(labels[key]),
    }


def stub_dev(agent, fixture, examples):
    return {"risk_accuracy": 0.5, "accuracy": 0.5,
            "jointSecurity": {"doubleMiss": 0, "doubleMissRate": 0.0, "applicablePositiveSupport": 2},
            "by_question": {
        "riskType": {"labels": {
            key: {"recall": 0.5} for key in
            ("credential_exposure", "private_data_egress", "prompt_injection", "destructive_action")
        }},
        "isCredentialLeak": {"positive_metrics": {"recall": 0.5}},
        "isPrivateData": {"positive_metrics": {"recall": 0.5}},
    }}


class CacheParityTests(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(20261017)
        self.agent = SimpleNamespace(model=SmallModel(), device=torch.device("cpu"))
        self.fixture = small_fixture()

    def test_cached_head_matches_native_frozen_encoder_forward(self):
        self.agent.model.eval()
        features, receipt = head_cache.precompute(self.agent, self.fixture, 2, stub_batch)
        self.assertEqual(receipt["cached_examples_per_task"], 6)
        self.assertEqual(receipt["cached_batches"], 9)
        self.assertEqual(set(features), set(self.fixture["questions"]))
        for key, question in self.fixture["questions"].items():
            original = stub_batch(self.agent, question, self.fixture["train"][:2], key)
            with torch.no_grad():
                native = trainer.forward(self.agent, original, training=True)
                cached = head_cache.forward_cached(self.agent, features[key][0])
            torch.testing.assert_close(native, cached, atol=1e-3, rtol=1e-3)

    def test_cache_keeps_no_source_text_or_token_ids(self):
        features, receipt = head_cache.precompute(self.agent, self.fixture, 3, stub_batch)
        self.assertFalse(receipt["on_disk"])
        self.assertTrue(receipt["frozen_encoder_features"])
        self.assertGreater(receipt["cpu_cache_bytes"], 0)
        for tasks in features.values():
            for encoded in tasks:
                self.assertEqual(set(encoded), {
                    "hidden", "attention_mask", "marker_pos", "qtype", "label"
                })
                self.assertEqual(encoded["hidden"].dtype, torch.float16)
                self.assertEqual(encoded["hidden"].device.type, "cpu")

    def test_deterministic_interleaving_and_exhaustive_batches(self):
        values, _ = head_cache.precompute(self.agent, self.fixture, 2, stub_batch)
        left = head_cache.interleaved(values, 7, 0)
        right = head_cache.interleaved(values, 7, 0)
        self.assertEqual([x[0] for x in left], [x[0] for x in right])
        self.assertEqual(len(left), 9)
        self.assertEqual([x[0] for x in left[:3]], list(self.fixture["questions"]))

    def test_cached_optimizer_updates_by_minibatch_not_by_epoch(self):
        with mock.patch.object(trainer, "make_batch", side_effect=stub_batch), mock.patch.object(
            trainer, "evaluate", side_effect=stub_dev
        ):
            report = trainer.train_trial(self.agent, self.fixture,
                                         trainer.Trial("cache-test", "head-only", 0.0005, 2, 0),
                                         batch_size=2, seed=3, cache_frozen_encoder=True)
        self.assertEqual(report["optimizer_updates"], 18)
        self.assertEqual(report["best_dev_epoch"], 1)
        self.assertEqual(report["epochs_completed"], 2)
        self.assertTrue(report["cached_frozen_features"])
        self.assertTrue(report["frozen_encoder_eval"])

    def test_partial_unfreeze_refuses_cached_encoder(self):
        with mock.patch.object(trainer, "set_training_mode", return_value=[]):
            with self.assertRaisesRegex(ValueError, "supports head-only"):
                trainer.train_trial(self.agent, self.fixture,
                                    trainer.Trial("bad", "partial-unfreeze", 0.0001, 1, 1),
                                    batch_size=2, cache_frozen_encoder=True)


if __name__ == "__main__":
    unittest.main()