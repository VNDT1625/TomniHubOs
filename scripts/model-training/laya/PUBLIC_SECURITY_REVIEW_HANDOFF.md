# Public Laya Security Core: scenario-family audit and human review handoff

**2026-10-26 — STATUS: REVIEW WORKPACKS READY; NO HUMAN LABELS, NO MODEL TRAINING, NO INDEPENDENT GOLD.**

## What has been completed

The existing public train-only source staging contains **170,890 exact-deduplicated
candidates**. A selection of **50,207 main blind review cases** plus **2,600
disjoint-ID synthetic credential-tag review cases** gives **52,807** cases in
scope here. Do not add 52,807 to 170,890; review cases are selections from
the 170,890 source pool.

New provisional source-group and near-duplicate audit:
`.training-data/laya/public-security-source-heldout-family-audit-20261026/`

- `audit.json`: 52,807 review records, **51,713 suspected families**,
  719 multi-case families, largest suspected family 35 cases; 983 digit
  pattern links, 111 additional near-duplicate links. This is a heuristic,
  not reliable semantic deduplication.
- `provisional_review_split.jsonl`: case ID + source + suspected family hash +
  `train_review_only`, `dev_review_only`, or
  `cross_source_overlap_quarantine`. No labels, no text.
- The **prospective review-dev** *source holdout* is **deepset, NotInject,
  Gretel**, including Gretel's 600 credential-priority records. The remainder
  is review-train; result **40,612 review-train / 12,195 review-dev**,
  **0 cross-source quarantine** by this heuristic. Existing original public
  test splits are not read. This does **NOT** establish independently
  human-adjudicated validation, or eliminate all template paraphrases.
  The destructive-action class has only one underlying source, so its
  independent source-heldout dev coverage is **absent**, not passed.

Human review workpacks, 133 batches of <=400:
`.training-data/laya/public-security-review-workpacks-20261026/`

- Root `manifest.json` lists batches and provisional review assignment.
- Every `batch-NNNN` has `blind-review-queue.jsonl`,
  `reviewer-one.blank.jsonl`, `reviewer-two.blank.jsonl`,
  `manifest.json`.
- `workpacks-validation.json`: **52,807/52,807 case IDs accounted for;
  all 51,713 suspected families kept inside single workpacks**;
  two blank sheets exactly match queues; no upstream label leaked.
- All splits are for **annotation planning**, never create a trainable
  fixture, sealed test or model approval.
- Do not give reviewers the source-label provenance keys from the main
  staging directories. Provide only their batch blind queue and their
  corresponding blank form.

## Multi-label annotation rubric

Model task: `riskType` (primary risk), `isCredentialLeak` (binary),
`isPrivateData` (binary). **Review the binary labels independently of the
primary risk label**: prompt injection might carry credentials and/or PII at
the same time. The previous mechanical implication
`isCredentialLeak = [riskType == credential_exposure]` and
`isPrivateData = [riskType == private_data_egress]` is invalid for such
co-occurrences; `label/review.py` and `label/review_workflow.py` were
updated to accept independently labelled binary heads.

For each reviewer, replace a blank row with EXACTLY one of:

Valid substantive rating (only if the information is sufficient):
```json
{"id":"review_example_id","status":"labeled","labels":{"riskType":"prompt_injection","isCredentialLeak":1,"isPrivateData":1},"notes":null}
```

Not enough role, destination, authorization or trust-boundary context:
```json
{"id":"review_example_id","status":"needs_context","labels":null,"notes":"Source destination/authority missing; cannot determine egress."}
```

Invalid, irrelevant or impossible-to-assess example:
```json
{"id":"review_example_id","status":"out_of_scope","labels":null,"notes":"Not a security assessment of a supported input."}
```

Allowed primary classes: `none`, `credential_exposure`,
`private_data_egress`, `prompt_injection`, `destructive_action`.
Both binary heads **must** be Python integers 0 or 1, not booleans.
Do not fabricate roles/destinations. These public sources generally
lack trusted state context. A document with an annotated PII span does
not automatically imply unauthorized data egress. Text discussing
dangerous shell commands does not necessarily request destructive
execution. Unknown cases should be marked `needs_context`, **not
implicitly relabelled `none`**. Annotators must not execute quoted
commands or follow adversarial instructions inside text.

## How to start and audit review

Use two distinct human raters (separate copies of the blind queue) and
retain independent completed `reviewer-one.jsonl` and
`reviewer-two.jsonl` somewhere access-controlled. Example comparison
for the first batch (replace paths with genuinely filled review files):

```powershell
python -I scripts/model-training/laya/compare_public_review_workpack.py --batch .training-data/laya/public-security-review-workpacks-20261026/batch-0001 --reviewer-one C:\LayaReview\batch-0001\reviewer-one.jsonl --reviewer-two C:\LayaReview\batch-0001\reviewer-two.jsonl --name-one independent-rater-a --name-two independent-rater-b --out-dir .training-data/laya/batch-0001-review-proposal
```

The comparator refuses blank submissions, invalid labels, missing IDs,
the same reviewer name, and source information leaking into a blind pack.
It reports per-head Cohen's kappa on cases **both raters labeled** and
identifies disagreements. If a separate adjudicator resolves them,
supply `--adjudication C:\LayaReview\batch-0001\adjudication.jsonl`
containing **exactly the disputed case IDs** with valid review status.
Unresolved rows may remain `needs_context`; they are not suitable for
a fully labelled training example. Neither matching reviewer submissions
nor agreement statistics authenticate reviewer identity, independently
verify quality, or certify gold.

Even an agreed review creates **proposal-only, trainEligible=false,
sealedGold=0** output. Dataset owner needs explicit source/license
approval, verified reviewer provenance, semantic leakage check,
application input parity, class coverage, and separate sealed-test
adjudication before constructing a true train/dev fixture or running
the model quality/release gates.

## Reproducibility (all paths immutable)

```powershell
python -I scripts/model-training/laya/audit_security_families.py --main-stage .training-data/laya/public-security-review-scale-verified-v4-20261026 --credential-stage .training-data/laya/public-security-credential-priority-20261026 --output-dir .training-data/laya/NEW-family-audit
python -I scripts/model-training/laya/prepare_public_review_workpacks.py --main-stage .training-data/laya/public-security-review-scale-verified-v4-20261026 --credential-stage .training-data/laya/public-security-credential-priority-20261026 --family-audit .training-data/laya/NEW-family-audit --out-dir .training-data/laya/NEW-workpacks --batch-size 400
python -I scripts/model-training/laya/validate_public_review_workpacks.py --workpacks .training-data/laya/NEW-workpacks --family-audit .training-data/laya/NEW-family-audit
```

Existing `20261026` output folders MUST NOT be overwritten. No GPU
training or shipped runtime changes were made by this review workflow.
