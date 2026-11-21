#!/usr/bin/env python3
"""Synthetic-EVAL-only verification of already frozen Laya research weights.

This evaluation can never certify production or real-world accuracy.
It checks that the model came from TRAIN-only masked silver, restores
inert trainable tensors onto the exact base, and tests the fixture's
third split exactly ONCE per candidate. EVAL cannot drive selection.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(HERE))


def checksum(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def evaluate(args: argparse.Namespace) -> dict:
    if args.out.exists() or not args.out.parent.is_dir():
        raise ValueError("new output required; evaluation is one-time per candidate")
    receipt = json.loads((args.model_dir / "receipt.json").read_text(encoding="utf-8"))
    if receipt.get("status") != "TRAINED_MASKED_SILVER_LAYA_RESEARCH_ONLY_NOT_PRODUCTION":
        raise ValueError("unsupported training receipt")
    if (args.model_dir / "INCOMPLETE").exists() or receipt.get("heldoutPublicTestRowsUsed") != 0:
        raise ValueError("incomplete or tainted source training")
    if receipt.get("productionEligible") is not False or receipt.get("checkpointPromoted") is not False:
        raise ValueError("production/inference provenance changed")
    if checksum(args.model_dir / "inactive-research-trainable.safetensors") != receipt.get("candidateSHA256"):
        raise ValueError("candidate tensor integrity mismatch")
    if checksum(args.base_checkpoint / "model.safetensors") != receipt.get("baseModelSHA256"):
        raise ValueError("base checkpoint integrity mismatch")
    from prepare_laya_masked_silver_train import validate_synthetic
    fixture = json.loads(args.synthetic_fixture.read_text(encoding="utf-8"))
    train, dev = validate_synthetic(fixture)
    unselected = fixture.get("eval")
    if not isinstance(unselected, list) or len(unselected) < 100:
        raise ValueError("missing pre-existing split-owned synthetic eval")
    all_prior_ids = {r["id"] for r in train + dev}
    all_prior_families = {r["family"] for r in train + dev}
    holdout_ids = [r["id"] for r in unselected]
    if len(holdout_ids) != len(set(holdout_ids)) or any(
        row["id"] in all_prior_ids or row["family"] in all_prior_families
        or row.get("state") != {"body": row.get("text")}
        for row in unselected
    ):
        raise ValueError("synthetic eval leaked across train/dev families or identities")
    from gen.security import FIXTURE_QUESTIONS
    if fixture.get("questions") != FIXTURE_QUESTIONS:
        raise ValueError("evaluation contract diverges from runtime security questions")
    # Select frozen research tensors once, never select based on EVAL.
    from train_laya_masked_silver_experimental import gpu_preflight_for_train
    preflight = gpu_preflight_for_train(args.max_gpu_memory_mb, args.allow_shared_gpu)
    import torch
    import laya
    from safetensors.torch import load_file
    import train_and_evaluate as trainer
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable")
    if args.allow_shared_gpu:
        total_mb = torch.cuda.get_device_properties(0).total_memory / 1048576
        torch.cuda.set_per_process_memory_fraction(
            min(0.95, args.max_gpu_memory_mb / total_mb), device=0)
    agent = laya.Agent(str(args.base_checkpoint),device="cuda")
    trainable = trainer.set_training_mode(agent,receipt["trainingMode"],1)
    names = {name for name,p in agent.model.named_parameters() if p.requires_grad}
    tensor_data = load_file(str(args.model_dir / "inactive-research-trainable.safetensors"),device="cpu")
    if set(tensor_data) != names:
        raise ValueError("model checkpoint does not exactly match frozen trainable parameter names")
    state=agent.model.state_dict()
    for name,tensor in tensor_data.items():
        if tensor.shape != state[name].shape or tensor.dtype != state[name].dtype:
            raise ValueError("candidate trainable tensor mismatch")
        state[name] = tensor
    agent.model.load_state_dict(state,strict=True)
    agent.model.eval()
    quality = trainer.evaluate(agent,fixture,unselected)
    if torch.cuda.max_memory_reserved() > args.max_gpu_memory_mb * 1024 * 1024:
        raise RuntimeError("evaluation exceeded GPU memory budget")
    output = {
        "status":"SYNTHETIC_EVAL_ONLY_NOT_INDEPENDENT_GOLD",
        "trainCandidateStatus":receipt["status"],
        "checkpointWasFrozenBeforeEval":True,
        "candidateTrainingUpdates":receipt["steps"],
        "modelBaseSHA256":receipt["baseModelSHA256"],
        "candidateSHA256":receipt["candidateSHA256"],
        "syntheticFixtureSHA256":checksum(args.synthetic_fixture),
        "syntheticEvalCases":len(unselected),
        "syntheticTrainAndDevCasesNotReused":True,
        "independentHumanGoldCases":0,
        "realWorldBenchmark":False,
        "excludedSourceHeldoutTestRows":True,
        "syntheticEvalUsedForModelSelection":False,
        "validatedOnlyResearch":True,
        "productionEligible":False,
        "releaseDecision":"DO_NOT_DEPLOY",
        "GPU":preflight,
        "evaluation":quality
    }
    args.out.write_text(json.dumps(output,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    return output


def main() -> int:
    p=argparse.ArgumentParser()
    p.add_argument("--model-dir",type=Path,required=True)
    p.add_argument("--base-checkpoint",type=Path,required=True)
    p.add_argument("--synthetic-fixture",type=Path,required=True)
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--max-gpu-memory-mb",type=int,default=1850)
    p.add_argument("--allow-shared-gpu",action="store_true")
    a=p.parse_args()
    try:
        result=evaluate(a)
        print(json.dumps({
            "status":result["status"],
            "syntheticEval":result["syntheticEvalCases"],
            "riskAccuracy":result["evaluation"]["risk_accuracy"],
            "threeHeadAccuracy":result["evaluation"]["accuracy"],
            "productionEligible":False},ensure_ascii=False),flush=True)
        return 0
    except (ValueError,RuntimeError,OSError,KeyError,TypeError,ImportError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"EVAL_BLOCKED","reason":str(e)[:320]}),file=sys.stderr)
        return 2
if __name__=="__main__":
    raise SystemExit(main())
