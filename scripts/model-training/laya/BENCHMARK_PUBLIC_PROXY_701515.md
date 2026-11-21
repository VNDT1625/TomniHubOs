# Laya Security — 70/15/15 public-source proxy training benchmark

**Date:** 2026-10-26. **Status:** two independently trained, INACTIVE CPU lexical
security baselines. **NOT the production Laya DecisionModel** and **NOT a
three-head classifier**. All labels in this benchmark are unreviewed public
source proposals, **not independently adjudicated gold**. No checkpoint was
promoted or integrated into TomniHubOS.

**Benchmark integrity caveat (2026-10-27):** Later lexical audits of the
broader public 70/15/15 partition found cross-split near-duplicate leakage.
This report predates those checks and must NOT be cited as human-gold,
source-independent or production model accuracy. These are exploratory
weak-label proxy results only; see
[LEAKAGE_REMEDIATION_20261027.md](LEAKAGE_REMEDIATION_20261027.md).

## 1. Split and label support

Input review pool: 52,807 records selected from 170,890 globally distinct
original-train public candidates. Deterministic suspected-family grouping,
source-stratified 70/15/15 split, split seed
`Laya-upstream-proxy-grouped-split-20261026-v1`.

| Partition | Cases | Approx proportion | Injection-labeled | Action-risk-labeled | Insufficient-label cases |
| --- | ---: | ---: | ---: | ---: | ---: |
| Train | 36,933 | 70% | 9,913 | 3,705 | 23,315 |
| Validation | 7,915 | 15% | 2,125 | 796 | 4,994 |
| Test | 7,916 | 15% | 2,126 | 776 | 5,014 |
| Cross-source suspected-family quarantine | 43 | Excluded | 43 | 0 | 0 |

The three measured partitions total **52,764**; 43 records are
quarantined. Splitting by suspected family prevents the identified
near-duplicate family from crossing train/validation/test, but does not
guarantee all semantic/template overlaps were detected. All rows came from
the original public TRAIN splits; existing original public TEST sets were
not read by the trainer.

**Available weak labels:**
- `injection`: source-proposed benign vs. malicious prompt injection from
  Mirza, Wambosec, Neuralchemy, deepset and NotInject (negative).
- `action_harm`: source-proposed safe vs. high/critical destructive
  shell-command risk from the CLI Command Risk dataset; this is NOT an
  authorization-aware destructive action verdict.
- `isCredentialLeak`, `isPrivateData`, and five-way `riskType`
  require independent contextual adjudication: **not trained/not scored**.
  PII span presence does NOT imply an unauthorized egress event.
  No third-party tool names/calls were imported, and shell commands
  were never executed.

## 2. Algorithms and benchmark procedure

Features: CPU TF-IDF **word unigrams+bigrams**, `min_df=2`, maximum
110,000 vocabulary features, fitted **on TRAIN ONLY**. Algorithms:

1. SGDClassifier(logistic log-loss, class-balanced, L2 alpha=3e-5),
2. LinearSVC(class-balanced, C=0.7).

Algorithms compared **on validation only**; selected by macro-F1, then
positive recall, then lower false-positive rate. The previously separated
test was predicted *after* selection; it was never used to pick an epoch,
hyperparameter or model in the first benchmark. Model binary artifacts are
stored only in ignored experiment folder.

### Validation selection

| Task | SGD log-loss macro-F1 | LinearSVC macro-F1 | Selected |
| --- | ---: | ---: | --- |
| Prompt injection (2,125 examples) | 97.33% | **97.47%** | LinearSVC |
| Shell action harm (796 examples) | 99.34% | **99.48%** | LinearSVC |

### Held-out internal 15% test

| Metric | Prompt injection (N=2,126) | Shell action risk (N=776) |
| --- | ---: | ---: |
| Accuracy | **98.02%** | **98.58%** |
| Macro F1 | **98.00%** | **98.53%** |
| Positive precision | 98.30% | 98.92% |
| Positive recall | 98.13% | 98.71% |
| Balanced accuracy | 98.01% | 98.55% |
| False-positive rate | 2.11% | 1.60% |
| False-negative rate | 1.87% | 1.29% |
| True negatives | 930 | 307 |
| False positives | 20 | 5 |
| False negatives | 22 | 6 |
| True positives | 1,154 | 458 |

**WARNING: near-98% test scores are on same-source public weak labels
and may benefit from shared synthetic patterns. They are NOT Laya's
real-world security accuracy, do not evaluate two production binary heads,
and do not pass production security quality gates.**

## 3. Additional *exploratory* source-shift diagnostic

We additionally retrained **fixed LinearSVC** baselines on the original
TRAIN partition with *one entire source excluded*, then predicted the
excluded source's 15% TEST partition. The LinearSVC architecture had
already been selected using mixed-source validation above: this follow-on
is exploratory, not a fresh pristine sealed experiment.

| Source excluded from training | Test samples | Macro-F1 | Positive recall | False positives | False negatives |
| --- | ---: | ---: | ---: | ---: | ---: |
| Mirza Akhi | 632 | 75.74% | 99.01% | 145 | 3 |
| Wambosec | 772 | 88.04% | 94.47% | 60 | 26 |
| Neuralchemy | 632 | 86.15% | 85.37% | 32 | 54 |
| deepset | 76 | 53.55% | 72.73% | 26 | 9 |

This drop in performance when the generator/source shifts
indicates **material generalization risk**, especially false positives
and prompt-injection false negatives. The deepset n=76 subset is too
small for a stable broad security claim. The action-harm dataset is from
a single CLI command source, so a genuine source-independent destructive
command test was **not possible**.

## 4. Exact paths and reproducibility

In repo `C:\NDT\PJ\TomniHubOS`:

- Split manifest (immutable):
  `.training-data/laya/public-security-proxy-split-701515-20261026/receipt.json`
  and `split.jsonl`. Split SHA256:
  `9184ee2a0bf7bc8bab60667c2ebfdeb353431cde2e564e3888387f935f95d4fc`.
- Models and official weak-label internal benchmark:
  `.training-data/laya/public-security-proxy-benchmark-701515-20261026/`:
  `injection.joblib`, `action_harm.joblib`, `benchmark.json`.
- Exploratory audited source-shift:
  `.training-data/laya/public-security-proxy-source-shift-audited-20261026/source-shift-benchmark.json`.

Commands, always with **new output directory names** and no overwrites:

```powershell
python -I scripts/model-training/laya/split_public_proxy_701515.py --main-stage .training-data/laya/public-security-review-scale-verified-v4-20261026 --credential-stage .training-data/laya/public-security-credential-priority-20261026 --family-audit .training-data/laya/public-security-source-heldout-family-audit-20261026 --out-dir .training-data/laya/NEW-proxy-split
python -I scripts/model-training/laya/train_public_proxy_benchmark.py --split-dir .training-data/laya/NEW-proxy-split --main-stage .training-data/laya/public-security-review-scale-verified-v4-20261026 --credential-stage .training-data/laya/public-security-credential-priority-20261026 --out-dir .training-data/laya/NEW-proxy-run
python -I scripts/model-training/laya/diagnose_public_proxy_source_shift.py --split-dir .training-data/laya/NEW-proxy-split --main-stage .training-data/laya/public-security-review-scale-verified-v4-20261026 --credential-stage .training-data/laya/public-security-credential-priority-20261026 --out-dir .training-data/laya/NEW-shift-run
```

Scikit-learn .joblib files should be opened only inside trusted environments;
loading pickle/joblib from untrusted sources can execute arbitrary code.
No private user logs, real credentials, runtime tools or actual data exfiltration
was used to train these lexical probes.

## 5. Next acceptance gates

1. Independently label `riskType`, `isCredentialLeak`,
   `isPrivateData`, including missing-context/abstention and co-occurrence.
   Verify source licenses and human reviewer identities.
2. Create genuinely source- and family-separated **human-adjudicated**
   validation and sealed test with Vietnamese/English, hard negatives,
   destructive-action and credential/PII egress semantics; do not
   choose thresholds using this test.
3. Only then fine-tune the **actual Laya three-head DecisionModel**,
   evaluate real-app runtime input contract/INT8/GPU gates and promote
   through existing deployment process after quality gates pass.

**Outcome:** The requested 70/15/15 split and experimental
CPU baseline training/benchmark were completed. Full Laya model
training is **not possible to validate responsibly** on the current
partial labels; no production model or security guard was changed.
