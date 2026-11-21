# Laya Security — masked three-head supervised training progress (2026-10-29)

**Status: DATASET PREPARATION COMPLETE; MODEL TRAINING BLOCKED BY ACTIVE FOREIGN CUDA COMPUTE PROCESS.**
No new Laya DecisionModel checkpoint, no independent real-world benchmark and no production change.

## Completed actual operations

- Verified latest cross-split lexical-quarantined public source manifest:
  original **170,890**, retained **165,593** (TRAIN 116,096 / VAL 24,733 /
  TEST 24,764), quarantine **5,297**.
- Verified original source TRAIN and corresponding original provenance-aware
  119,616-row weak-label annotation by ID, original source/split/family,
  and original text SHA256. **Only the cleaned original TRAIN** was sampled;
  source VAL/TEST were not used.
- Loaded the existing audited multilingual synthetic security fixture
  `synthetic-ap20-authored-v3-ai-cleaned` (**3,600 TRAIN / 520 DEV**),
  which remains **synthetic, unreviewed, not gold**. Confirmed the exact
  frozen three-question Laya production question contract.
- Generated a new immutable, task-specific, masked-supervision staging:
  `.training-data/laya/laya-masked-silver-experimental-20261029/`
  with six train/dev JSONL files, manifest, SHA256 receipts.
- **TRAIN supervised task instances (NOT 18,800 unique independently
  reviewed cases)**:
  - `riskType`: **7,600** (3,600 complete synthetic, 2,000 original
    source-positive injection, 2,000 original source-positive
    destructive-action proposals).
  - `isCredentialLeak`: **5,600** (3,600 synthetic, 2,000 source
    credential-span-positive proposals).
  - `isPrivateData`: **5,600** (3,600 synthetic, 2,000 source
    PII-span-positive proposals).
  - **Total 18,800 task instances**, with reused synthetic texts across
    the three tasks and possible reuse of source IDs across tasks.
  - Synthetic DEV: 520 examples per head; no additional source gold.
- **Unknown labels are excluded rather than converted to benign/negative**.
  Only one supervised label per task record is used. Original source
  proposals have sample weight 0.3, synthetic targets 1.0.
- Implemented an actual Laya multilingual Agent **masked-task AdamW and
  per-sample weighted cross-entropy** research trainer:
  `scripts/model-training/laya/train_laya_masked_silver_experimental.py`.
  Uses task/class-balanced minibatches, gradient accumulation,
  optional fp16 autocast, head-only or last-layer partial unfreezing,
  clipping, DEV-only selection and inactive trainable tensors saved as
  safetensors if a run completes.
- Research dataset loader dry-run passed. Tests
  `test_laya_masked_silver_experiment.py`: **10/10 PASSED**.
  Prior release gate tests: 4/4; synthetic family split tests: 2/2.
  Never makes release/registration decisions from unreviewed metrics.

## Actual training execution state

- At the first preflight, `nvidia-smi` showed an RTX 3050 4 GiB
  with another Python compute PID **8452** active.
- The trainer was invoked with the installed Laya 0.3.4 multilingual
  Hugging Face checkpoint, CUDA, fp16, two diagnostic updates.
- Exclusive GPU guard returned **BLOCKED:
  GPU_BUSY_SHARED_HOST** *before* opening a candidate output directory,
  loading the model, allocating CUDA training memory or touching the
  foreign process. This is **not** a completed training run.
- The model has therefore **not** received any new AdamW updates in
  this turn, and **no new Laya benchmark exists**. The older TF-IDF
  source-weak validation results are not results of this Laya trainer.

When exclusive CUDA becomes available, the new trainer can be run
in a fresh research directory with a nonzero bounded schedule, then its
synthetic DEV report checked. This requires a new foreground invocation;
no continuing background job has been started.

## Release and security blockers

1. The source labels are **source-positive silver**, not independently
   adjudicated three-head truth. There are still **0 independent gold** cases.
2. Synthetic DEV cannot substitute for independent, family/source-separated
   realistic security evaluation and is not a sealed test.
3. Laya's runtime still reads bounded body text, not every original file,
   OCR, tool output or arbitrary egress attachment. Training does not
   itself solve that integration issue.
4. Existing historically exposed TEST results and source-weak scores cannot
   establish production false-negative or false-block performance.
5. Any candidate must pass independent quality, latency, privacy and trust
   gates before later shadow integration. It must not be promoted based
   on synthetic DEV or source-weak validation.

**Release state: DO_NOT_DEPLOY.**
