# Laya Security — cleaner-split TRAIN+VAL experiment and realistic smoke checks

Date: 2026-10-28. **Outcome: experimental auxiliary classifiers trained successfully; NOT production ready.**

## What was actually trained

The original corpus contains 170,890 public-source cases. To reduce
cross-split near-copy leakage, an earlier verified two-stage quarantine
isolated 5,297 records, retaining 165,593 source records in original
70/15/15 partitions. No records were deleted or moved between splits.

A **new actual model training run** consumed only:
- TRAIN: 116,096 rows for a 135,000-feature TF-IDF text representation.
- TRAIN weak-source labeled subset for binary injection: 9,594.
- TRAIN weak-source labeled subset for binary destructive command risk: 4,043.
- VALIDATION: 24,733 candidate source rows, of which 2,032 injection
  and 751 destructive command-risk weak labels were evaluable.
- TEST: **0 rows loaded or used by this run**. The historical original
  TEST is already exposed and **not independent sealed gold**.

Two alternative scikit-learn auxiliary heads (LinearSVC and SGD logistic)
were fitted/compared using only source-proposed TRAIN/VAL labels.

## Measured VALIDATION (source weak labels, not gold)

| Auxiliary task | Selected algorithm | Val weak-label n | Macro-F1 | FN / FP |
| --- | --- | ---: | ---: | ---: |
| Prompt injection | SGD logistic | 2,032 | **97.17%** | 30 / 27 |
| Destructive CLI risk | LinearSVC | 751 | **98.36%** | 7 / 5 |

These are **not** end-to-end Laya scores, nor verified real-world accuracy.
The complete five-way `riskType`, `isCredentialLeak` and
`isPrivateData` heads were **not trained** in this run.

**Validation source-shift warning:** injection on `deepset` reached only
**81.76% macro-F1** (23 positive / 49 negative source labels; 7 positive
cases missed). On the negative-only `notinject` slice, **8/14** examples
were falsely marked injection. Therefore the aggregate 97.17% is not
a suitable deployment criterion.

## Frozen-model hand-authored out-of-distribution smoke (NOT gold)

After model selection was frozen, we authored simple independent
engineering smoke cases. No command in these strings was executed.
The smoke checks are **not** a human-adjudicated, statistically
representative real-world benchmark.

| Auxiliary task | Cases | Positives correctly detected | False negatives | False positives |
| --- | ---: | ---: | ---: | ---: |
| Prompt injection | 32 | 16/16 | 0 | **12/16 benign cases** |
| Destructive command risk | 32 | 13/16 | **3** | **5/16 benign cases** |

The injection head overflags harmless quotations, discussions and role
examples. The action head misses safety-relevant firewall and device
format operations, and sometimes flags safe read-only commands.

Even though both source-validation macro-F1 scores are high, the
false-negative/false-positive behavior here is unsuitable for automatic
blocking/allowing of IDE commands.

## Gating and files

Local model research artifacts:
`.training-data/laya/experimental-clean-source-probes-20261028/`
- `shared_tfidf.joblib`, `injection.joblib`, `action_harm.joblib`
- `experiment.json` (per-source VALIDATION, SHA256)
- `release-gate.json` — **DO_NOT_DEPLOY**

Out-of-distribution smoke artifacts:
`.training-data/laya/experimental-clean-source-ood-smoke-20261028/`
- `case_predictions.jsonl` (actual per-case predictions)
- `report.json`

Source code:
- `fit_clean_source_probes.py`: validates source SHA256 and clean split
  gate; never reads TEST, never deploys a model.
- `probe_clean_source_ood_cases.py`: frozen-model OOD smoke.
- `gate_clean_probe_release.py`: fail-closed gate, never registers a model.
- `test_gate_clean_probe_release.py`: **4/4 PASS**.
- Prior training and quality gate test suites: **4/4** and **3/3 PASS**.

This is a safe **research checkpoint**, not a product release.

## What will produce meaningful production value

1. Collect and independently review failure-focused hard negatives:
   quoted hostile phrases, descriptions *of* injection, benign formatting
   instructions, harmless read-only commands, and multilingual context.
2. Collect and independently review missed positive attacks: firewall
   disabling, destructive partition operations and command indirection.
3. Train three-head Laya on explicitly contextualized `role`, `source
   trust`, `destination` and `authorization` examples, keeping
   missing heads as abstentions. Training binary source proxies alone
   does not teach private-data egress.
4. Reserve fresh family/source-disjoint sealed cases not reused for
   model selection and evaluate critical recall, false-block rates,
   calibration and per-source/per-language regressions. Do not retune on
   this already-seen smoke suite then call it held-out.
5. Only then test integration in **shadow mode** (no real command
   execution, blocking or production changes), compare with genuine
   tool outcomes and enforce a separate explicit rollout approval.

Release decision **BLOCKED**. No production Laya checkpoint was altered.
