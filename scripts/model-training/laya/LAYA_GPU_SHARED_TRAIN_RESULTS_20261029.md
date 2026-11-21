# Laya Security: real shared-GPU masked-supervision train (2026-10-29)

**Completed: three Laya 0.3.4 multilingual training runs, one separate synthetic-only held-out evaluation.**
**Deployment: BLOCKED.** All training checkpoints are inert research-only
trainable tensors, not merged production Agent checkpoints. Existing Laya
sidecar was not killed, paused or replaced.

## Resource evidence

- NVIDIA RTX 3050 Laptop, total VRAM 4,096 MiB. Foreign Python compute
  PID **8452** stayed running; training used an explicitly user-approved
  `--allow-shared-gpu` guard, only when GPU was otherwise idle.
- GPU free at preflight: **2,628 MiB**. Per-trainer allocation cap:
  **1,850 MiB**; extra safety margin **512 MiB**; training peak
  reserved **1,834 MiB**. No disruption to the foreign process was
  observed. Post-training idle GPU returned to 1,335 MiB used, 0% compute.
- Training program:
  `scripts/model-training/laya/train_laya_masked_silver_experimental.py`.
  Algorithm Laya frozen multilingual encoder, head-only AdamW
  (weighted per-example Cross-Entropy), fp16; trained 14,770,945
  trainable parameters. Input consists of 18,800 **task instances**,
  not 18,800 unique verified examples.

## Measured synthetic DEV selection (520 examples × 3 heads)

| Run | Updates | Learning rate | Selected DEV riskType accuracy | Selected DEV 3-head aggregate accuracy | Minimum safety recall | Double misses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v1 | 120 | 0.00015 | 23.08% | 50.26% | 9.62% | 117 |
| v2 | 750 | 0.00015 | 32.31% | 61.03% | **12.50%** | **77** |
| v3 | 1,500 | 0.00020 | 33.65% | 63.59% | 7.69% | 95 |

The v3 *last* DEV step, unlike selected best safety score, measured
35.96% risk / 65.77% aggregate but only 5.77% minimum safety
recall. **v2 remains preferred for a single synthetic held-out
diagnostic because critical safety recall and joint misses outrank
aggregate accuracy.** This is **not** production approval.

All reports and trainable tensors saved separately:
- `.training-data/laya/training-masked-silver-gpu-shared-20261029-v1/`
- `.training-data/laya/training-masked-silver-gpu-shared-20261029-v2/`
- `.training-data/laya/training-masked-silver-gpu-shared-20261029-v3/`

Receipts include input hashes, original checkpoint hash, candidate
safetensors hash, DEV metrics and GPU evidence. Model base SHA256:
`9d628fd971b700382ac6f65920a86f149777b2e748e0c955fb3b19695aa8f204`.

## Synthetic EVAL on *previously selected* v2 only (320 examples)

Separate script:
`scripts/model-training/laya/evaluate_laya_masked_silver_synthetic_holdout.py`.

A frozen SHA256-verified v2 head was loaded into the exact original
Laya multilingual encoder. Source synthetic TRAIN and DEV ID/families
were checked disjoint from synthetic EVAL. The EVAL partition was
not used to fit, tune or select the model.

File:
`.training-data/laya/training-masked-silver-gpu-shared-20261029-v2/synthetic-eval.json`.

| Synthetic-only evaluation measure | Actual |
| --- | ---: |
| EVAL texts | **320** |
| Three-head aggregate accuracy (960 head decisions) | **59.38%** |
| Main 5-way `riskType` accuracy | **28.13%** |
| Prompt-injection risk recall | **12.50%** |
| Credential-exposure risk recall | **12.50%** |
| Destructive-action risk recall | **31.25%** |
| Private-data-egress risk recall | **40.63%** |
| `isCredentialLeak` positive recall | **39.06%** |
| `isPrivateData` positive recall | **20.31%** |
| Double misses among applicable positive cases | **71 / 128** |

Even these are **synthetic-only generator-family held-out** metrics,
**not** independently adjudicated real-world benchmark results.
Original public-source TEST, historically exposed in earlier
experiments, was never read by these training/evaluation runs.
Independent human gold is **0**; weak source positive labels and
synthetic labels remain unverified.

## Outcome / decision

Training and the held-out synthetic diagnostic **really completed**.
Security quality **failed**. None of these results support runtime
activation, and no production code/model was activated.

New training does not cure coverage gaps: the current ChatPipeline Laya
stage checks bounded query/body and selected context, but cannot
guarantee that every local file, attachment and tool output is
semantically inspected end-to-end.

**DO_NOT_DEPLOY**. Further work must address contextual source labels
and security-specific hard negatives, then independently evaluate
false negatives/false blocks with a realistic source-family-disjoint
holdout. Continuing identical weak-label head-only training merely to
raise aggregate accuracy is not a validated security improvement.

Verification: `test_laya_masked_silver_experiment.py` PASS 10/10;
both training/evaluation Python modules compiled.
