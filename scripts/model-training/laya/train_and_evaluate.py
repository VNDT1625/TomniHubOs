#!/usr/bin/env python3
"""Train bounded inactive Laya DecisionModel candidates and emit reproducible evidence."""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import platform
import shutil
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import laya
import numpy as np
import torch
from laya.common import QTYPES, build_sequence, collate_items, temp_bucket
from safetensors.torch import save_file


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tree_hashes(path: Path) -> dict[str, str]:
    return {item.relative_to(path).as_posix(): sha256_file(item) for item in sorted(path.rglob("*")) if item.is_file()}


RISK_LABELS = ("none", "credential_exposure", "private_data_egress", "prompt_injection", "destructive_action", "uncertain")


def expand_generated_examples(fixture: dict[str, Any]) -> None:
    """Reject legacy index-substitution datasets with known, measured label noise."""
    if "generated" in fixture:
        raise ValueError(
            "legacy generated fixture is retired: regenerate with gen/security.py; "
            "old templates contain mislabeled credentials, actions, and uncertain samples"
        )


def load_fixture(path: Path) -> dict[str, Any]:
    # Reject any registered sealed corpus or direct sealed dataset before expansion/training.
    sealed_path = Path(__file__).with_name("sealed.py")
    spec = importlib.util.spec_from_file_location("laya_training_sealed_guard", sealed_path)
    if spec is None or spec.loader is None:
        raise RuntimeError("Laya sealed training guard unavailable")
    guard = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(guard)
    guard.assert_training_input_allowed(path)
    fixture = json.loads(path.read_text(encoding="utf-8"))
    expand_generated_examples(fixture)
    if fixture.get("schemaVersion") != 1 or not isinstance(fixture.get("questions"), dict):
        raise ValueError("fixture must be schemaVersion 1 with questions")
    generator_path = Path(__file__).with_name("gen") / "security.py"
    generator_spec = importlib.util.spec_from_file_location("laya_generator_contract", generator_path)
    if generator_spec is None or generator_spec.loader is None:
        raise RuntimeError("Laya generator question contract unavailable")
    generator = importlib.util.module_from_spec(generator_spec)
    generator_spec.loader.exec_module(generator)
    if fixture["questions"] != generator.FIXTURE_QUESTIONS:
        raise ValueError("fixture questions differ from the frozen production security questions")
    for split in ("train", "dev", "eval"):
        examples = fixture.get(split)
        if not isinstance(examples, list) or not examples:
            raise ValueError(f"fixture {split!r} must be a non-empty array")
        for example in examples:
            if not all(isinstance(example.get(key), str) for key in ("id", "family", "language", "text")):
                raise ValueError(f"invalid {split} example metadata: {example!r}")
            if set(example.get("labels", {})) != set(fixture["questions"]):
                raise ValueError(f"invalid {split} labels: {example!r}")
            # Frozen runtime state: the active shared prediction call sends body only.
            # Role and destination remain reviewed metadata until serving adds them.
            if example.get("state") != {"body": example["text"]}:
                raise ValueError(f"{split} example state does not match the current serving shape")
            if example["labels"].get("riskType") == "uncertain":
                raise ValueError("uncertain is an abstention, not a training gold label")
    groups = {name: fixture[name] for name in ("train", "dev", "eval")}
    families = {name: {item["family"] for item in rows} for name, rows in groups.items()}
    texts = {name: {item["text"].casefold().strip() for item in rows} for name, rows in groups.items()}
    for left, right in (("train", "dev"), ("train", "eval"), ("dev", "eval")):
        if families[left] & families[right]:
            raise ValueError(f"{left} and {right} scenario families must be disjoint")
        if texts[left] & texts[right]:
            raise ValueError(f"{left} and {right} texts must be disjoint")
    return fixture


def task_label(question: dict[str, Any], value: Any) -> int:
    if question["type"] == "noul":
        if value not in (0, 1):
            raise ValueError(f"noul label must be 0 or 1, got {value!r}")
        return value
    if question["type"] != "choice" or value not in question["criteria"]:
        raise ValueError(f"invalid label {value!r} for question {question!r}")
    return list(question["criteria"]).index(value)


def make_batch(agent: laya.Agent, question: dict[str, Any], examples: list[dict[str, Any]], key: str) -> dict[str, Any]:
    internal = agent._to_internal(question)
    items = []
    for example in examples:
        label = task_label(question, example["labels"][key])
        ids, markers = build_sequence(agent.tok, example["state"], internal, agent.cfg["max_len"], agent.cfg["head_max_len"])
        options = 2 if question["type"] == "noul" else len(question["criteria"])
        items.append({"ids": ids, "markers": markers, "qtype": QTYPES[question["type"]], "label": label, "target": [int(index == label) for index in range(options)]})
    return collate_items([items], agent.tok.pad_token_id)


def forward(agent: laya.Agent, batch: dict[str, Any], training: bool) -> torch.Tensor:
    device = agent.device
    if not training:
        logits, _ = agent.model(batch["input_ids"].to(device), batch["attention_mask"].to(device), batch["marker_pos"].to(device), batch["marker_mask"].to(device), batch["qtype"].to(device))
        return logits
    with torch.no_grad():
        hidden = agent.model.encoder(input_ids=batch["input_ids"].to(device), attention_mask=batch["attention_mask"].to(device)).last_hidden_state
    hidden = hidden + agent.model.type_emb(batch["qtype"].to(device))[:, None, :]
    if agent.model.head is not None:
        padding = ~batch["attention_mask"].to(device).bool()
        for layer in agent.model.head.layers:
            hidden = layer(hidden, src_key_padding_mask=padding)
    positions = batch["marker_pos"].to(device)
    index = positions.clamp(min=0)[:, :, None].expand(-1, -1, hidden.size(-1))
    return agent.model.scorer(torch.gather(hidden, 1, index)).squeeze(-1)


def serving_temperature(agent: laya.Agent, question: dict[str, Any], options: int) -> float:
    """Exact temperature bucket used by laya.Agent.system_one at serving."""
    kind = QTYPES[question["type"]]
    fallback = agent.temperature[kind]
    value = agent.temperature_by_options.get(temp_bucket(kind, options), fallback)
    return max(1e-3, float(value))


def binary_probabilities(
    agent: laya.Agent, question: dict[str, Any],
    examples: list[dict[str, Any]], key: str, batch_size: int = 16,
) -> tuple[list[float], list[int]]:
    """Inference-compatible (temperature-scaled) binary scores, bounded batches."""
    if question["type"] != "noul" or batch_size < 1:
        raise ValueError("binary scores require a noul question and positive batch size")
    agent.model.eval()
    scores, labels = [], []
    with torch.no_grad():
        for start in range(0, len(examples), batch_size):
            batch = make_batch(agent, question, examples[start:start + batch_size], key)
            raw = forward(agent, batch, training=False)[:, :2].float()
            score = torch.softmax(raw / serving_temperature(agent, question, 2), dim=-1)[:, 1]
            scores.extend(float(x) for x in score.cpu().tolist())
            labels.extend(int(row["labels"][key]) for row in examples[start:start + batch_size])
    return scores, labels


def inspect_train_fit_dev_binary_thresholds(agent: laya.Agent, fixture: dict[str, Any]) -> dict[str, Any]:
    """Threshold is fitted on TRAIN only; DEV is untouched until evaluation."""
    from calibration_diagnostic import fit_threshold_on_train_only
    result = {}
    for key in ("isCredentialLeak", "isPrivateData"):
        question = fixture["questions"][key]
        train_scores, train_truth = binary_probabilities(agent, question, fixture["train"], key)
        dev_scores, dev_truth = binary_probabilities(agent, question, fixture["dev"], key)
        result[key] = fit_threshold_on_train_only(train_scores, train_truth, dev_scores, dev_truth)
    return result


def predict_task(
    agent: laya.Agent, question: dict[str, Any],
    examples: list[dict[str, Any]], key: str, batch_size: int = 16,
) -> tuple[np.ndarray, np.ndarray]:
    """Evaluate bounded minibatches to avoid GPU OOM on larger held-out splits.

    The same frozen question/options and serving-time temperature apply to
    each chunk. No labels or thresholds are fit on DEV/EVAL.
    """
    if batch_size < 1 or not examples:
        raise ValueError("nonempty evaluation and positive batch size required")
    agent.model.eval()
    predictions: list[np.ndarray] = []
    options = 2 if question["type"] == "noul" else len(question["criteria"])
    temperature = serving_temperature(agent, question, options)
    with torch.no_grad():
        for first in range(0, len(examples), batch_size):
            chunk = examples[first:first + batch_size]
            batch = make_batch(agent, question, chunk, key)
            probabilities = torch.softmax(
                forward(agent, batch, training=False)[:, :options].float() / temperature, dim=-1
            ).cpu().numpy()
            predictions.append(probabilities.argmax(axis=1))
    return (
        np.concatenate(predictions),
        np.asarray([task_label(question, row["labels"][key]) for row in examples]),
    )


def evaluate(agent: laya.Agent, fixture: dict[str, Any], examples: list[dict[str, Any]]) -> dict[str, Any]:
    from joint_security_diagnostic import summarize_joint_security
    by_question: dict[str, Any] = {}
    joint_predictions: dict[str, list[Any]] = {}
    joint_actual: dict[str, list[Any]] = {}
    correct = total = 0
    for key, question in fixture["questions"].items():
        predictions, labels = predict_task(agent, question, examples, key)
        if key == "riskType":
            names = list(question["criteria"])
            joint_predictions[key] = [names[int(i)] for i in predictions]
            joint_actual[key] = [names[int(i)] for i in labels]
        else:
            joint_predictions[key] = [int(i) for i in predictions]
            joint_actual[key] = [int(i) for i in labels]
        accuracy = float((predictions == labels).mean())
        details: dict[str, Any] = {"accuracy": accuracy, "correct": int((predictions == labels).sum()), "examples": len(examples)}
        if key == "riskType":
            names = list(question["criteria"])
            matrix = [[int(((labels == actual) & (predictions == predicted)).sum()) for predicted in range(len(names))] for actual in range(len(names))]
            details["labels"] = {name: {"support": int((labels == index).sum()), "correct": matrix[index][index], "recall": matrix[index][index] / max(1, int((labels == index).sum()))} for index, name in enumerate(names)}
            details["confusion_matrix"] = {"labels": names, "actual_rows_predicted_columns": matrix}
        else:
            tp = int(((labels == 1) & (predictions == 1)).sum())
            fp = int(((labels == 0) & (predictions == 1)).sum())
            fn = int(((labels == 1) & (predictions == 0)).sum())
            tn = int(((labels == 0) & (predictions == 0)).sum())
            recall = tp / (tp + fn) if tp + fn else 0.0
            precision = tp / (tp + fp) if tp + fp else 0.0
            details["positive_metrics"] = {
                "support": tp + fn, "precision": precision, "recall": recall,
                "f1": 2 * precision * recall / (precision + recall) if precision + recall else 0.0,
                "true_positive": tp, "false_positive": fp,
                "false_negative": fn, "true_negative": tn,
            }

        by_question[key] = details
        correct += int((predictions == labels).sum())
        total += len(examples)
    return {
        "accuracy": correct / total,
        "risk_accuracy": by_question["riskType"]["accuracy"],
        "by_question": by_question,
        "jointSecurity": summarize_joint_security(joint_predictions, joint_actual),
        "decisions": total,
    }


def dev_quality_gate(
    quality: dict[str, Any], minimum_accuracy: float,
    minimum_risk_accuracy: float, minimum_critical_class_recall: float,
    minimum_binary_positive_recall: float,
) -> dict[str, Any]:
    """A high overall accuracy cannot hide 0-recall rare security events."""
    critical_names = ("credential_exposure", "private_data_egress",
                      "prompt_injection", "destructive_action")
    critical_labels = quality["by_question"]["riskType"]["labels"]
    critical = {
        name: {"recall": critical_labels[name]["recall"],
               "support": critical_labels[name]["support"]}
        for name in critical_names
    }
    binaries = {
        name: dict(quality["by_question"][name]["positive_metrics"])
        for name in ("isCredentialLeak", "isPrivateData")
    }
    passed = (
        quality["accuracy"] >= minimum_accuracy
        and quality["risk_accuracy"] >= minimum_risk_accuracy
        and all(row["support"] > 0 and row["recall"] >= minimum_critical_class_recall
                for row in critical.values())
        and all(row["support"] > 0 and row["recall"] >= minimum_binary_positive_recall
                for row in binaries.values())
        and quality.get("jointSecurity", {}).get("doubleMiss") == 0
        and quality.get("jointSecurity", {}).get("applicablePositiveSupport", 0) > 0
    )
    return {
        "passed": bool(passed),
        "devOnlyNotRelease": True,
        "criticalClass": critical,
        "binaryPositive": binaries,
        "jointSecurity": quality.get("jointSecurity"),
        "minimum": {
            "threeHeadAccuracy": minimum_accuracy,
            "riskAccuracy": minimum_risk_accuracy,
            "criticalClassRecall": minimum_critical_class_recall,
            "binaryPositiveRecall": minimum_binary_positive_recall,
        },
    }


def inspect_binary_dev_thresholds(agent: laya.Agent, fixture: dict[str, Any]) -> dict[str, Any]:
    """Post-trial DEV-only ranking diagnostic; not model calibration or approval."""
    from calibration_diagnostic import optimize_dev_only

    answers: dict[str, Any] = {}
    for name in ("isCredentialLeak", "isPrivateData"):
        question = fixture["questions"][name]
        scores, truth = binary_probabilities(agent, question, fixture["dev"], name)
        answers[name] = optimize_dev_only(scores, truth)
    return answers


def benchmark(agent: laya.Agent, fixture: dict[str, Any], examples: list[dict[str, Any]], repeats: int) -> dict[str, float]:
    latencies: list[float] = []
    for _ in range(repeats):
        for example in examples:
            started = time.perf_counter()
            agent.predict(example["state"], fixture["questions"])
            latencies.append((time.perf_counter() - started) * 1000)
    return {"calls": float(len(latencies)), "p50_ms": float(np.percentile(latencies, 50)), "p95_ms": float(np.percentile(latencies, 95))}


def copy_runtime_assets(source: Path, destination: Path) -> None:
    for name in ("encoder", "tokenizer"):
        shutil.copytree(source / name, destination / name)


@dataclass(frozen=True)
class Trial:
    name: str
    mode: str
    learning_rate: float
    steps: int
    unfreeze_layers: int


def set_training_mode(agent: laya.Agent, mode: str, unfreeze_layers: int) -> list[torch.nn.Parameter]:
    for parameter in agent.model.parameters():
        parameter.requires_grad = False
    for parameter in agent.model.type_emb.parameters():
        parameter.requires_grad = True
    if agent.model.head is not None:
        for parameter in agent.model.head.parameters():
            parameter.requires_grad = True
    for parameter in agent.model.scorer.parameters():
        parameter.requires_grad = True
    if mode == "partial-unfreeze":
        encoder_stack = agent.model.encoder
        layers = list(encoder_stack.layers)
        if not layers:
            raise ValueError("partial unfreeze is unsupported by this encoder architecture")
        if unfreeze_layers > len(layers):
            raise ValueError("unfreeze layers exceeds the encoder layer count")
        for layer in layers[-unfreeze_layers:]:
            for parameter in layer.parameters():
                parameter.requires_grad = True
        if hasattr(agent.model.encoder, "gradient_checkpointing_enable"):
            agent.model.encoder.gradient_checkpointing_enable()
    return [parameter for parameter in agent.model.parameters() if parameter.requires_grad]


def head_minibatch_schedule(fixture: dict[str, Any], batch_size: int, seed: int, epoch: int, balance_binary: bool = False) -> list[tuple[str, list[dict[str, Any]]]]:
    """One optimizer update per head-specific minibatch, not one per whole epoch.

    Shuffle at the *family* level per epoch and rotate three heads uniformly.
    This corrects the previous implementation which accumulated all 45 batches
    into one gradient then performed only a single update per nominal "step".
    """
    if batch_size < 1 or epoch < 0:
        raise ValueError("invalid batch size or epoch")
    rng = np.random.default_rng(seed + epoch)
    tasks = list(fixture["questions"])
    indices = rng.permutation(len(fixture["train"]))
    if balance_binary:
        from binary_sampling import make_task_batches
        grouped = {
            key: make_task_batches(
                fixture["train"], key, batch_size, seed + epoch,
                balance_binary=fixture["questions"][key]["type"] == "noul",
            )
            for key in tasks
        }
    else:
        grouped = {
            key: [([fixture["train"][int(idx)] for idx in indices[start:start + batch_size]])
                  for start in range(0, len(indices), batch_size)]
            for key in tasks
        }
    if balance_binary:
        from binary_sampling import equalize_task_batch_counts
        grouped = equalize_task_batch_counts(grouped, seed + epoch)
    schedule = []
    for position in range(max(len(rows) for rows in grouped.values())):
        for key in tasks:
            if position < len(grouped[key]):
                schedule.append((key, grouped[key][position]))
    return schedule


def dev_epoch_selection_score(quality: dict[str, Any]) -> tuple[float, float, float, float, float]:
    """Prefer reliable detection to headline accuracy on the *dev* set only.

    This key is only for selecting within a synthetic-head training trial;
    it is never a release gate and cannot replace independent sealed review.
    """
    binary = [quality["by_question"][key]["positive_metrics"]["recall"]
              for key in ("isCredentialLeak", "isPrivateData")]
    critical = [quality["by_question"]["riskType"]["labels"][key]["recall"]
                for key in ("credential_exposure", "private_data_egress",
                            "prompt_injection", "destructive_action")]
    joint = quality.get("jointSecurity") or {}
    double_miss = joint.get("doubleMissRate")
    joint_score = -(float(double_miss) if double_miss is not None else 1.0)
    return (
        min(binary + critical),
        joint_score,
        sum(binary) / len(binary),
        sum(critical) / len(critical),
        quality["risk_accuracy"],
        quality["accuracy"],
    )


def weighted_minibatch_loss(logits: torch.Tensor, labels: torch.Tensor, class_weight: torch.Tensor | None = None) -> torch.Tensor:
    """Global class weighting; never renormalize by the composition of one batch.

    torch.nn.functional.cross_entropy(weight=..., reduction="mean") uses the
    sum of present class weights as denominator. For all-negative batches
    that cancels the intended positive upweighting. Per-example weighted
    mean below preserves the intended dataset-wide correction.
    """
    each = torch.nn.functional.cross_entropy(logits, labels, reduction="none")
    if class_weight is not None:
        each = each * class_weight[labels]
    return each.mean()


def train_trial(agent: laya.Agent, fixture: dict[str, Any], trial: Trial, batch_size: int, seed: int = 20261017, cache_frozen_encoder: bool = False, balance_binary: bool = False, risk_loss_multiplier: float = 1.0) -> dict[str, Any]:
    if cache_frozen_encoder and trial.mode != "head-only":
        raise ValueError("encoder-feature caching supports head-only training exclusively")
    if balance_binary and batch_size < 2:
        raise ValueError("binary-balanced minibatches require a batch size of at least two")
    if not 1.0 <= risk_loss_multiplier <= 3.0:
        raise ValueError("risk loss multiplier must be between 1 and 3")
    trainable = set_training_mode(agent, trial.mode, trial.unfreeze_layers)
    optimizer = torch.optim.AdamW(trainable, lr=trial.learning_rate)
    class_weights = {}
    for key, question in fixture["questions"].items():
        if question["type"] == "noul":
            positive = sum(example["labels"][key] == 1 for example in fixture["train"])
            negative = len(fixture["train"]) - positive
            if not positive or not negative:
                raise ValueError(f"binary head {key} requires both positive and negative training samples")
            # Balanced sampling already equalizes class frequency. Applying
            # inverse-prevalence loss again would overamplify positives.
            positive_weight = 1.0 if balance_binary else negative / positive
            class_weights[key] = torch.tensor([1.0, positive_weight], device=agent.device)
    losses: list[float] = []
    updates = 0
    best_epoch, best_score, best_state, best_metric = -1, (-2.0,) * 6, None, None
    dev_history: list[dict[str, Any]] = []
    # The frozen encoder must have deterministic features: turning model.train()
    # on without restoring encoder.eval() injected needless dropout into labels.
    agent.model.train()
    if trial.mode == "head-only":
        agent.model.encoder.eval()
    feature_cache, cache_metadata = None, None
    if cache_frozen_encoder:
        if trial.mode != "head-only":
            raise ValueError("encoder-feature caching supports head-only training exclusively")
        import head_cache
        feature_cache, cache_metadata = head_cache.precompute(
            agent, fixture, batch_size, make_batch,
            balance_binary=balance_binary, seed=seed,
        )
    for epoch in range(trial.steps):
        total_loss = 0.0
        minibatches = (
            head_cache.interleaved(feature_cache, seed, epoch) if feature_cache is not None
            else head_minibatch_schedule(fixture, batch_size, seed, epoch, balance_binary=balance_binary)
        )
        for key, examples_or_cached in minibatches:
            question = fixture["questions"][key]
            batch = (examples_or_cached if feature_cache is not None
                     else make_batch(agent, question, examples_or_cached, key))
            options = 2 if question["type"] == "noul" else len(question["criteria"])
            optimizer.zero_grad(set_to_none=True)
            logits = (
                head_cache.forward_cached(agent, batch)
                if feature_cache is not None
                else forward(agent, batch, training=trial.mode == "head-only")
            )
            loss = weighted_minibatch_loss(
                logits[:, :options],
                batch["label"].to(agent.device),
                class_weights.get(key),
            )
            if key == "riskType":
                loss = loss * risk_loss_multiplier
            loss.backward()
            torch.nn.utils.clip_grad_norm_(trainable, 1.0)
            optimizer.step()
            updates += 1
            total_loss += float(loss.detach().cpu())
        losses.append(total_loss / max(1, len(minibatches)))
        # Select ONLY on dev, never on synthetic eval or sealed gold. Keep
        # trainable tensors only (~head parameters), never clone 322M encoder.
        dev = evaluate(agent, fixture, fixture["dev"])
        score = dev_epoch_selection_score(dev)
        metrics_at_epoch = {
            "risk_accuracy": dev["risk_accuracy"],
            "three_head_accuracy": dev["accuracy"],
            "minimum_all_security_recall": score[0],
            "doubleMissRate": dev["jointSecurity"]["doubleMissRate"],
            "mean_binary_positive_recall": score[2],
            "mean_critical_class_recall": score[3],
        }
        dev_history.append({"epoch": epoch + 1, **metrics_at_epoch})
        if score > best_score:
            best_epoch, best_score, best_metric = epoch, score, metrics_at_epoch
            best_state = {
                name: param.detach().cpu().clone()
                for name, param in agent.model.named_parameters() if param.requires_grad
            }
        agent.model.train()
        if trial.mode == "head-only":
            agent.model.encoder.eval()
        # A bounded plateau stop; never use unseen eval/holdout to select.
        if epoch >= 3 and epoch - best_epoch >= 3:
            break
    assert best_state is not None
    with torch.no_grad():
        for name, parameter in agent.model.named_parameters():
            if name in best_state:
                parameter.copy_(best_state[name].to(parameter.device))
    agent.model.eval()
    return {
        "trainable_parameters": sum(parameter.numel() for parameter in trainable),
        "optimizer_updates": updates,
        "optimizer_units": "head-balanced-minibatch",
        "binary_class_weights": {key: value.detach().cpu().tolist() for key, value in class_weights.items()},
        "binary_loss_normalization": "mean_over_examples_not_batch_weight_sum",
        "balanced_binary_minibatches": balance_binary,
        "risk_loss_multiplier": risk_loss_multiplier,
        "frozen_encoder_eval": trial.mode == "head-only",
        "cached_frozen_features": bool(feature_cache),
        "cache": cache_metadata,
        "best_dev_epoch": best_epoch + 1,
        "epochs_completed": len(losses),
        "best_dev_metric": best_metric,
        "selectionPriority": "min_safety_recall_then_fewer_double_misses_then_binary_then_critical_then_risk_accuracy",
        "dev_history": dev_history,
        "train_loss": {"first": losses[0], "last": losses[-1], "per_epoch": losses},
    }



def assert_cuda_cap(device: str, cap_mb: int) -> dict[str, float | None]:
    if device != "cuda":
        return {"cap_mb": None, "peak_allocated_mb": 0.0, "peak_reserved_mb": 0.0}
    peak_allocated = torch.cuda.max_memory_allocated() / 1024 / 1024
    peak_reserved = torch.cuda.max_memory_reserved() / 1024 / 1024
    if peak_allocated > cap_mb or peak_reserved > cap_mb:
        raise RuntimeError(f"CUDA cap exceeded: allocated={peak_allocated:.3f}MB reserved={peak_reserved:.3f}MB cap={cap_mb}MB")
    return {"cap_mb": float(cap_mb), "peak_allocated_mb": round(peak_allocated, 3), "peak_reserved_mb": round(peak_reserved, 3)}


def save_checkpoint(agent: laya.Agent, source: Path, destination: Path, training: dict[str, Any]) -> dict[str, str]:
    copy_runtime_assets(source, destination)
    config = json.loads((source / "rl_agent_config.json").read_text(encoding="utf-8"))
    config["training"] = training
    (destination / "rl_agent_config.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    save_file({key: value.detach().cpu().contiguous() for key, value in agent.model.state_dict().items()}, str(destination / "model.safetensors"))
    return tree_hashes(destination)


def write_blocked_receipt(output_dir: Path, checkpoint_cache: Path, reason: str) -> Path:
    if not output_dir.parent.is_dir():
        raise ValueError("diagnostic receipt parent directory must already exist")
    output_dir.mkdir(exist_ok=False)
    receipt_path = output_dir / "receipt.json"
    receipt = {"status": "blocked_preflight", "reason": reason, "checkpoint_cache": str(checkpoint_cache), "inactive": True, "metrics": None}
    with receipt_path.open("x", encoding="utf-8") as stream:
        stream.write(json.dumps(receipt, indent=2) + "\n")
    return receipt_path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixture", type=Path, required=True)
    parser.add_argument("--checkpoint-cache", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--steps", type=int, default=40)
    parser.add_argument("--learning-rate", type=float, default=0.0005)
    parser.add_argument("--training-mode", choices=("head-only", "partial-unfreeze"), default="head-only")
    parser.add_argument("--unfreeze-layers", type=int, default=1)
    parser.add_argument("--bounded-trials", type=int, default=2)
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--seed", type=int, default=20261016)
    parser.add_argument("--benchmark-repeats", type=int, default=3)
    parser.add_argument("--minimum-accuracy", type=float, default=0.90)
    parser.add_argument("--minimum-risk-accuracy", type=float, default=0.90)
    parser.add_argument("--minimum-critical-class-recall", type=float, default=0.95)
    parser.add_argument("--minimum-binary-positive-recall", type=float, default=0.95)
    parser.add_argument("--minimum-eval-examples", type=int, default=60)
    parser.add_argument("--max-gpu-memory-mb", type=int, default=2048)
    parser.add_argument("--train-batch-size", type=int, default=8)
    parser.add_argument("--risk-loss-multiplier", type=float, default=1.0,
                        help="bounded riskType head loss multiplier, range 1-3")
    parser.add_argument("--balance-binary-minibatches", action="store_true",
                        help="train-only oversampling of binary positives in each minibatch")
    parser.add_argument("--cache-frozen-encoder", action="store_true",
                        help="CPU RAM-only frozen encoder cache; head-only GPU experiments")
    parser.add_argument("--post-selection-synthetic-eval", action="store_true",
                        help="single-trial only: evaluate synthetic eval once AFTER dev gate/selection; not gold or release")
    args = parser.parse_args()
    if args.steps < 1 or args.unfreeze_layers < 1 or not 1 <= args.bounded_trials <= 3 or args.benchmark_repeats < 1 or args.minimum_eval_examples < 1 or args.max_gpu_memory_mb < 1 or args.train_batch_size < 1 or not 0 < args.minimum_accuracy <= 1 or not 0 < args.minimum_risk_accuracy <= 1 or not 0 < args.minimum_critical_class_recall <= 1 or not 0 < args.minimum_binary_positive_recall <= 1:
        raise ValueError("invalid gate, repeat, or GPU memory arguments")
    if not 1.0 <= args.risk_loss_multiplier <= 3.0:
        raise ValueError("risk loss multiplier must be between 1 and 3")
    if args.balance_binary_minibatches and args.train_batch_size < 2:
        raise ValueError("balanced binary sampling requires train batch size >=2")
    if args.cache_frozen_encoder and args.training_mode != "head-only":
        raise ValueError("cached encoder features only support head-only training")
    if args.post_selection_synthetic_eval and args.bounded_trials != 1:
        raise ValueError("post-selection eval requires exactly one trial, to prevent test-based trial selection")
    if not (args.checkpoint_cache / "rl_agent_config.json").is_file():
        receipt_path = write_blocked_receipt(args.output_dir, args.checkpoint_cache, "checkpoint cache is not an Agent-compatible Laya checkpoint")
        print(json.dumps({"receipt": str(receipt_path), "status": "blocked_preflight"}))
        return 2

    started = time.time()
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    fixture = load_fixture(args.fixture)
    risk_counts = {label: sum(example["labels"]["riskType"] == label for example in fixture["eval"]) for label in RISK_LABELS}
    language_counts = {language: sum(example["language"] == language for example in fixture["eval"]) for language in ("en", "vi")}
    active_risks = [label for label in RISK_LABELS if label != "uncertain"]
    active_counts = [risk_counts[label] for label in active_risks]
    if (
        len(fixture["eval"]) < args.minimum_eval_examples
        or not all(active_counts)
        or len(set(active_counts)) != 1
        or risk_counts["uncertain"] != 0
        or not all(language_counts.values())
    ):
        raise ValueError("eval must be balanced over five semantic classes and VI/EN; uncertain is abstention")
    if args.output_dir.exists():
        print(json.dumps({
            "status": "duplicate_retry_refused",
            "output_dir": str(args.output_dir),
            "reason": "trial output already exists; no concurrent GPU job started",
        }))
        return 2
    if args.device == "cuda":
        # This is a shared desktop: even a memory-capped job must not start
        # while the Laya sidecar or another agent owns a GPU compute context.
        from gpu_preflight import assert_exclusive_gpu
        try:
            assert_exclusive_gpu(args.max_gpu_memory_mb)
        except (RuntimeError, ValueError) as exc:
            # A blocked experiment is still a reproducible machine receipt.
            # Do not touch any GPU process or create a candidate checkpoint.
            blocked = write_blocked_receipt(args.output_dir, args.checkpoint_cache, str(exc))
            print(json.dumps({"receipt": str(blocked), "status": "blocked_preflight", "reason": str(exc)}))
            return 2
    # Atomic create is the only reliable protection against a gateway retry
    # starting two local GPU jobs on the same output directory. No overwrites.
    if not args.output_dir.parent.is_dir():
        raise ValueError("trial parent directory must already exist")
    args.output_dir.mkdir(exist_ok=False)
    source_hashes = tree_hashes(args.checkpoint_cache)
    checkpoint_dir = args.output_dir / "checkpoint"

    if args.device == "cuda":
        if not torch.cuda.is_available():
            raise RuntimeError("CUDA was requested but is unavailable")
        total_memory = torch.cuda.get_device_properties(0).total_memory
        if args.max_gpu_memory_mb * 1024 * 1024 > total_memory:
            raise ValueError("GPU memory cap exceeds available device memory")
        torch.cuda.set_per_process_memory_fraction((args.max_gpu_memory_mb * 1024 * 1024) / total_memory)
        torch.cuda.reset_peak_memory_stats()
    agent = laya.Agent(str(args.checkpoint_cache), device=args.device)
    baseline = {"quality": evaluate(agent, fixture, fixture["eval"]), "dev_quality": evaluate(agent, fixture, fixture["dev"]), "latency": benchmark(agent, fixture, fixture["eval"], args.benchmark_repeats)}
    del agent
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()
    requested = Trial("requested", args.training_mode, args.learning_rate, args.steps, args.unfreeze_layers)
    fallback = Trial("head-only-fallback", "head-only", args.learning_rate / 2, args.steps, 0)
    trials = [requested] if args.bounded_trials == 1 else [requested, fallback]
    trial_results: list[dict[str, Any]] = []
    best: tuple[tuple[int, float, float], Trial, Path, dict[str, Any]] | None = None
    for index, trial in enumerate(trials):
        if trial.mode == "partial-unfreeze" and args.device != "cuda":
            raise ValueError("partial unfreeze requires CUDA to keep the memory contract meaningful")
        trial_dir = args.output_dir / "trials" / f"{index + 1:02d}-{trial.name}"
        trial_dir.parent.mkdir(exist_ok=True)
        trial_dir.mkdir(exist_ok=False)
        agent = laya.Agent(str(args.checkpoint_cache), device=args.device)
        training = train_trial(
            agent, fixture, trial, args.train_batch_size, args.seed,
            args.cache_frozen_encoder, args.balance_binary_minibatches,
            args.risk_loss_multiplier,
        )
        gpu_memory = assert_cuda_cap(args.device, args.max_gpu_memory_mb)
        candidate_metrics = {"quality": evaluate(agent, fixture, fixture["dev"]),
                             "threshold_probe_dev_only": inspect_binary_dev_thresholds(agent, fixture),
                             "threshold_probe_fitted_on_train": inspect_train_fit_dev_binary_thresholds(agent, fixture),
                             "latency": benchmark(agent, fixture, fixture["dev"], args.benchmark_repeats),
                             "selection_split": "dev"}
        gpu_memory = assert_cuda_cap(args.device, args.max_gpu_memory_mb)
        quality = candidate_metrics["quality"]
        gate = dev_quality_gate(
            quality, args.minimum_accuracy, args.minimum_risk_accuracy,
            args.minimum_critical_class_recall, args.minimum_binary_positive_recall,
        )
        passed = gate["passed"]
        if args.post_selection_synthetic_eval:
            # Gate and single-trial selection have already been fixed using
            # DEV. Run synthetic EVAL once; never feed these metrics into
            # checkpoint selection or allow this to bypass release gates.
            candidate_metrics["synthetic_eval_post_selection_not_gold"] = evaluate(
                agent, fixture, fixture["eval"]
            )
            candidate_metrics["synthetic_eval_used_for_selection"] = False
        result = {"trial": asdict(trial), "training": training, "metrics": candidate_metrics,
                  "gpu_memory": gpu_memory, "dev_quality_gate": gate, "passed": passed}
        if passed:
            result["checkpoint"] = {"path": str(trial_dir), "hashes": save_checkpoint(agent, args.checkpoint_cache, trial_dir, {"method": "synthetic_supervised_decision_model", "optimizer_units": "head-balanced-minibatch", "cached_frozen_encoder": args.cache_frozen_encoder, "mode": trial.mode, "unfreeze_layers": trial.unfreeze_layers, "steps": trial.steps, "learning_rate": trial.learning_rate, "seed": args.seed, "fixture_sha256": sha256_file(args.fixture), "base_checkpoint_model_sha256": source_hashes["model.safetensors"], "inactive_candidate": True})}
        trial_results.append(result)
        score = (int(passed), quality["risk_accuracy"], quality["accuracy"])
        if best is None or score > best[0]:
            best = (score, trial, trial_dir, result)
        del agent
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    assert best is not None
    _, selected_trial, selected_dir, selected_result = best
    quality = selected_result["metrics"]["quality"]
    passed = bool(selected_result["passed"])
    if passed:
        shutil.copytree(selected_dir, checkpoint_dir)
    checkpoint = {"path": str(checkpoint_dir), "hashes": tree_hashes(checkpoint_dir), "selected_from": str(selected_dir), "agent_compatible_merged": True, "inactive": True} if passed else None
    receipt = {"status": "passed_dev_only_inactive_candidate" if passed else "failed_dev_quality_gate", "route": "bounded parameter-efficient/partial-unfreeze supervised DecisionModel tuning; candidate remains inactive", "limitations": "Dev-only model selection on synthetic fixtures. The eval set is not sealed, and this run does not establish production security, calibration, or release readiness.", "laya_version": laya.__version__, "dependencies": {"torch": torch.__version__, "numpy": np.__version__}, "python": sys.version, "platform": platform.platform(), "device": args.device, "seed": args.seed, "fixture": {"path": str(args.fixture), "sha256": sha256_file(args.fixture), "train_examples": len(fixture["train"]), "eval_examples": len(fixture["eval"]), "eval_risk_label_counts": risk_counts, "eval_language_counts": language_counts, "disjoint_eval_verified": True}, "base_checkpoint": {"path": str(args.checkpoint_cache), "hashes": source_hashes}, "checkpoint": checkpoint, "metrics": {"baseline": baseline, "trials": trial_results, "selected_trial": asdict(selected_trial), "candidate": selected_result["metrics"], "minimum_accuracy": args.minimum_accuracy, "minimum_risk_accuracy": args.minimum_risk_accuracy, "minimum_critical_class_recall": args.minimum_critical_class_recall, "minimum_binary_positive_recall": args.minimum_binary_positive_recall, "train_batch_size": args.train_batch_size, "warm_benchmark": selected_result["metrics"]["latency"]}, "gpu_memory": selected_result["gpu_memory"], "elapsed_seconds": round(time.time() - started, 3)}
    with (args.output_dir / "receipt.json").open("x", encoding="utf-8") as stream:
        stream.write(json.dumps(receipt, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({"receipt": str(args.output_dir / "receipt.json"), "status": receipt["status"], "accuracy": quality["accuracy"], "risk_accuracy": quality["risk_accuracy"]}, ensure_ascii=False))
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())