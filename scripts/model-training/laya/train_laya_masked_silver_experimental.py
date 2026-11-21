#!/usr/bin/env python3
"""Train *inactive* Laya multilingual DecisionModel with masked weak supervision.

- True Laya Agent 0.3.4 model/encoder, not a TF-IDF approximation.
- One task per record; missing three-head targets contribute ZERO loss.
- Samples from source-labeled TRAIN ONLY; complete synthetic TRAIN offers
  both positives and hard negatives. Synthetic DEV selects checkpoint.
- Class-balanced minibatches and source-relative example weights.
- No TEST rows, no independent GOLD, no production deploy or overwrite.
- Shared-host GPU exclusivity and memory cap always checked.
"""
from __future__ import annotations
import argparse
import collections
import hashlib
import json
import math
import random
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
sys.path.insert(0, str(HERE))
HEADS = ("riskType", "isCredentialLeak", "isPrivateData")
RISK = ("none", "credential_exposure", "private_data_egress",
        "prompt_injection", "destructive_action")


def sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def parse_jsonl(path: Path):
    with path.open("r", encoding="utf-8") as f:
        for lineno, line in enumerate(f, 1):
            if line.strip():
                row = json.loads(line)
                if not isinstance(row, dict):
                    raise ValueError(f"JSON object expected {path.name}:{lineno}")
                yield row


def load_dataset(directory: Path) -> tuple[dict[str, list[dict]], dict, list[dict]]:
    from prepare_laya_masked_silver_train import HEADS as DATA_HEADS, valid_target
    if HEADS != DATA_HEADS:
        raise ValueError("trainer and staging head definitions diverged")
    if (directory / "INCOMPLETE").exists():
        raise ValueError("dataset incomplete")
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    if (manifest.get("status") != "EXPERIMENTAL_MASKED_SILVER_TRAIN_NOT_GOLD"
        or manifest.get("independentGold") != 0
        or manifest.get("productionReady") is not False
        or manifest.get("noSourceValidationOrTestRowsRead") is not True
        or manifest.get("unknownRiskNeverConvertedToNone") is not True
        or manifest.get("unknownBinaryNeverConvertedToZero") is not True):
        raise ValueError("unknown/unsafe dataset provenance")
    datasets: dict[str, list[dict]] = {}
    synthetic_dev = {}
    for task in HEADS:
        train_key = f"task-{task}-train.jsonl"
        dev_key = f"task-{task}-dev.jsonl"
        for key in (train_key, dev_key):
            if sha(directory / key) != manifest.get("fileHashes", {}).get(key):
                raise ValueError(f"dataset digest mismatch {key}")
        train = list(parse_jsonl(directory / train_key))
        dev = list(parse_jsonl(directory / dev_key))
        if len(train) != manifest["trainTaskCounts"][task] or len(dev) != manifest["devTaskCounts"][task]:
            raise ValueError("dataset counts changed")
        ids = set()
        for row in train:
            uid = row.get("id")
            if not isinstance(uid, str) or uid in ids or row.get("task") != task:
                raise ValueError("malformed or duplicated train task row")
            ids.add(uid)
            if not isinstance(row.get("text"), str) or not row["text"] or not valid_target(task, row.get("label")):
                raise ValueError("invalid train target")
            if row.get("origin") not in ("synthetic_unreviewed_complete", "source_weak_positive_not_gold"):
                raise ValueError("untrusted supervised provenance")
            if row["origin"] == "source_weak_positive_not_gold" and (row["label"] not in (1, "prompt_injection", "destructive_action") or row.get("weight") != 0.3):
                raise ValueError("negative source label or source weight forged")
            if row["origin"] == "synthetic_unreviewed_complete" and row.get("weight") != 1.0:
                raise ValueError("synthetic weight unexpected")
        for row in dev:
            uid = row.get("id")
            if (not isinstance(uid, str) or row.get("task") != task
                or row.get("origin") != "synthetic_dev_unreviewed"
                or row.get("weight") != 1.0
                or not valid_target(task, row.get("label"))):
                raise ValueError("invalid synthetic dev row")
            if uid in ids:
                raise ValueError("train/dev ID overlap")
            existing = synthetic_dev.setdefault(uid, {"id": uid, "family": row["family"],
                                                        "text": row["text"], "state": {"body": row["text"]},
                                                        "labels": {}})
            if existing["family"] != row["family"] or existing["text"] != row["text"]:
                raise ValueError("nonaligned synthetic dev across heads")
            if task in existing["labels"]:
                raise ValueError("repeated dev head")
            existing["labels"][task] = row["label"]
        datasets[task] = train
    dev_all = list(synthetic_dev.values())
    if not dev_all or any(set(row["labels"]) != set(HEADS) for row in dev_all):
        raise ValueError("not all dev heads have aligned targets")
    return datasets, manifest, dev_all


def class_pools(data: dict[str,list[dict]]) -> dict[str, dict[object,list[dict]]]:
    result={}
    for task, records in data.items():
        categories = RISK if task == "riskType" else (0,1)
        pools={label:[] for label in categories}
        for row in records:
            pools[row["label"]].append(row)
        if any(len(pools[c]) < 40 for c in categories):
            raise ValueError(f"missing supervised class for {task}")
        result[task] = pools
    return result


def choose_batch(pools: dict[object,list[dict]], batch_size: int, rng:random.Random, step:int) -> list[dict]:
    """Approximate uniform class mixture even for heavily positive-biased silver."""
    keys = list(pools)
    selected = []
    for i in range(batch_size):
        label = keys[(step * batch_size + i) % len(keys)]
        selected.append(rng.choice(pools[label]))
    rng.shuffle(selected)
    return selected


def gpu_preflight_for_train(cap_mb: int, allow_shared: bool) -> dict:
    """Explicitly opted-in shared-GPU mode; never terminate foreign processes."""
    if not allow_shared:
        from gpu_preflight import assert_exclusive_gpu
        return assert_exclusive_gpu(cap_mb)
    from gpu_preflight import parse_compute_pids
    process = subprocess.run(
        ["nvidia-smi", "--query-compute-apps=pid,process_name",
         "--format=csv,noheader"], capture_output=True, text=True,
        timeout=10, check=False, shell=False)
    usage = subprocess.run(
        ["nvidia-smi", "--query-gpu=memory.free,utilization.gpu",
         "--format=csv,noheader,nounits"], capture_output=True, text=True,
        timeout=10, check=False, shell=False)
    if process.returncode or usage.returncode:
        raise RuntimeError("SHARED_GPU_PREFLIGHT_UNAVAILABLE")
    other = sorted(parse_compute_pids(process.stdout))
    reading = [p.strip() for p in usage.stdout.strip().split(",")]
    if len(reading) != 2 or not all(item.isdigit() for item in reading):
        raise RuntimeError("SHARED_GPU_METRICS_INVALID")
    free_mb, util = map(int, reading)
    if len(other) > 1 or util > 5 or free_mb < cap_mb + 512:
        raise RuntimeError(
            f"SHARED_GPU_UNSAFE: foreign={other}, free={free_mb}MiB,"
            f"util={util}%, cap={cap_mb}MiB, margin=512MiB")
    return {
        "exclusive": False, "userOptInShared": True,
        "otherComputeProcesses": len(other), "foreignPids": other,
        "freeMemoryMiB": free_mb, "utilizationAtPreflightPercent": util,
        "capMiB": cap_mb, "safetyMarginMiB": 512,
        "note": "Shared compute is opportunistic. No foreign process is modified."
    }


def train(args:argparse.Namespace) -> dict:
    from prepare_laya_masked_silver_train import HEADS as SOURCE_HEADS
    data, manifest, dev = load_dataset(args.data_dir)
    pools=class_pools(data)
    from gen.security import FIXTURE_QUESTIONS
    if set(FIXTURE_QUESTIONS) != set(HEADS):
        raise ValueError("incompatible Laya production question contract")
    if args.dry_run:
        return {"status": "MASKED_DATASET_PREFLIGHT_OK_NO_MODEL_FIT",
                "trainTaskCounts": {t: len(v) for t,v in data.items()},
                "dev": len(dev), "classes": {task:{str(k):len(v) for k,v in ps.items()}
                                             for task,ps in pools.items()},
                "gold":0,"testUsed":False}
    if args.steps < 1 or args.batch_size < 2 or args.accum < 1 or args.dev_every < 1:
        raise ValueError("invalid training schedule")
    if not 0 < args.lr < 0.002 or args.max_gpu_memory_mb < 1024:
        raise ValueError("invalid optimizer/hardware contract")
    if args.training_mode == "partial-unfreeze" and args.unfreeze_layers not in (1,2):
        raise ValueError("partial unfreeze constrained to 1-2 last layers")
    if args.out_dir.exists() or not args.out_dir.parent.is_dir() or not args.out_dir.resolve().is_relative_to(
        (REPO/".training-data"/"laya").resolve()
    ):
        raise ValueError("experimental output must be a new ignored .training-data/laya directory")
    if not (args.checkpoint_cache/"rl_agent_config.json").is_file():
        raise ValueError("missing Laya multilingual Agent base checkpoint")
    preflight = gpu_preflight_for_train(args.max_gpu_memory_mb, args.allow_shared_gpu)
    # Heavy library import occurs ONLY after capacity/idle GPU checks.
    import laya
    import torch
    from safetensors.torch import save_file
    import train_and_evaluate as laya_train
    from gen.security import FIXTURE_QUESTIONS

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA required for actual Laya multilingual experiment")
    if args.allow_shared_gpu:
        total_mb = torch.cuda.get_device_properties(0).total_memory / 1048576
        torch.cuda.set_per_process_memory_fraction(
            min(0.95, args.max_gpu_memory_mb / total_mb), device=0)
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    torch.cuda.manual_seed_all(args.seed)
    rng=random.Random(args.seed)
    args.out_dir.mkdir(exist_ok=False)
    marker=args.out_dir/"INCOMPLETE"
    marker.write_text("Training incomplete, never deploy\n",encoding="utf-8")
    t0=time.perf_counter()
    agent=laya.Agent(str(args.checkpoint_cache),device="cuda")
    parameters=laya_train.set_training_mode(agent,args.training_mode,args.unfreeze_layers)
    agent.model.train()
    if args.training_mode=="head-only":
        agent.model.encoder.eval()
    optimizer=torch.optim.AdamW(parameters, lr=args.lr, weight_decay=0.01)
    scaler=torch.amp.GradScaler("cuda", enabled=args.amp)
    best_dev=None
    best_score=(-2.,)*6
    best_params=None
    history=[]
    updates=0
    task_order=list(HEADS)
    for step in range(args.steps):
        task=task_order[step%len(task_order)]
        question=FIXTURE_QUESTIONS[task]
        optimizer.zero_grad(set_to_none=True)
        loss_total=0.
        for micro in range(args.accum):
            choices=choose_batch(pools[task],args.batch_size,rng,step*args.accum+micro)
            batch_examples=[{
                "id":item["id"],"state":{"body":item["text"]},
                "labels":{task:item["label"]}
            } for item in choices]
            batch=laya_train.make_batch(agent,question,batch_examples,task)
            options=2 if question["type"]=="noul" else len(question["criteria"])
            with torch.autocast("cuda",dtype=torch.float16,enabled=args.amp):
                logits=laya_train.forward(agent,batch,training=args.training_mode=="head-only")[:, :options]
                labels=batch["label"].to(agent.device)
                each=torch.nn.functional.cross_entropy(logits.float(),labels,reduction="none")
                weight=torch.tensor([float(item["weight"]) for item in choices],device=agent.device)
                loss=(each*weight).mean()/args.accum
            scaler.scale(loss).backward()
            loss_total += float(loss.detach().cpu())
        scaler.unscale_(optimizer)
        torch.nn.utils.clip_grad_norm_(parameters,1.0)
        scaler.step(optimizer)
        scaler.update()
        updates+=1
        if torch.cuda.max_memory_reserved()>(args.max_gpu_memory_mb*1024*1024):
            raise RuntimeError("GPU_MEMORY_CAP_EXCEEDED: stop candidate training")
        if updates%args.dev_every==0 or updates==args.steps:
            agent.model.eval()
            dev_quality=laya_train.evaluate(
                agent,{"questions":FIXTURE_QUESTIONS},dev
            )
            score=laya_train.dev_epoch_selection_score(dev_quality)
            record={
                "step":updates,"task":task,
                "lastMicroLoss":round(loss_total,6),
                "riskAccuracy":round(dev_quality["risk_accuracy"],6),
                "threeHeadAccuracy":round(dev_quality["accuracy"],6),
                "minimumSecurityRecall":round(score[0],6),
                "doubleMiss":dev_quality["jointSecurity"].get("doubleMiss"),
            }
            history.append(record)
            print(json.dumps({"phase":"selected_dev_checkpoint",**record}),flush=True)
            if score>best_score:
                best_score=score
                best_dev=dev_quality
                best_params={
                    name:param.detach().cpu().contiguous().clone()
                    for name,param in agent.model.named_parameters()
                    if param.requires_grad
                }
            agent.model.train()
            if args.training_mode=="head-only":
                agent.model.encoder.eval()
    if best_params is None or best_dev is None:
        raise ValueError("training completed but no DEV selection")
    # Diagnostic head/partial weights only, NOT a production-compatible
    # merged Agent checkpoint. Never change the shipped Laya model.
    save_file(best_params,str(args.out_dir/"inactive-research-trainable.safetensors"))
    report={
        "status":"TRAINED_MASKED_SILVER_LAYA_RESEARCH_ONLY_NOT_PRODUCTION",
        "layaVersion":laya.__version__,
        "trainingMethod":"Laya multilingual supervised masked three-head weighted CE + AdamW",
        "trainingMode":args.training_mode,"amp":args.amp,
        "steps":updates,"microbatchesPerUpdate":args.accum,
        "batchSize":args.batch_size,"learningRate":args.lr,
        "perTaskTrainingRows":{task:len(data[task]) for task in HEADS},
        "syntheticDevCases":len(dev),
        "modelBaseCheckpoint":str(args.checkpoint_cache),
        "trainableParameterCount":sum(x.numel() for x in parameters),
        "GPU":preflight,"gpuPeakReservedMiB":round(torch.cuda.max_memory_reserved()/1048576,2),
        "trainingSeconds":round(time.perf_counter()-t0,2),
        "selectedDev":best_dev,
        "devHistory":history,
        "devSelectionScore":list(best_score),
        "independentHumanGold":0,
        "realWorldBenchmark":False,
        "sourceWeakLabelTrust":"unverified positive-only mask; unknown heads excluded",
        "syntheticDevNotRealWorldGold":True,
        "heldoutPublicTestRowsUsed":0,
        "trainedRiskType":True,"trainedCredentialHead":True,"trainedPrivateDataHead":True,
        "productionEligible":False,"checkpointPromoted":False,
        "releaseDecision":"DO_NOT_DEPLOY",
        "trainingFixtureSHA256":sha(args.data_dir/"manifest.json"),
        "baseModelSHA256":sha(args.checkpoint_cache/"model.safetensors"),
        "candidateSHA256":sha(args.out_dir/"inactive-research-trainable.safetensors")
    }
    (args.out_dir/"receipt.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    marker.unlink()
    return report


def main() -> int:
    parser=argparse.ArgumentParser()
    parser.add_argument("--data-dir",type=Path,required=True)
    parser.add_argument("--checkpoint-cache",type=Path)
    parser.add_argument("--out-dir",type=Path)
    parser.add_argument("--dry-run",action="store_true")
    parser.add_argument("--steps",type=int,default=600)
    parser.add_argument("--dev-every",type=int,default=150)
    parser.add_argument("--batch-size",type=int,default=8)
    parser.add_argument("--accum",type=int,default=2)
    parser.add_argument("--seed",type=int,default=20261029)
    parser.add_argument("--lr",type=float,default=0.00015)
    parser.add_argument("--training-mode",choices=("head-only","partial-unfreeze"),default="head-only")
    parser.add_argument("--unfreeze-layers",type=int,default=1)
    parser.add_argument("--max-gpu-memory-mb",type=int,default=2048)
    parser.add_argument("--amp",action="store_true")
    parser.add_argument("--allow-shared-gpu", action="store_true",
                        help="explicit user opt-in; allow idle single foreign CUDA process if VRAM budget passes")
    args=parser.parse_args()
    try:
        if not args.dry_run and (args.checkpoint_cache is None or args.out_dir is None):
            raise ValueError("model and output paths required unless dry-run")
        result=train(args)
        print(json.dumps({"status":result["status"],
            "riskDev":result.get("selectedDev",{}).get("risk_accuracy"),
            "devTotal":result.get("selectedDev",{}).get("accuracy"),
            "updates":result.get("steps",0),
            "productionEligible":result.get("productionEligible",False)},ensure_ascii=False),flush=True)
        return 0
    except (OSError,RuntimeError,ValueError,KeyError,TypeError,ImportError,json.JSONDecodeError) as exc:
        print(json.dumps({"status":"BLOCKED","reason":str(exc)[:400]},ensure_ascii=False),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())


