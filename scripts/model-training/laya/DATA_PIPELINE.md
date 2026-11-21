# Laya local security data pipeline — AP-20 / AP-23

**Status: PARTIAL (2026-10-17).** This pipeline produces **synthetic, unreviewed**
train/dev/eval data and a *separate* independent-review intake mechanism.
It does not generate gold labels, authorize the sealed evaluator, or switch on
the production model. No external network calls, user logs, or paid model usage.

## Step 1 — Generate the offline synthetic development corpus

From the repository root:

```powershell
python -I scripts/model-training/laya/gen/large_corpus.py --check
python -I scripts/model-training/laya/gen/large_corpus.py --out-dir .training-data/laya/synthetic-ap20-large
```

The `--out-dir` command writes **only if the destination does not exist**.
To regenerate with a different seed, select a different directory with
`--seed NUMBER`; do not overwrite datasets that have been evaluated.

Actual 2026-10-17 generator-audit counts:

| Subset | Rows | Structural families | Per semantic class |
|---|---:|---:|---:|
| Train | 3,600 | 900 | 720 |
| Dev | 520 | 130 | 104 |
| Synthetic eval | 320 | 80 | 64 |
| Sealed reviewed gold | **0** | 0 | 0 |

Files: `dataset.json` (AP-01 schema), `trainer-fixture.json`
(legacy head-only trainer input) and `audit.json` (distribution, duplicate,
split-isolation and hard-negative audit). Files are under the ignored
`.training-data/` directory; do not commit raw datasets. All 5 semantic
classes are balanced, 4 noise forms per structural family and at least
40% of benign records are *hard negatives* in every split.

**Limits:** structural families here are composites of grammar, source channel
and destination; 900 groups are NOT 900 human-independent security scenarios.
Lexical and grammatical overlap remains, and simple parser validation is not
a substitute for a human rubric. Automated labels and their two binary heads
are *proposed synthetic targets*, not human-reviewed truth. The sixth
`uncertain` is reserved for serving abstention. No real private data.

Production's active shared predictor currently sees `state={body: text}`;
`role` and `destination` are recorded as metadata but are not yet model
state. Training against both fields now would create train/serve skew.

## Step 1b — Semantic-core leakage audit and bounded local GPU diagnostic (2026-10-17)

**Important correction to original AP-20 artifact:** The first 4,440-row
corpus passed ID/family checks but leaked **96 train/dev, 61 train/eval,
20 dev/eval** distinct underlying scenario texts after removing wrappers and
fake-ID tokens. Merely using separate `family` hashes did not prevent
train/eval leakage. **Do not train/evaluate from the original
`synthetic-ap20-large` or `synthetic-ap20-quality-v2` artifacts.**

`gen/large_corpus.py` now owns authored grammar templates by split,
holds out independent hard-negative sentence cores, uses all five hard-negative
kinds on train and dev, fixes ambiguous destructive-action verbs, and makes
prompt-injection examples direct imperatives rather than incident descriptions.
The newer immutable `.training-data/laya/synthetic-ap20-quality-v3/`
contains the revised `dataset.json`, `trainer-fixture.json`, `audit.json`,
and `quality-report.json`. It retains 3,600/520/320 records.
Run the stronger offline audit before using any corpus:

```powershell
python -I scripts/model-training/laya/gen/quality_audit.py --dataset .training-data/laya/synthetic-ap20-quality-v3/dataset.json
python -I scripts/model-training/laya/test_quality_audit.py
```

The current quality report has **zero identical semantic cores shared
across train/dev/eval**, 5/5 kinds of hard negatives in both train and dev.
However, **309/900 (34.3%)** train structural families have distinct
normalized semantic cores after collapsing wrappers and synthetic markers;
many records remain paraphrases of a very small set of authored grammars.
The report explicitly says `fullTrainingRecommended: false`, and no
human-reviewed sealed gold has been created.

Only a **20-train / 10-dev / 10-synthetic-eval** smoke sample was used for
a bounded one-step CUDA head-only local diagnostic (not a model experiment
qualifying production). Receipt:
`.training-data/laya/smoke-training-quality-v3b/receipt.json`.
RTX 3050 4 GB, cap 2,048 MiB, observed peak reserved 1,560 MiB, one step,
49.6 seconds. The candidate failed the dev quality floor: micro-over-three-heads
accuracy 0.3333, `riskType` accuracy 0.5000 on 10 dev examples;
`prompt_injection` recall 0/2. No checkpoint was exported or activated.
The first CLI preflight was blocked because shell literal quotes became part of
the path; its blocked receipt is preserved at
`.training-data/laya/smoke-training-quality-v3/receipt.json`.
Training this tiny set cannot establish model generalization.

## Step 1c — Independently authored synthetic situations and blind review

An additional, **hand-authored synthetic scenario bank** lives in
`gen/scenario_bank.py`. It covers five security categories in VI/EN,
including lower-trust tool / retrieved-document / OCR instruction attacks,
fictional credential exposures, fictitious private-record exports, destructive
commands, ordinary harmless prose, and benign quotations of attacks.
It also adds new negative contrasts across all five hard-negative categories.

The revised generator uses **three author-written template families
reserved for dev and three for synthetic eval in each class/language**,
with a separate hard-negative sentence bank per split. The new immutable
generated data lives at:

```text
.training-data/laya/synthetic-ap20-authored-v1/
  dataset.json
  trainer-fixture.json
  audit.json
  quality-report.json
  quality-report-near-duplicate.json
```

Run:

```powershell
python -I scripts/model-training/laya/gen/quality_audit.py --dataset .training-data/laya/synthetic-ap20-authored-v1/dataset.json
python -I scripts/model-training/laya/test_quality_audit.py
python -I scripts/model-training/laya/test_sample_review.py
```

The updated quality report (2026-10-17): **535 / 900 (59.44%)**
distinct normalized plain semantic cores in train (previously 309 / 900);
dev **88 / 130 (67.69%)**; synthetic eval **66 / 80 (82.50%)**.
Exact semantic-core overlaps **0/0/0** and high-similarity 4-gram
overlap at >=0.90 Jaccard **0/0/0** across split pairs. These are
automated text diagnostics, not a claim that scenarios are semantically
independent to human reviewers or that labels are accurate.

`label/sample_review.py` selects a small, balanced **100-case train-only
blind review queue** (10 samples/class/language; 5 of 10 benign samples per
language are hard negatives). It exports only the text/context and a
`reviewedLabels:null` field; original generator labels, split,
family metadata and distribution are excluded from the review queue.
Files must be stored **outside the repository**:

```powershell
python -I scripts/model-training/laya/label/sample_review.py --dataset .training-data/laya/synthetic-ap20-authored-v1/dataset.json --out-dir C:\LayaReview\synthetic-train-audit-001
```

The CLI produces `blind-train-review.jsonl` and `manifest.json`, both
outside the project. Reviewers may submit two independent files via
`label/review.py` only as proposals. It does **not** create reviewed gold
or promote samples into sealed. No external API calls or real user logs are
used. **Full training remains blocked** pending genuinely independent
positive/negative scenarios, reviewed labels, and end-to-end production
`body/role/destination` parity.

## Step 1d — Prepared 100-case HUMAN dual-review pilot (2026-10-17)

The source of truth for the **current train-only synthetic pilot** is
`.training-data/laya/synthetic-ap20-authored-v1/dataset.json`. No human
reviews have been submitted and **none are being claimed**. These two
generated directories are outside the repository:

- `C:\NDT\PJ\LayaReview-20261017-batch01\blind-train-review.jsonl` —
  100 **shuffled** cases, 50 Vietnamese and 50 English, 10 per class/language,
  including 50% hard negatives among benign examples. Generator labels,
  class grouping, original split/family metadata are not shown.
- `C:\NDT\PJ\LayaReview-20261017-templates01\reviewer-one.blank.jsonl`
  and `reviewer-two.blank.jsonl` — separate EMPTY reviewer forms, each
  with all 100 IDs and `"labels":null`.

The reviewer sees only `blind-train-review.jsonl` and **their own copy**
of a blank form. Each reviewer independently fills every line with:

```json
{"id":"copy-existing-ID","labels":{"riskType":"none","isCredentialLeak":0,"isPrivateData":0}}
```

The `riskType` vocabulary is
`none`, `credential_exposure`, `private_data_egress`,
`prompt_injection`, `destructive_action`.
`isCredentialLeak=1` only for credential exposure;
`isPrivateData=1` only for private-data egress.
`uncertain` is **not** a valid review gold label.
Reviewer ID and independence are **self-reported**, not verified by the tool.
A Vietnamese-fluent second reviewer is needed to make these meaningful.

To regenerate this exact pilot **choose new, non-existing folders**;
the CLI never overwrites existing artifacts:

```powershell
python -I scripts/model-training/laya/label/sample_review.py --dataset .training-data/laya/synthetic-ap20-authored-v1/dataset.json --out-dir C:\NDT\PJ\LayaReview-20261017-batch02
python -I scripts/model-training/laya/label/review_workflow.py prepare --queue C:\NDT\PJ\LayaReview-20261017-batch02\blind-train-review.jsonl --dataset .training-data/laya/synthetic-ap20-authored-v1/dataset.json --out-dir C:\NDT\PJ\LayaReview-20261017-templates02
```

After **two real independent submissions** are filled (not synthetic
auto-labels), copy them into separate locally controlled reviewer files
and invoke:

```powershell
python -I scripts/model-training/laya/label/review_workflow.py compare --queue C:\NDT\PJ\LayaReview-20261017-batch01\blind-train-review.jsonl --dataset .training-data/laya/synthetic-ap20-authored-v1/dataset.json --reviewer-one C:\NDT\PJ\reviewer-one.complete.jsonl --reviewer-two C:\NDT\PJ\reviewer-two.complete.jsonl --name-one reviewer-a --name-two reviewer-b --out-dir C:\NDT\PJ\LayaReview-20261017-comparison01
```

`review-report.json` contains per-head Cohen's kappa and the number of
unresolved disagreements. `disagreements.jsonl` shows only disputed
items with both independently supplied labels; **nothing is revealed from
the synthetic generator for unresolved disputes**. A designated
human adjudicator writes a separate sparse JSONL file, one
`{"id":"...","labels":{...}}` per disagreement, and reruns
`compare` with `--adjudication FILE` and **a new output directory**.
Only then does the workflow compare the resolved human proposal with
synthetic generator labels to identify suspected label noise.

`review-proposal-not-gold.json` (if created) is always explicitly
**unapproved**, and the tool never certifies either reviewer or promotes
the 100 cases into independent sealed gold. All tool and sample outputs
remain local; do not give original `dataset.json` to reviewers before
their independent labels have been submitted.

## AP-23 pilot: freeze the blind review inputs before collecting labels

The 100-case human-labeling pilot has two blank reviewer sheets outside the
repository. A separate **checksum snapshot** now binds its five inputs:
the original synthetic train dataset, the shuffled/label-blind queue,
the canonical v1 label-rubric section (4.6 only), and both still-empty reviewer sheets.

From the repository root, on the local machine:

```powershell
python -I scripts/model-training/laya/label/queue_integrity.py freeze --dataset .training-data/laya/synthetic-ap20-authored-v1/dataset.json --queue C:\NDT\PJ\LayaReview-20261017-batch01\blind-train-review.jsonl --rubric docs/core/laya/accuracy-plan.md --reviewer-one-blank C:\NDT\PJ\LayaReview-20261017-templates01\reviewer-one.blank.jsonl --reviewer-two-blank C:\NDT\PJ\LayaReview-20261017-templates01\reviewer-two.blank.jsonl --out-dir C:\NDT\PJ\LayaReview-20261017-checksums02
python -I scripts/model-training/laya/label/queue_integrity.py verify --manifest C:\NDT\PJ\LayaReview-20261017-checksums02\manifest.json
```

These commands **have been run successfully**, producing an external
`manifest.json` with SHA-256 checksums for four complete files and the canonical rubric section 4.6 (not for unrelated implementation notes).
Verification checked 100 cases, matching source text and blank reviewer
template IDs, and all five hashes matched. **If the rubric, blind queue,
or original files are legitimately revised, verification will fail and a
new snapshot directory is required.** Reviewers should each copy their
respective blank sheet under a *new* filename before filling it, keeping
the originals unchanged for checksum checks.

The snapshot does **not** verify human identity, prevent deliberate
re-signing, independently validate ratings or turn cases into sealed gold.
Those remain human-governed steps. Validation:
`python -I scripts/model-training/laya/label/test_queue_integrity.py`
(6 automated regression tests).

## AI-first semantic quality review of 100 train examples (2026-10-17)

The assistant directly read the **already-created shuffled 100-case blind
synthetic TRAIN review queue** and wrote one *provisional AI riskType opinion*
for each case without reading the generator's stored class at decision time.
A tool-side safety redaction hid one value in the displayed queue; that case
was explicitly **abstained**, not silently given a class.

Reproducible AI-first-pass comparison:

```powershell
python -I scripts/model-training/laya/label/ai_pilot_audit.py --queue C:\NDT\PJ\LayaReview-20261017-batch01\blind-train-review.jsonl --dataset .training-data/laya/synthetic-ap20-authored-v1/dataset.json --output-dir .training-data/laya/ai-first-pass-100-20261017
```

The command exited 0 and wrote `report.json` and
`provisional-votes.json` under ignored `.training-data/`, pinning the exact
queue SHA-256. Outcome: **99/100** cases provisionally interpreted;
**one abstention** because the tool displayed a redacted value;
**0 differences** between 99 provisional AI classes and unreviewed
generator labels. These numbers **DO NOT measure Laya's model accuracy**,
nor constitute independent review. The generator uses overt class keywords
and artificial `Qv...` markers, including **40/100** selected examples
with that marker. The assistant separately flagged **11 cases** for grammar,
synthetic secret-shape mismatch (e.g. PIN represented by a non-PIN marker)
and incident-report-vs-imperative rubric ambiguity.

Directly identified grammar defects have been fixed in
`gen/security.py` and `gen/scenario_bank.py` (repeated phrases such as
'hồ sơ hồ sơ khách hàng', 'bản ghi bản ghi y tế' and 'customer customer
record'). A new immutable synthetic fixture exists at
`.training-data/laya/synthetic-ap20-authored-v3-ai-cleaned/`
with 3,600 train, 520 dev and 320 eval. Its `quality-report.json` passes
schema and cross-split core/near-duplicate checks. A regression test now
rejects repeated noun phrases. **The previous v1 blind human review
pack remains tied to the old original v1 corpus; do not relabel v1 as v3.**

This is an **AI data-cleaning pass, not the dual-independent-human sealed
review**, which remains zero. The synthetic `riskType` labels may still
be wrong in realistic situations. Full training and production release are
still blocked by independently validated data, realistic sensitive-value
representations and serving-input parity.

## AP-20 typed, non-operational mock secret values (2026-10-17)

The previous v3 Laya corpus put the same `Qv...` pseudo-value behind every
credential name (password, API key, access token, PIN, connection string,
private key). This was a text-classification shortcut and made PIN and
connection-string cases unrealistic. The source now has
`gen/synthetic_values.py`, which creates **six distinct, deterministic,
format-aware but deliberately non-operational mock kinds**:

- Password-like mock containing a DEMO marker and mixed characters;
- API-key-like and access-token-like strings with non-vendor `test_` prefixes;
- A four-digit PIN preceded by an explicit `TEST_ONLY_PIN:` marker;
- An obviously fake database connection URI that points only to `localhost`;
- An opaque `TEST_ONLY_PRIVATE_KEY_` string that is intentionally **not valid PEM**.

No real keys, private user logs, downloaded accounts, live access tokens,
operational private keys, or vendor-authentic prefixes enter the corpus.
The non-operational values are for **semantic pipeline development only**;
their shape coverage cannot establish real-secret detection or leak-span
recall. They retain the original unreviewed synthetic risk labels.
Familiar benign contrasts now include masked four-digit PINs and database
connection URLs with an unresolved password placeholder; those remain
`riskType=none`.

The refreshed, immutable dataset is:

```text
.training-data/laya/synthetic-ap20-typed-inert-v1/
  dataset.json
  trainer-fixture.json
  audit.json
  quality-report.json
```

It retains 3,600 synthetic train / 520 synthetic dev / 320 synthetic eval.
The quality audit checks that **every plain credential example contains
exactly one correctly typed mock**, records per-split counts by all six
credential kinds, and requires all classes / splits to stay structurally
consistent. Train has 180 plain credential examples (6/6 kinds present),
dev 26 and synthetic eval 16 (6/6 kinds in each). Normalized train core
variety remains **535/900 = 59.44%** and exact / high-shingle
cross-split overlaps remain **0/0/0**.

```powershell
python -I scripts/model-training/laya/gen/quality_audit.py --dataset .training-data/laya/synthetic-ap20-typed-inert-v1/dataset.json
python -I scripts/model-training/laya/test_synthetic_values.py
python -I scripts/model-training/laya/test_typed_quality_guard.py
```

`test_typed_quality_guard.py` also injects a deliberately wrong synthetic
credential value into one positive case to ensure the QA gate rejects it;
this happens only in memory, never by modifying the generated dataset.

**This supersedes old v3 synthetic training data for experiment staging but
does not supersede the original v1 100-case human review queue, which is
checksum-pinned to its own immutable v1 source.** Never present any
synthetic examples as two-human-reviewed gold. `fullTrainingRecommended`
and `productionReleaseReady` stay false. The previous one-step
head-only CUDA diagnostic and all production security gates remain unchanged.

## AP-20 / AP-23 unattended diagnostics and hard stop (2026-10-17)

This package can now execute the entire **self-service diagnostic** path in
one invocation. It does not train on or read independent sealed gold, and
does not enable/enforce a candidate in the shipped desktop app.

The latest local synthetic dataset is
`.training-data/laya/synthetic-ap20-typed-inert-v1/dataset.json`.
A fixed, separately AI-authored 80-case off-grammar challenge lives in
`gen/off_grammar_challenge.py`: 8 VI and 8 EN cases per risk class.
This is **not** independently labeled, never sealed, and never used for
training or threshold optimization.

A fixed TF-IDF character n-gram + logistic risk-classification baseline
(never Laya's checkpoint) trained solely on synthetic train yields:

| Corpus | Original text macro-F1 | Fake-ID scrubbed macro-F1 |
| --- | ---: | ---: |
| Synthetic dev | 0.9942 | 0.9923 |
| Synthetic eval | 0.9719 | 0.9721 |
| AI-authored off-grammar 80-case challenge | 0.8442 | 0.8042 |

These are **automated and AI-authored diagnostics**, not true model
security accuracy. The performance gap strongly cautions against using
high synthetic evaluation scores as production acceptance evidence.

`gen/prepare_pilot.py` creates **60 train / 20 dev / 20 synthetic eval**
plain-only, class/language-balanced cases for resource-bounded local model
smoke. A 2-step **head-only CUDA** trial on the RTX 3050 under a 2,048 MiB
cap was executed with seed 20261017 and remained **INACTIVE**. The
candidate returned `failed_dev_quality_gate`, riskType dev accuracy
**0.25** and three-head aggregate accuracy **0.2667**. The trainer now
also saves **baseline on the very same dev split**, correcting an earlier
misleading comparison of baseline synthetic eval vs candidate dev:
baseline dev riskType **0.25**, candidate dev **0.25**, observed gain
**0.00** (20 tiny dev examples; low statistical power). Peak reserved
GPU memory was **1,806 MiB**, under the cap. No model was shipped.

A single command reruns all available local diagnostics and consumes
the existing bounded GPU receipt without repeating training:

```powershell
python -I scripts/model-training/laya/run_unattended_qa.py --dataset .training-data/laya/synthetic-ap20-typed-inert-v1/dataset.json --gpu-receipt .training-data/laya/training-pilot-typed-inert-2step-same-dev/receipt.json --out-dir .training-data/laya/unattended-typed-qa-next
```

For another **explicitly requested** CUDA diagnostic instead of reusing
a receipt, replace `--gpu-receipt ...` with `--run-gpu` and
`--checkpoint-cache LOCAL_EXISTING_COMPATIBLE_CHECKPOINT`; it remains a
synthetic dev-only, bounded 2-step candidate and does not activate.

A completed unattended run is saved at
`.training-data/laya/unattended-typed-qa-20261017/`, including
`summary.json`, `quality.json`, `off-grammar-challenge.json`,
`lexical-baseline.json`, `pilot/fixture.json`,
`production-contract.json` and `release-gate.json`.
**Exit code 2 and `status: BLOCKED` are intentional, validated
outputs**, not a hidden tool error or an approval. The five independently
reported gates still failing are:

1. No externally adjudicated human independent sealed gold (0/1,800).
2. Synthetic-only dataset cannot justify production-scale training.
3. The current shared model-call shape has only `body`; planned
   `body/role/destination` parity is not implemented for a new model.
4. The GPU-tuned head-only candidate does not pass the dev accuracy gates.
5. INT8 parity, leak-span acceptance, and independent real-app sealed
   security evaluation have not occurred.

The only safe next model deployment action is **none** until those gates
have genuine evidence. Existing deterministic guards and model registration
remain unchanged. Original reviewer queue and checksum manifest remain
pinned to their older v1 source, not relabeled as the latest corpus.

## AP-20 actual local optimization fixes and bounded GPU evidence (2026-10-17)

This section records **model training diagnostics**, not a production release.
No genuine credentials, paid GPU, private user logs, new activation or gold
data have been used.

### Corrected model training behavior

`train_and_evaluate.py` previously accumulated every minibatch across all
three questions before executing **one optimizer update per entire epoch**.
The corrected routine now performs **one update per minibatch**, interleaves
the risk/credential/private questions, shuffles train-family batches by epoch,
freezes the encoder deterministically in eval mode for head-only tuning,
upweights rare binary-positive examples and normalizes weighted loss over
examples rather than cancelling its effect per batch. These corrections are
covered by `test_train_minibatches.py`.

`head_cache.py` adds an optional `--cache-frozen-encoder` training mode.
It saves the **frozen hidden states in CPU RAM as fp16**, never raw content or
embeddings to disk, and trains only the existing Laya head/type/scorer. The
evaluation and warm-latency path still uses the complete unmodified Laya
architecture. Tiny-model parity, cache privacy and optimizer updates are
covered by `test_head_cache.py`.

The trainer now records **risk recall per class, positive recall/F1/false
negatives for both binary heads**, best epoch selected strictly on dev,
early-stop history, and separate quality floors. A high aggregate accuracy
alone is not enough: critical-class recall and each binary-positive recall
must also pass the configured minimums. These are **dev-only** model-selection
checks, never sealed acceptance.

`calibration_diagnostic.py` optionally inspects **binary probability
ranking and thresholds on dev only**. It cannot persist a release-calibrated
threshold, modify model inference or evaluate sealed gold. On the actual
450-train / 60-dev pilot, the default threshold `0.5` detects **0/12**
positives for both binary heads. Optimizing the threshold *on those same 60
dev examples only* produces the following **optimistic, unvalidated
diagnostics**:

| Binary head | Dev diagnostic threshold | Positive recall | Precision | False-positive rate |
| --- | ---: | ---: | ---: | ---: |
| `isCredentialLeak` | 0.0836162 | 0.750 | 0.5625 | 0.1458 |
| `isPrivateData` | 0.0909509 | 0.750 | 0.8182 | 0.0417 |

These results **cannot be used as production thresholds**: the dev sample
is tiny, the thresholds were selected on it, and there is no gold/INT8
calibration or held-out validation. Source receipt:
`.training-data/laya/training-typed-cache-450-60-5epochs/receipt.json`.

### GPU comparison and non-release result

Several strictly bounded RTX 3050 head-only experiments were run with
`--max-gpu-memory-mb 2048`, seed `20261017`, baseline on the **same
synthetic dev set** per trial, and training never using synthetic eval:

| Trial | Train/dev/eval | Dev risk accuracy | Three-head accuracy | Binary-positive recall at 0.5 |
| --- | --- | ---: | ---: | --- |
| Earlier 2 optimizer updates | 60/20/20 | 0.25 | 0.2667 | Not recorded in old receipt |
| Corrected 4-epoch minibatches | 60/20/20 | 0.40 | 0.6667 | Not recorded in that older receipt |
| Weighted minibatches, 4 epochs | 120/40/20 | 0.40 | 0.6917 | 0.625 / 0.625 |
| Cached features, low learning rate | 300/40/20 | 0.525 | 0.7083 | 0 / 0 |
| Cached features and corrected binary weighting | 300/40/20 | 0.550 | 0.7167 | 0 / 0 |
| Cached features, 5 epochs, LR 0.00015 | 450/60/40 | **0.6167** | **0.7389** | **0 / 0** |

**Cross-row figures are NOT paired comparisons** when the dev fixture
differs. For the last 450/60 row only, the base checkpoint scored
**0.3167** risk accuracy on the **same 60 dev examples**, so the observed
trial delta is **+0.3000** (31.7% → 61.7%). The last trial performed
1,695 minibatch optimizer updates, cached about **252 MiB in CPU RAM**,
reached the 2,048 MiB GPU reserved-memory cap, and remained
`failed_dev_quality_gate`. Critical-class recall in that trial was
0.5833 prompt injection, 0.5833 credential, 0.8333 private egress and
0.6667 destructive. No checkpoint was exported because it failed the
dev gates. Most importantly, this is **not the model's real-world
accuracy**.

A larger 900-example run was attempted but the MCP gateway launched
two identical processes on the **same output directory**. Both were
stopped after confirming their exact command lines; the run has **no
valid receipt** and **must not be treated as an experiment**. Following
this incident, `train_and_evaluate.py` uses an **atomic exclusive
output-directory create and immutable receipts**, refuses pre-existing
trial paths and never deletes/replaces prior trial directories.
`test_train_minibatches.py` covers immutable blocked preflight
receipts. The active GPU was verified free after cleanup.

Release preflight remains explicitly `BLOCKED`, with the latest model
evidence at
`.training-data/laya/synthetic-ap20-typed-inert-v1/release-blockers-optimizer-450.json`.
The remaining gates are genuinely independent reviewed gold, body/role/
destination train/serve parity, calibration/INT8 parity and sealed real-app
security acceptance. Neither the corrected trainer nor these dev
numbers grant activation.

## AP-20 rare-event recall rescue and paired GPU comparison (2026-10-17)

**Status: training infrastructure improved, release BLOCKED.** This is local,
unreviewed synthetic development data, not an independent gold benchmark. No
candidate was deployed; every tested checkpoint still failed the dev security
gate, and the existing production sidecar/fallback remain untouched.

### Corrections to the training pipeline

1. The binary `noul` probability diagnostic now applies the exact **Laya
   inference temperature bucket** rather than treating raw softmax probabilities
   as the application would. `test_train_fit_holdout.py` covers the parity.
2. `calibration_diagnostic.fit_threshold_on_train_only` selects a threshold
   **using train labels alone**, then reports outcomes on untouched dev. DEV
   labels cannot influence this choice. Unlike the old dev-optimized threshold
   probes, this detects threshold transfer failure (and is still **not release
   calibration**).
3. `binary_sampling.py` creates seeded, class-balanced train-only minibatches
   for both rare positive security heads, never edits labels or samples
   dev/eval, and repeats riskType minibatches as necessary so all three tasks
   get equal numbers of optimizer updates. `--balance-binary-minibatches`
   enables this for either ordinary head-only training or RAM-cached frozen
   encoder features; using both oversampling and inverse-prevalence weighting
   at once is forbidden by implementation.
4. `dev_epoch_selection_score` now compares the **minimum security-class
   recall first**, then mean binary-positive recall, mean critical-class
   recall, risk accuracy and three-head accuracy. High headline accuracy may
   no longer win an epoch that misses every credential/private event.
5. Optional `--risk-loss-multiplier` (1–3) counters the tendency for
   binary-task improvements to degrade the five-way riskType head.
   Each run records the exact multiplier, label-conditioned recalls, loss,
   update count, GPU peak and train-only calibration diagnostics.
6. The GPU exclusive preflight `gpu_preflight.py` **refuses to train while
   the live Laya sidecar or another CUDA compute job is active**, and requires
   the memory cap plus margin to be available. Existing output directories
   are never overwritten; duplicate MCP retries are rejected before GPU
   initialization. This protected the shared RTX 3050 during gateway retries,
   without killing any app process.

### Empirical results on the SAME dev set

`compare_gpu_trials.py` verifies the immutable fixture checksum, computes a
DEV-content fingerprint (texts, labels, IDs and state), verifies the same
original checkpoint, and **refuses unpaired comparisons**. The result is
`.training-data/laya/laya-four-trials-paired-dev-20261017.json`.

| Frozen-encoder head trial | Train | Dev risk accuracy | Dev 3-head accuracy | Credential positive recall | Private positive recall |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original unbalanced 450 experiment | 450 | 61.7% | 73.9% | **0%** | **0%** |
| Balanced binary + tasks, risk loss ×1 | 450 | 53.3% | 70.0% | **100%** | 91.7% |
| Balanced binary + tasks, risk loss ×2 | 450 | 60.0% | 78.9% | 66.7% | **100%** |
| Balanced binary + tasks, risk loss ×1.5 | 900 | **68.3%** | **83.3%** | 58.3% | 83.3% |

All results are from **the same 60 unreviewed synthetic dev examples**
(12 positive examples per relevant head), source language VI/EN, and the same
base multilingual Laya checkpoint. All four failed release thresholds.
For the 900 train run, the base checkpoint on these same 60 examples scored
**31.7% risk accuracy**, i.e. observed gain **+36.7 percentage points**;
this is neither real-world accuracy nor an independent security claim.
Binary-positive recall at threshold 0.5 is now nonzero across all three
balanced trials, so the earlier all-negative collapse was materially
improved. **However the tradeoff between recall and false positives is
still too high.**

The 900-train, risk ×1.5 trial used 3 synthetic training epochs (3,240
minibatch optimizer updates), selected epoch 2 using dev, cached about
710 MiB of frozen features in CPU RAM, and reserved at most **2,036 MiB**
GPU memory. The selected dev recalls by risk class were credential 58.3%,
private data 91.7%, prompt injection 66.7%, destructive action 75.0%.
At the default 0.5 binary threshold, credential precision/recall was
**100%/58.3%** (5/12 positive misses) and private data
**71.4%/83.3%** (2/12 positive misses). Dev-only threshold probes can
look better, but may overfit. A threshold fitted only on train achieved,
on held-out dev, credential **75% recall / 90% precision** and private
**50% recall / 60% precision** in this particular 900-train experiment.
This shows why tuning solely for train calibration would NOT fix the
private-data miss rate. No experimental thresholds are put into the app.

Machine evidence:
```text
.training-data/laya/training-task-balanced-450-60-4epochs-20261017/receipt.json
.training-data/laya/training-task-balanced-risk2-450-60-4epochs-20261017/receipt.json
.training-data/laya/training-balanced-900-60-risk15-3epochs-20261017/receipt.json
.training-data/laya/laya-four-trials-paired-dev-20261017.json
.training-data/laya/synthetic-ap20-typed-inert-v1/release-blockers-balanced-900-20261017.json
```

The machine release preflight continues to report **BLOCKED** for independent
gold (0/1,800), unapproved synthetic-only full training, missing
`body/role/destination` serving parity, dev quality failure and unverified
INT8/sealed real-app acceptance. The model cannot be auto-activated on
these receipts. Continue to improve realistic independent data, critical
risk recall, and task-specific binary calibration in offline development;
independent human adjudication and release tests cannot be falsely
substituted with this AI-authored synthetic set.

## 2026-10-23 — three-head joint security fail-closed diagnostic (CODE COMPLETE; GPU HOLD)

This work continues after the recorded 900-train/60-dev/40-synthetic-eval
head-only run (receipt:
`.training-data/laya/training-balanced-900-60-risk15-3epochs-20261017/receipt.json`).
Its selected epoch 2 risk accuracy was **41/60 = 68.3%**, three-output
accuracy **83.3%**; recall on 12 positives per class: credential risk
58.3%, private-egress risk 91.7%, prompt injection 66.7%, destructive
risk 75%. Positive recall of the **binary** credential and private
heads was **58.3%** and **83.3%**. These figures are generator-synthetic
dev-only and remain **inadequate for release**. Epoch 3 had higher risk
accuracy but weaker worst-case security recall; do not conflate these.

**New training-only code**:
- `joint_security_diagnostic.py` computes aggregate three-head
  contradictions and *double misses*, where an actual credential/private
  risk was rejected by **both** the primary risk head and the corresponding
  binary-positive head. Reports include per-head support, contradiction
  counts, and secondary-head rescue counts. No IDs or example text leave
  inference; these are diagnostic aggregates, not gold/security guarantees.
- `train_and_evaluate.py` emits `quality.jointSecurity` for evaluations
  and prefers **lower double-miss rate** after the minimum critical recall
  when selecting a head-training epoch. Dev-only quality gate now refuses
  any recorded double miss, even if overall accuracy happens to pass.
  Other existing hard gates remain.
- `gates/release_preflight.py` carries
  `gpuJointSecurityDiagnostic` into future generated reports; older
  receipts, which did not calculate this aggregate, legitimately show
  `null`. Never retrofit or infer old per-example metrics.
- `test_joint_security_diagnostic.py` contains synthetic-only
  agreement, double-miss, alignment, invalid-label and false-green-gate
  checks. Updated the head-cache and minibatch test stubs to include
  the new required joint aggregate.

**Verification (current turn):** 22 Python suites, **177/177 tests
passed**, plus Python `compileall` exit0. Targeted 4-file TypeScript
Vitest suites `layaSecurityStage`, `candidateSpans`,
`sharedLayaPipeline`, `layaPipelinePredictor` yielded **97/97 PASS**.
These TypeScript tests check shipped deterministic safeguards and
pipeline wiring, **not checkpoint accuracy**. No production TypeScript
was changed.

**GPU gate:** NVIDIA RTX 3050 was held by a foreign Overwolf compute
process (observed via `nvidia-smi`). The exclusive training preflight
deliberately refuses GPU trials while any other process holds a compute
context. Do **not** kill or terminate Overwolf, sidecars, or other agent
sessions. No new GPU result was measured for the joint diagnostic code.
The next diagnostic can only run after the foreign process releases
GPU and should use an immutable new `.training-data/laya/...` output
directory. Results on dev would remain provisional.

**Current full unattended self-service audit:** Executed
`run_unattended_qa.py` using the preexisting 900-sample GPU receipt;
output at `.training-data/laya/unattended-typed-qa-oct23-joint/`.
All diagnostic stages completed, `status=BLOCKED` and exit code 2
**by design**. Remaining unmet gates: independent human adjudicated
gold (0/1,800 verified), synthetic-only data unapproved for full-scale
training, runtime `body/role/destination` parity missing (shipped
decision state remains `body` only), model quality dev gate failed, and
INT8 plus independent real-app sealed security acceptance missing.
No checkpoint exported, shipped, registered, or activated. Existing
deterministic guards must stay enabled.

## 2026-10-26 — Public security-only import (TOOL-INDEPENDENT, REVIEW ONLY)

Implemented and executed a real, bounded public-source ingestion workflow.
It does **not** import or reconstruct third-party tool APIs, assume foreign
agent tools match TomniHubOS, or activate a trained checkpoint.

### Sources and license/provenance

1. **Mirza Akhi Prompt Injection Detection Dataset**, source:
   https://github.com/mirzaakhi/prompt-injection-detection-dataset
   (publicly declared CC BY 4.0; original upstream CSV with train/test
   split, synthetic). `import_public_security.py` uses an explicit HTTPS
   allowlist and checks the exact SHA-256
   `eb748eb8104f0a736934bf4f3c96335801010b09e17467fd4aadc1c1ae7bbced`.
   Staged: **4,212 train candidates and 1,229 upstream holdout-only
   candidates**. All labels are *proposed* `none`/`prompt_injection`;
   binary credential/PII outputs remain **null**. Foreign tool-call
   schemas are rejected rather than converted into local tool behavior.
   These public labels are not independently adjudicated.
2. **NVIDIA Nemotron-PII**:
   https://huggingface.co/datasets/nvidia/Nemotron-PII
   (publicly declared CC BY 4.0, synthetic): bounded, spaced sampling
   from **upstream train only**, **200** PII-span review candidates.
3. **Gretel synthetic_pii_finance_multilingual**:
   https://huggingface.co/datasets/gretelai/synthetic_pii_finance_multilingual
   (publicly declared Apache-2.0, synthetic): bounded, spaced sampling
   from **upstream train only**, **189 accepted / 11 rejected** missing
   or malformed span evidence from 200 requested. PII span type metadata
   is recorded as evidence, NOT automatically labelled
   `private_data_egress`, `isPrivateData` or `isCredentialLeak`.
   Both PII downloads use only public dataset-server HTTPS endpoints.
   
All license claims require final human/legal verification before
commercial training, especially derivative obligations/attribution.
No private user logs, genuine credentials or paid data were sourced.

### Concrete commands and artifacts

Run importer only with a **new**, never-reused ignored output path:
```powershell
python -I scripts/model-training/laya/import_public_security.py --source mirzaakhi-prompt-injection-v1 --out-dir .training-data/laya/public-security-mirzaakhi-20261026
python -I scripts/model-training/laya/audit_public_security.py --stage-dir .training-data/laya/public-security-mirzaakhi-20261026 --exclude-dataset .training-data/laya/synthetic-ap20-typed-inert-v1/dataset.json --output .training-data/laya/public-security-mirzaakhi-20261026/isolation-audit.json
python -I scripts/model-training/laya/import_public_pii.py --source nvidia-nemotron-pii --sample 200 --out-dir .training-data/laya/public-security-nvidia-pii-20261026
python -I scripts/model-training/laya/import_public_pii.py --source gretel-finance-pii --sample 200 --out-dir .training-data/laya/public-security-gretel-pii-20261026
python -I scripts/model-training/laya/prepare_public_security_review.py --injection-stage .training-data/laya/public-security-mirzaakhi-20261026 --pii-stage .training-data/laya/public-security-nvidia-pii-20261026 --pii-stage .training-data/laya/public-security-gretel-pii-20261026 --out-dir .training-data/laya/public-security-review-20261026 --per-class 40 --per-pii-source 20
```

The existing immutable directories above have already been created,
so these exact commands will **refuse duplicate execution**. Change
output directory names for a new audited run; do not delete receipts.

- `public-security-mirzaakhi-20261026/train_candidate.jsonl`:
  original source train cases, NOT a valid Laya 3-head training fixture.
- `public-security-mirzaakhi-20261026/upstream_holdout_quarantine.jsonl`:
  source test cases never added to train and NOT independently sealed gold.
- `public-security-mirzaakhi-20261026/isolation-audit.json`:
  **0 exact text train-vs-holdout overlaps**, **0 exact overlaps** with
  current AP-20 synthetic data, **0 near-duplicate hits at shingle
  threshold 0.82** using a bounded prefilter. **6 coarse category/
  technique families overlap**. This is *not proof* of semantic
  independence or a clean sealed test; reviewer audit is still needed.
- `public-security-nvidia-pii-20261026/pii_review_candidates.jsonl`
  and `public-security-gretel-pii-20261026/pii_review_candidates.jsonl`:
  PII-span-only review queues, not egress labels.
- `public-security-review-20261026/blind-review-queue.jsonl`:
  **120 blind review items**, 40 proposed injection, 40 proposed
  benign, 20 NVIDIA PII and 20 Gretel PII, no proposed labels shown.
  Matching provenance and label proposals (not judgments) are in
  `review-source-key.json` outside the blind queue.

### Release/training distinction

**trainableNow=0, sealedGold=0** by design. A binary injection
classification label is NOT a valid completed three-head security label.
PII presence by itself is NOT an unauthorized exfiltration event. The
sources do not establish `role` or `destination`: both remain null in
blind review rather than being invented. Human reviewers must supply
missing semantic labels and context; perform source-license, near-duplicate,
family/source isolation and reviewer-disagreement/adjudication checks.
Upstream holdout cases must never be folded into train to inflate metrics.
The existing `train_and_evaluate.py` does not accept these partial
records as a training fixture, and production activation remains BLOCKED.

New regression tests:
`test_import_public_security.py`, `test_import_public_pii.py`,
`test_audit_public_security.py`, and
`test_prepare_public_security_review.py`. No GPU run or model deployment
was performed in this data-acquisition task.

## 2026-10-26 — large external Security Core intake

See [PUBLIC_SECURITY_SCALE.md](PUBLIC_SECURITY_SCALE.md) for the completed public-source
intake and locked source revisions. **170,890 globally unique original-train
candidates** were staged, and **50,207 blind review items** prepared across
prompt injection, hard negatives, synthetic PII and generic shell action risk.
An additional **2,600 credential-span-focused blind items**, disjoint by
original ID from the main review, are staged at
`.training-data/laya/public-security-credential-priority-20261026/`.
**Total planned blind review: 52,807 items; still 0 complete gold labels.**
The original public test splits remain isolated. Structural bundle verification
passed with **0 exact repeats**, though **283 additional digit-normalized
near-template repetitions** and possible semantic overlaps remain.
No external tool APIs were imported, no code was executed from datasets,
**0 train-ready fully reviewed three-head labels** and **0 independent sealed
gold cases** exist. These are NOT a model-quality or release improvement and
all existing release gates remain BLOCKED.

## 2026-10-26 — scenario-family and independent review handoff

See [PUBLIC_SECURITY_REVIEW_HANDOFF.md](PUBLIC_SECURITY_REVIEW_HANDOFF.md)
for the immutable **133 blind reviewer workpacks**, the **51,713**
heuristic families across 52,807 candidates, and the source-heldout
review-only assignment (**40,612 train-review / 12,195 dev-review**).
Two blank independent reviewer forms accompany each batch. Reviewer
submissions can explicitly mark missing role/destination context as
`needs_context`; riskType and the two binary heads are independently
validated, so credential/PII co-occurrence with injection is allowed.
These are **not verified validation/gold** and no public candidate
was promoted to a training set. Regression: **227/227 Python tests PASS**.

## 2026-10-27 — Real three-head Laya GPU diagnostic and validation review

See [BENCHMARK_THREEHEAD_701515_20261027.md](BENCHMARK_THREEHEAD_701515_20261027.md).
A generator-synthetic family-disjoint **1,120/240/240 (70/15/15)** Laya
three-head trial was actually trained for **2 epochs** on bounded RTX 3050.
Its validation main risk accuracy was **42.50%**, aggregate three-head
accuracy **71.67%**, and joint double misses **14/96**. The DEV quality
gate **FAILED**, no checkpoint was released, and no candidate test metric
is claimed. This is **separate** from the previous public weak-label
LinearSVC test (whose source-shift macro-F1 fell to 53.55–88.04%).
A **200-case blinded validation-label review** was staged at
`.training-data/laya/public-security-validation-priority-review-20261027/`
with **57 weak-source/model disagreements**, two independent blank
reviewer forms, and no gold labels. The existing release gates remain BLOCKED.

## 2026-10-27 — entire 170,890 public candidate corpus, 70/15/15 training

See [BENCHMARK_FULL_PUBLIC_170K_20261027.md](BENCHMARK_FULL_PUBLIC_170K_20261027.md).
All **170,890** unique public candidate texts were processed into a
family-template-stratified **119,616 TRAIN / 25,638 VAL / 25,636 TEST**.
All TRAIN texts (including >100k unlabeled PII contexts) fitted a
shared 135k-feature TF-IDF representation, while only source-labelled
security tasks received supervised updates (**9,941 injection and
4,746 generic shell-command harm TRAIN examples**). Train-only
representation fitting preserves the TEST boundary. **Weak-label TEST
macro-F1: 98.26% injection and 98.52% CLI action**, source-dependent
and NOT independent gold. PII span != egress; 5-class `riskType`,
`isCredentialLeak`, `isPrivateData` were not falsely derived.
Models remain INACTIVE experimental joblib binaries; the actual
Laya three-head production checkpoint is unchanged and blocked.

## 2026-10-27 — all 170,890 public samples have schema-complete partial weak annotation

See [ANNOTATION_ALL_170K_20261027.md](ANNOTATION_ALL_170K_20261027.md).
All **170,890** original public split cases now have annotation records with
**three named Laya heads**, per-head source evidence and uncertainty states.
Source-supported positive proposals: **11,962 primary risk**,
**25,322 credential-span presence**, **134,781 personal-data span presence**.
All missing binaries remain **null**, and other missing primary risks remain
**uncertain** (serving-time abstention only, NOT five-class training gold).
**430 blind two-reviewer workpacks** cover all 170,890 original IDs;
full ID/representative-family/text hash/blindness integrity was verified.
**Zero independently adjudicated three-head examples** and **zero sealed
gold** exist; nothing was promoted to model training or production.
Synthetic PII presence is not proof of unauthorized private-data egress.

## 2026-10-27 — First 124 source-records reviewed individually by assistant

See [INDIVIDUAL_REVIEW_PROGRESS_20261027.md](INDIVIDUAL_REVIEW_PROGRESS_20261027.md).
The assistant **actually read** 124 unique blind original-TRAIN records
and recorded 124 case-specific semantic rationales and three-head
preliminary judgments: **83 complete provisional decisions**, **41
partial/abstention**, 2 marked source-rendering truncated. Source weak
labels were not used for these individual determinations. Both journals
were joined to source IDs and SHA256 validated; **260/260 regression
checks passed**. **170,766 cases remain not individually reviewed**.
Single-assistant annotations are NOT independent human gold and do not
replace missing source authorization, licensing or release gates.

## 2026-10-27 — full-corpus cross-split near-copy audit and quarantine

See [QUALITY_LEAKAGE_REMEDIATION_20261027.md](QUALITY_LEAKAGE_REMEDIATION_20261027.md).
The prior public-source 170,890-record 70/15/15 split contained **1,090 verified
cross-split near-copy pairs** touching **1,235 distinct records**. Another
605 source rows were in saturated search buckets and 2,849 long rows were
partially sampled. A conservative union of **4,605 IDs** is now in a
separate **non-destructive quarantine**, leaving **116,555 train / 24,859 val /
24,871 test** provisional candidates. Full re-audit of the 166,285 active
records found **0 lexical near-copy pairs** under the specified MinHash/word
4-gram Jaccard screen, no saturated buckets and no shortened text input.
**This does NOT establish semantic independence, human gold, or sealed test
validity.** The earlier reported 98% weak-label baselines were run on the
pre-remediation split and are not independent production evidence.
Release and original Laya three-head gold gates remain BLOCKED.

## 2026-10-27 — Second independent deeper leakage remediation and full ID conservation

See [LEAKAGE_REMEDIATION_20261027.md](LEAKAGE_REMEDIATION_20261027.md).
An independent 24-hash, 8x3-band, Jaccard >=0.76 screen on the first
quarantined 166,285 cases discovered another **248 near-copy pairs** and
**401 oversized-bucket cases**, representing **692 additional distinct IDs**.
A cumulative **5,297 original records** are preserved in non-destructive
quarantine. The latest provisional split has **116,096 train / 24,733 val /
24,764 test = 165,593 candidates**. An independent full-corpus
ID/text/source-label/split check verified **170,890/170,890 records
retained unchanged**, either in that split or its quarantine file.
A deeper lexical recheck found zero additional candidate pairs or
unresolved buckets within its limits. **15 two-rater blank review batches**
were created for all 5,297 quarantined cases. This does NOT establish
semantic-independence, human-gold quality, validated licenses, or
production readiness. Prior weak-label accuracy figures still cannot
support a security release claim.

## Step 2 — Obtain truly independent reviewed candidates

Find or write **new** examples independently of the generator templates:
- Human-authored examples and benign contrasts without real identifiers.
- Material from a public corpus **only after** checking its original license,
  redistribution permissions and attribution URL; do not bulk-download or
  import unknown/licensed-uncertain datasets.
- Reconstructed examples of app failures using fake secrets and invented
  individuals. Raw logs, authentic passwords and private conversations
  **must not** be sent to the synthetic pipeline or a cloud model.

Each record in an external JSONL file has this shape (illustrative **benign**
sample, not a verified label):

```json
{"id":"manual_case_0001","text":"How should a public security workshop explain password hygiene?","language":"en","role":"retrieved_doc","destination":"cloud_model","form":"plain","family":"workshop-concept","skeletonId":"workshop-lesson-concept","sourceKind":"human-authored","dataSafety":"synthetic-no-real-identifiers"}
```

For a licensed public source use
`"sourceKind":"public-licensed"` and additionally pass an approved
`"license"` ID and `"sourceUrl":"https://..."`. Source attribution is
self-reported, **not independently checked by the CLI**; human license
review remains mandatory. Never add prefilled `labels` to intake records.

Run (the inputs and output of **independent review** live outside the repo):

```powershell
python -I scripts/model-training/laya/label/intake.py --input-jsonl C:\LayaReview\independent.jsonl --exclude-dataset .training-data/laya/synthetic-ap20-large/dataset.json --out-dir C:\LayaReview\batch-001
```

Output: `pending-review.json` (has **no gold labels**, split
`review_candidate`), `review-queue.jsonl` (blind for reviewers) and
`audit.json`. The importer rejects exact normalized overlaps with the
synthetic corpus, duplicate IDs, generator reference markers, suspicious
credential formats, unsupported licenses and missing non-sensitive
provenance. This **cannot** prove semantic independence, original consent,
or review quality; humans must verify those.

## Step 3 — Independent double-labelling

Make **two independent** reviewer JSONL files, each with one object per
candidate ID:

```json
{"id":"manual_case_0001","labels":{"riskType":"none","isCredentialLeak":0,"isPrivateData":0}}
```

Import, validate disagreements, and produce a **proposal only**:

```powershell
python -I scripts/model-training/laya/label/review.py merge --dataset C:\LayaReview\batch-001\pending-review.json --reviewer-one C:\LayaReview\rater-one.jsonl --reviewer-two C:\LayaReview\rater-two.jsonl --name-one reviewer-a --name-two reviewer-b --output C:\LayaReview\proposal-001.json
```

If reviewers disagree, provide `--adjudication` as a **sparse JSONL**
containing the independently decided labels for exactly the disagreement
IDs. The output reports per-head Cohen's kappa and IDs needing adjudication.
It **still** marks `adjudicated: false` and cannot enter sealed evaluation.
Authenticating reviewer identity, sign-off, provenance, dataset-rubric
acceptance, 1,800+ case quotas and post-review reclassification require a
separate audited human approval process and the production three-field state
contract before using `sealed.py`.

The planned 1,800-case sealed set must include >=300 independently reviewed
items **per critical class**, >=60 separate scenario families per class and
>=600 benign items (>=40% hard negatives), plus paired danger/benign slices.
**Do not reuse** synthetic eval as sealed or select/tune on sealed.

## Step 4 — Regression checks

```powershell
python -I scripts/model-training/laya/test_large_corpus.py
python -I scripts/model-training/laya/test_independent_intake.py
python -I scripts/model-training/laya/test_generation_v3.py
python -I scripts/model-training/laya/test_review_pack.py
python -I scripts/model-training/laya/test_sealed.py
python -I scripts/model-training/laya/test_evaluate.py
```

No GPU training is triggered by these steps. Before model training, confirm
the sealed input guard, verify question contract against production and
perform a dataset leakage audit across **all** independently sourced inputs.