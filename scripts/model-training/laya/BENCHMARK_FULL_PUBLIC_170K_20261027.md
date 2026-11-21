# Laya Security — FULL 170,890 public-candidate 70/15/15 experiment

**2026-10-27 — RUN COMPLETE, artifacts verified, NOT Laya production, NOT human gold.**

**POST-HOC INTEGRITY WARNING:** A subsequent cross-partition near-copy audit
found contaminated train/validation/test copies in the ORIGINAL split used
for the weak-label scores below. The original near-98% metrics remain
historical diagnostic measurements, NOT an independently held-out or
production-quality security benchmark. See
[LEAKAGE_REMEDIATION_20261027.md](LEAKAGE_REMEDIATION_20261027.md).
The remediated partition has NOT been used for new model test scores.

This is the first experimental pipeline to process **ALL 170,890 exact-unique
public security candidate texts**, instead of using only the previous
52,807-record review subset. No sample was discarded for an arbitrary
pilot-size cap. The original external test splits were **not used**.

## 1. Population and partition

| Partition | Original public candidate texts | Role |
| --- | ---: | --- |
| TRAIN | **119,616** (~70%) | Fit shared text representation and supported source-labeled heads |
| VALIDATION | **25,638** (~15%) | Compare and select classifier algorithms |
| TEST | **25,636** (~15%) | Score selected classifiers after validation selection |
| TOTAL | **170,890** | Entire exact-deduplicated original-train public population |

All **170,890** rows were written into one immutable split directory.
**Do not train on all 170,890 simultaneously**: that would leak validation
and test into model training and invalidate the user's 70/15/15 request.
Instead all **119,616 TRAIN texts**, including NVIDIA/Gretel PII source
records, participated in unsupervised shared **TF-IDF vocabulary/IDF fitting**.
One shared train-only 135,000-feature vocabulary was fitted, and each
available partially labelled classification task used it.

Original source totals after exact dedup: Mirza 4,212; deepset 501;
NotInject 94; Wambosec 5,186; Neuralchemy 4,214; NVIDIA 99,649;
Gretel 46,830; CLI action risk 10,204. This is 170,890 unique texts,
not 170,890 human-verified labels.

The split is source-stratified and group-disjoint on normalized text
templates after number/identifier placeholder normalization:
**170,444 suspected text families**. This is NOT independent semantic
near-duplicate validation; some paraphrases and shared generator
structure can remain across partitions. The original public test sets
remain untouched and separate from this experiment.

## 2. Missing labels and partial supervision

The sources only support **source-proposed binary prompt injection** and
**source-proposed destructive shell-command risk** with positive and
negative examples. Public synthetic PII span annotations identify PII
presence but **do not supply authorized/private data egress ground
truth**; they also cannot be converted to credential leak negatives.

| Task | Train labeled | Val labeled | Test labeled | Status |
| --- | ---: | ---: | ---: | --- |
| Prompt injection binary | **9,941** | 2,134 | 2,132 | Original-source weak labels |
| CLI destructive risk binary | **4,746** | 1,001 | 992 | Original-source weak labels, not authorization aware |
| Five-class Laya `riskType` | 0 | 0 | 0 | Insufficient reviewed labels |
| `isCredentialLeak` | 0 | 0 | 0 | Missing full contextual negative/positive labels |
| `isPrivateData` for egress | 0 | 0 | 0 | PII span presence != unauthorized egress |

All other rows **contribute only to training representation**, not
unsupervised pseudo-labeling of the security heads. No absent labels were
replaced with zero, and the original Laya three-head checkpoint was not
fine-tuned/registered from these partial labels. This is a real completed
large-corpus training run, **but of two independent auxiliary classifiers
rather than the real Laya DecisionModel**.

## 3. Algorithms, held-out test benchmark

The shared train-only representation:
`TfidfVectorizer`, word 1-2grams, max 135k features,
`min_df=3`, sublinear TF, float32, ~35.36 s to fit 119,616 texts.

Supervised task heads:
`LinearSVC(C=0.7, class_weight="balanced")` versus
`SGDClassifier(loss="log_loss", alpha=3e-5, class_weight="balanced")`.
Each trained ONLY on the corresponding original-source-labelled TRAIN
subset. Selected by VALIDATION macro-F1 then positive recall, followed
by one TEST evaluation. All reported scores remain **source weak-label
metrics**.

| Metric on correctly partitioned TEST | Prompt injection | CLI action harm |
| --- | ---: | ---: |
| Selected algorithm | **LinearSVC** | **SGD logistic** |
| VAL macro-F1 | 97.20% | 98.63% |
| TEST labelled examples | 2,132 | 992 |
| TEST accuracy | **98.26%** | **98.59%** |
| TEST macro-F1 | **98.26%** | **98.52%** |
| TEST positive precision | 98.34% | 99.33% |
| TEST positive recall | 98.42% | 98.34% |
| False positives | 19 | 4 |
| False negatives | 18 | 10 |

**Important generalization warning:** Post-hoc TEST by source for the
prompt-injection classifier gave macro-F1 **100.00% on Mirza (n=632)**,
**99.32% on Wambosec (n=778)**, **97.43% on Neuralchemy (n=632)**,
but only **84.07% on deepset (n=76)**. NotInject had 14 negative-only
examples; two-class F1 cannot be meaningfully computed on that source
slice. These are same-source weak-label tests, NOT external sealed gold.
The previously performed exploratory leave-one-source-out experiment
had shown F1 as low as 53.55%; see
[BENCHMARK_PUBLIC_PROXY_701515.md](BENCHMARK_PUBLIC_PROXY_701515.md).
No model was re-selected using post-hoc slices.

## 4. Immutable working tree artifacts

Split:
`.training-data/laya/public-security-full170k-grouped-701515-20261027/`
- `train.jsonl` / `val.jsonl` / `test.jsonl`
- `manifest.json` with source and missing-label accounting

Trained models:
`.training-data/laya/public-security-full170k-trained-baselines-20261027/`
- `shared_tfidf.joblib`
- `injection.joblib`
- `action_harm.joblib`
- `benchmark.json` with two-model validation, test confusion matrices

Additional post-hoc source slices:
`.training-data/laya/public-security-full170k-test-source-slices-20261027/source-slice-benchmark.json`

Source/weight integrity audit:
`.training-data/laya/public-security-full170k-verified-20261027/provenance-verified.json`

Scripts:
- `prepare_full_public_170k.py`
- `train_full_public_170k.py`
- `report_full_public_170k_sources.py`
- `verify_full_public_170k.py`
- `test_prepare_full_public_170k.py`
- `test_train_full_public_170k.py`

All experiment outputs are immutable ignored staging and must not be
overwritten. Model binaries are local scikit-learn joblib; do not load
them from untrusted or downloaded paths. No external tool-call schema,
command execution, real credential or real PII exfiltration was used.
Commercial-use license review of every underlying source remains
required before approving these models.

## 5. Real Laya model and acceptance status

**The actual Laya three-head system remains blocked** because the public
170,890-candidate corpus provides neither independent 5-class
`riskType` labels nor complete credential/PII egress judgements.
Its separate previous synthetic 1,120/240/240 three-head GPU
experiment FAILED the development quality gate (risk accuracy 42.5%,
14 double misses), and did not promote any checkpoint; see
[BENCHMARK_THREEHEAD_701515_20261027.md](BENCHMARK_THREEHEAD_701515_20261027.md).

Next: independent human adjudication for co-occurring risk and
credential/private-data egress, group/source-held-out sealed gold
including Vietnamese and application-specific authorization context,
then use masked multi-task losses to genuinely tune the three-head
DecisionModel after passing dev and sealed gates.

**Bottom line:** all 170,890 public candidate texts were processed;
119,616 TRAIN texts were used to learn the shared representation,
and 14,687 source-weak-labelled TRAIN cases supervised two auxiliaries.
No TEST or VAL text was used for fitting. 0 human-gold cases and
0 releasable Laya checkpoints were produced by this bulk pass.
