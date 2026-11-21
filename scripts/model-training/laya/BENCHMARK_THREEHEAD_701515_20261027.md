# Laya Security: three-head 70/15/15 training and review-priority receipt

**Executed 2026-10-27. Status: FAILED_DEV_QUALITY_GATE. Neither a new Laya
checkpoint nor a production activation was made.** This document distinguishes
new synthetic three-head training from earlier public weak-label lexical probes.

## A. Actual Laya DecisionModel trial (GPU)

Source: existing audited AP-20 synthetic **unreviewed** corpus, version
`ap20-typed-inert-fixtures-1`. Not the 170,890 public candidates, which do not
have all three dependable labels or authorization metadata.

Dataset construction:
`gen/prepare_701515_3head.py` selects all four forms per family and preserves
the original synthetic generator's train/dev/eval template ownership.
Family and normalized-text disjointness are checked. Class × language is
balanced for five risk classes in Vietnamese and English.

| Split | Text rows | Distinct synthetic families | Ratio |
|---|---:|---:|---:|
| Train | **1,120** | 280 | **70%** |
| Validation | **240** | 60 | **15%** |
| Synthetic eval | **240** | 60 | **15%** |
| Total | 1,600 | 400 | 100% |

The four forms of each family are correlated; **1,600 text rows are not 1,600
independent real-world gold examples.** Synthetic eval is not human sealed
test, and there are still **0 independently adjudicated public gold cases**.

Algorithm: original pretrained multilingual Laya Agent 0.3.4 encoder;
**frozen encoder + head-only tuning**, GPU RTX 3050, 2,048 MiB cap,
binary-balanced batches, risk-loss multiplier 1.5, **AdamW** optimizer as
implemented by `train_and_evaluate.py`, seed 20261027,
learning rate 0.00015, **2 epochs**. A smaller 16-example bounded
evaluation minibatch prevents 240-example DEV/EVAL OOM.

Observed receipt:
`.training-data/laya/training-synthetic-family-701515-3head-2epochs-20261027/receipt.json`.

| Metric measured on **validation** only | Result |
|---|---:|
| Main `riskType` accuracy | **42.50%** (102/240) |
| Aggregate 3-head accuracy | **71.67%** |
| Credential-exposure risk class recall | **37.50%** (18/48) |
| Private-data-egress risk class recall | **56.25%** (27/48) |
| Prompt-injection risk class recall | **58.33%** (28/48) |
| Destructive-action risk class recall | **52.08%** (25/48) |
| Benign `none` risk class recall | **8.33%** (4/48) |
| `isCredentialLeak` binary positive recall | **81.25%** (39/48) |
| `isPrivateData` binary positive recall | **70.83%** (34/48) |
| Private-data binary false positives | **33** / 192 source negatives |
| Credential binary false positives | **10** / 192 source negatives |
| Joint **double misses** by two relevant heads | **14/96** |
| Predicted two-head semantic contradictions | **52** |
| Training epochs completed | **2** |
| Trainable head parameters | **14,770,945** |
| Optimizer updates | **1,344** |
| Total execution | **377.898 s** |
| GPU peak allocated / reserved | 1,744.383 / 2,044 MiB |

Epoch 1 risk accuracy was 30.83% on dev; epoch 2 reached 42.50%;
minimum critical risk-class recall at selected epoch was only 37.50%.
Quality gates require >=90% main/aggregate accuracy, >=95% critical recall,
>=95% positive binary recall, and zero double misses. Trial did not pass.
The trainer **did not save a releasable checkpoint**.

**Do not compare these raw validation scores as a controlled improvement
versus the previous 900-train/60-dev synthetic pilot** (68.33% risk
accuracy): dataset membership, source-form mix, total validation cases
and training epochs differ. The newer trial establishes a failure,
not an improvement or model ranking.

The selected two-epoch candidate was **not run on the 240-row synthetic
eval set** after selection, because the trial failed the existing gate and
the old trainer discarded the in-memory model on failure. A baseline
(untrained checkpoint) evaluation of that eval split does **not**
constitute a candidate test result. Thus no candidate test accuracy is
claimed. For *future single-trial* diagnostics only, the trainer now has
`--post-selection-synthetic-eval`: it records the synthetic eval once
after the DEV quality gate has been determined, without using it to
select/promote the model. It cannot convert synthetic test into gold.

## B. Previous independent public-source diagnostic — unchanged

Separate CPU TF-IDF + LinearSVC models were trained using **public
source-proposed binary labels** in a source-stratified 70/15/15 split:
prompt injection weak-label internal test macro-F1 98.00%, CLI command
harm weak-label internal test macro-F1 98.53%. They are NOT five-class
`riskType` nor the two production binary heads. See
[BENCHMARK_PUBLIC_PROXY_701515.md](BENCHMARK_PUBLIC_PROXY_701515.md).

Source shift exposes the weakness: prompt-injection macro-F1 on withheld
source slices was **75.74% Mirza / 88.04% Wambosec / 86.15% Neuralchemy /
53.55% deepset (n=76)**. These are exploratory post-hoc source stress
numbers on unreviewed labels, not human gold.

## C. New targeted validation label audit

Priority review folder:
`.training-data/laya/public-security-validation-priority-review-20261027/`.

Created **200 targeted validation cases** for two genuinely independent
human reviewers. **57** of them disagree with their public source's
unverified label according to the already-trained lexical baseline.
The priority method uses VAL only, never TEST, and combines disagreement
then small decision margin, with per-source quotas.

- `blind-review-queue.jsonl` — 200 text cases and IDs, NO source labels,
  model predictions, confidence scores, or assumed role/destination.
- `reviewer-one.blank.jsonl`, `reviewer-two.blank.jsonl` — entirely
  blank independent submission sheets.
- `private-diagnostic-index.jsonl` — original source, weak labels,
  model predictions/margins; must NOT be shared with blind reviewers.
- `audit.json` — counts/coverage, **humanVerified:0**, **gold:0**.

This is a priority queue, not gold; it does not retroactively certify
the validation split or authorize moving validation cases into train.
Annotation should follow
[PUBLIC_SECURITY_REVIEW_HANDOFF.md](PUBLIC_SECURITY_REVIEW_HANDOFF.md)
and may legitimately answer `needs_context`.

## D. Code and release state

New:
`gen/prepare_701515_3head.py`,
`test_prepare_701515_3head.py`,
`test_evaluation_minibatches.py`,
`report_threehead_trial.py`,
`prepare_validation_priority_review.py`,
`test_prepare_validation_priority_review.py`,
`inspect_training_receipt.py`.

Updated `train_and_evaluate.py` to chunk inference on larger validation
batches and to support **opt-in, post-dev-gate, single-trial synthetic
eval** for future runs.

Before any release: independent human-adjudicated, source-family-separated
credential/PII/attack labels, a fresh sealed test, Vietnamese and real
application input-role/destination parity, inference model matching,
and quality/release preflight gates. No model was integrated into the
desktop runtime or promoted.

**Honest outcome:** executed a real 3-head Laya GPU experiment; it failed.
Performed annotation triage of 200 high-value public validation cases;
**none are human-reviewed yet**. More synthetic-only epochs or weak-label
optimizations cannot substitute for this missing evidence.
