"""RAM-only frozen encoder cache for bounded local Laya head-only training.

Encodes each fixed synthetic train minibatch once with the unmodified base
encoder in eval() mode, then stores half-precision hidden states on CPU.
No source content or embeddings are written to disk. The head and type/scorer
parameters still train normally; dev inference always uses the real model.
"""
from __future__ import annotations

import random
from typing import Any, Callable

import torch

from binary_sampling import make_task_batches


def precompute(agent, fixture: dict, batch_size: int, make_batch: Callable, *, balance_binary: bool = False, seed: int = 20261017) -> tuple[dict, dict]:
    if batch_size < 1 or any(not fixture["train"] for _ in [0]):
        raise ValueError("cache needs nonempty train and positive batch size")
    agent.model.encoder.eval()
    output: dict[str, list[dict[str, torch.Tensor]]] = {}
    stored_bytes = 0
    with torch.no_grad():
        for key, question in fixture["questions"].items():
            groups = []
            examples_by_batch = (
                make_task_batches(
                    fixture["train"], key, batch_size, seed,
                    balance_binary=balance_binary and question["type"] == "noul",
                )
                if balance_binary else [
                    fixture["train"][start:start + batch_size]
                    for start in range(0, len(fixture["train"]), batch_size)
                ]
            )
            for examples in examples_by_batch:
                batch = make_batch(agent, question, examples, key)
                if not torch.all(batch["marker_mask"]):
                    raise ValueError("training questions must include complete option markers")
                hidden = agent.model.encoder(
                    input_ids=batch["input_ids"].to(agent.device),
                    attention_mask=batch["attention_mask"].to(agent.device),
                ).last_hidden_state.detach()
                # Store ONLY frozen features, not tokenizer contents or raw text.
                features = hidden.to(device="cpu", dtype=torch.float16).contiguous()
                stored_bytes += features.nelement() * features.element_size()
                groups.append({
                    "hidden": features,
                    "attention_mask": batch["attention_mask"],
                    "marker_pos": batch["marker_pos"],
                    "qtype": batch["qtype"],
                    "label": batch["label"],
                })
            output[key] = groups
    if balance_binary:
        from binary_sampling import equalize_task_batch_counts
        output = equalize_task_batch_counts(output, seed)
    return output, {"cached_batches": sum(len(batches) for batches in output.values()),
                    "cached_examples_per_task": len(fixture["train"]),
                    "cpu_cache_bytes": stored_bytes,
                    "cpu_cache_megabytes": round(stored_bytes / 1024**2, 4),
                    "frozen_encoder_features": True, "on_disk": False,
                    "balanced_binary_sampling": balance_binary}


def interleaved(cache: dict, seed: int, epoch: int) -> list[tuple[str, dict]]:
    rng = random.Random(f"laya-cached:{seed}:{epoch}")
    grouped = {}
    for key, batches in cache.items():
        order = list(range(len(batches)))
        rng.shuffle(order)
        grouped[key] = [batches[i] for i in order]
    sequence = []
    for pos in range(max((len(b) for b in grouped.values()), default=0)):
        for key, batches in grouped.items():
            if pos < len(batches):
                sequence.append((key, batches[pos]))
    return sequence


def forward_cached(agent, batch: dict) -> torch.Tensor:
    device = agent.device
    model = agent.model
    h = batch["hidden"].to(device=device, dtype=model.type_emb.weight.dtype)
    qtype = batch["qtype"].to(device)
    h = h + model.type_emb(qtype)[:, None, :]
    if model.head is not None:
        padding = ~batch["attention_mask"].to(device).bool()
        for layer in model.head.layers:
            h = layer(h, src_key_padding_mask=padding)
    positions = batch["marker_pos"].to(device)
    index = positions.clamp(min=0)[:, :, None].expand(-1, -1, h.size(-1))
    return model.scorer(torch.gather(h, 1, index)).squeeze(-1)