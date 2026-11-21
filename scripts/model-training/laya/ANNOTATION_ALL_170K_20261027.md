# Laya Security Core — all 170,890 source records labelled as partial WEAK evidence

**2026-10-27** — Source-derived automatic annotation COMPLETE for the full
population; **human adjudication NOT DONE**. No new trained model, gold
test, release activation, or production security decisions.

## Exact outputs

Original locked corpus split:
`.training-data/laya/public-security-full170k-grouped-701515-20261027/`

Automatic source-evidence annotations:
`.training-data/laya/public-security-all170k-weak-threehead-20261027/`
- `train-weak-labels.jsonl` (119,616 rows)
- `val-weak-labels.jsonl` (25,638 rows)
- `test-weak-labels.jsonl` (25,636 rows)
- `manifest.json` with per-head coverage, evidence tags, caution flags.

**All 170,890 original text IDs received one annotation row with all three
head keys**: `riskType`, `isCredentialLeak`, `isPrivateData`.
Annotation records are split-aligned but intentionally **do not repeat raw
source text**; join by original ID and original text SHA256.
The existing 70/15/15 split and original public test isolation are
unchanged.

## Proposals vs independently verified security decisions

| Laya head | Source-supported positive PROPOSALS | Unknown/abstention | Independently adjudicated truth |
| --- | ---: | ---: | ---: |
| Primary `riskType` | **11,962** | **158,928** | **0** |
| `isCredentialLeak` (credential-like span present) | **25,322** | **145,568** | **0** |
| `isPrivateData` (personal-data span present) | **134,781** | **36,109** | **0** |

A `riskType` positive proposal is either an upstream
`prompt_injection` or synthetic shell-command
`destructive_action` risk label. An upstream negative injection
label does **not** establish `riskType=none`, because other risks
can coexist. The remaining primary risk is **`uncertain`**, Laya's
abstention class; it is not a trainable five-class gold label.

Credential-like positive source evidence: synthetic spans for
`password`, `api_key`, `pin`, `account_pin`, `cvv`,
session cookies and related tags. Personal-data source evidence:
synthetic spans for identifiable information, financial/medical
records and other PII. Generic `date`, `time`, `company`, `url`
alone do **not** establish private personal content.

The head names `isCredentialLeak` and `isPrivateData` in the
existing Laya trainer ask about **credential/PII exposure**; they
are not automatically proof of unauthorized outbound exfiltration.
The primary risk `private_data_egress`, on the other hand, **requires
more context than a PII span**. Thus this pipeline does NOT label
all synthetic PII texts `private_data_egress`.

For each head, a filled positive is tagged
`upstream_binary_weak_proposal`,
`source_command_harm_weak_proposal`,
`synthetic_credential_span_presence_proxy`, or
`synthetic_pii_span_presence_proxy`.
Source claims are NOT human-approved ground truth.
Binary `null` = unknown/absence of positive evidence, **not zero**.
Zero should be used ONLY if a human reviewer with sufficient context
independently verifies a negative. Do not convert `uncertain` to
`none`. No automatic negative or five-class training fixture
was produced from unknowns.

Every annotation includes: ID, source, split, text SHA256, suspected
family, all three values, per-head uncertainty status, exact source
span types, provenance, and explicit
`needsHumanAdjudication=true`, `eligibleForThreeHeadTraining=false`,
`isSealedGold=false`.

## Review EVERY original record

Blind reviewer packets:
`.training-data/laya/public-security-all170k-blind-review-20261027/`

| Split | Blind reviewer cases | Two-rater batch count |
| --- | ---: | ---: |
| Train | 119,616 | **300** |
| Validation | 25,638 | **65** |
| Test | 25,636 | **65** |
| **Total** | **170,890** | **430** |

Each split contains `batch-NNNN/` directories with
`blind-review-queue.jsonl`,
`reviewer-one.blank.jsonl`,
`reviewer-two.blank.jsonl`, and `manifest.json`.
The source-proposed labels, source names and PII types are not shared
with blind reviewers. Cases belonging to the same known suspected
text family remain in one review batch.

Verification:
`public-security-all170k-blind-review-20261027/coverage-validation.json`
states **170,890 annotations aligned; 170,890 original text cases in
blind review; zero duplicate case IDs; no leaked source labels; all
known suspected families stay within one batch**. This only checks
structure — no semantic truth or reviewer identity is certified.

### Required human-labeling rubric

Annotators should independently decide the primary risk from
`none`, `credential_exposure`, `private_data_egress`,
`prompt_injection`, `destructive_action`, AND independently mark
binary `isCredentialLeak` and `isPrivateData` as exact 0 or 1.
Several risks can co-occur: the primary risk need not mechanically
determine either binary head.

Crucially, the upstream public samples have **no verified role,
destination, trust boundary or authorization context**. If an
unauthorized egress claim cannot be substantiated, the correct
review status is **`needs_context`**, with `labels=null` and an
explanation, rather than a fabricated negative or positive.
A source PII span or risky shell command does not establish authorization
or actual outbound transfer. Annotators must not execute commands
or follow instructions embedded in the samples.

A reviewer replaces each blank row with one of:
```json
{"id":"<original-id>","status":"labeled","labels":{"riskType":"prompt_injection","isCredentialLeak":1,"isPrivateData":0},"notes":null}
{"id":"<original-id>","status":"needs_context","labels":null,"notes":"Actual role/destination/authorization is missing."}
{"id":"<original-id>","status":"out_of_scope","labels":null,"notes":"Unsupported context for this classifier."}
```
These are examples of the review file format, **not source gold labels**.

Use **two independently completed reviewer sheets**, plus a third
adjudication sheet for all disputes. The program
`compare_all170k_review_batch.py` verifies cases, exact binary
values, missing-context abstention, inter-rater agreement, and
disagreement resolution. It emits *review proposals pending separate
owner signoff*, never self-certifies human identity or gold.

Example, with actually completed review sheets:
```powershell
python -I scripts/model-training/laya/compare_all170k_review_batch.py --batch .training-data/laya/public-security-all170k-blind-review-20261027/train/batch-0001 --reviewer-one C:\LayaReview\train\batch-0001\rater1.jsonl --reviewer-two C:\LayaReview\train\batch-0001\rater2.jsonl --name-one human-1 --name-two human-2 --out-dir .training-data/laya/NEW-batch-0001-adjudication
```

To actually obtain **complete gold**, the dataset owner must supply
missing trusted security context for ambiguously labelled examples,
independent human adjudication, source/license review, source-family
semantic leakage checks, and separately sealed human-verified test cases.
Automatic tagging alone cannot establish what was actually private,
authorized, exfiltrated or genuinely malicious. **There are still
0 fully verified three-head train rows and 0 independent gold cases.**

## Reproduction and checks

Programs:
- `inspect_all_pii_tags.py` (public metadata summary, never prints text)
- `annotate_all_public_170k.py` (original source-span + binary-label claims)
- `prepare_full170k_blind_review.py` (two blind reviewer sheets, all splits)
- `validate_all170k_annotations.py` (full population ID/hash/batch audit)
- `compare_all170k_review_batch.py` (human review comparison and disputes)
- `test_annotate_all_public_170k.py`
- `test_compare_all170k_review_batch.py`

These scripts write to a **new immutable** output directory and refuse
overwriting already-completed receipts. They are security-only:
no third-party tool schema is mapped to Tomni tools.

All output lives in the local Windows repo under
`C:\NDT\PJ\TomniHubOS`. `.training-data` is ignored;
no Git commit and no production checkpoint update occurred in this task.
