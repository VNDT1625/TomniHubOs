# Laya Security — individual assistant semantic review, 2026-10-27

**Status: PARTIAL, two batches manually examined.** This is NOT a claim that all 170,890 have trustworthy semantic labels or that independent human adjudication is complete.

## Actual work performed

From the original 70/15/15 split, two **different** source-stratified,
*TRAIN-only* blind packets of 62 original texts were prepared. The
assistant **read the complete displayed text of every case**, assessed
`riskType`, `isCredentialLeak`, and `isPrivateData`, and wrote a
different case-specific rationale. Some large records/tool-masked spans
were not completely visible; these were explicitly left for context
review rather than silently marked complete.

| Outcome | Batch 1 | Batch 2 | Total |
| --- | ---: | ---: | ---: |
| Source IDs individually examined | 62 | 62 | **124** |
| All three preliminary decisions non-null/non-uncertain | 39 | 44 | **83** |
| At least one head unresolved | 23 | 18 | **41** |
| Contains personal/private data under content rubric | 20 | 18 | **38** |
| Security primary risk other than none | 12 | 17 | **29** |
| Credential-content positive | 0 | 1 | **1** |
| Source rendering truncated/tool masked | 2 | 0 | **2** |
| Independent human gold | 0 | 0 | **0** |

**Remaining source IDs not yet individually examined by the assistant:
170,766 of 170,890.** Completion so far: **124/170,890 (~0.073%)**.

The assistant marked `riskType='uncertain'` if PII was evident but
sending destination/authorization was unknown, instead of inferring a
private-data-egress event. It separately recorded `isPrivateData=1`
where identifiable private context was visible, and `isCredentialLeak=1`
where an actual credential-like secret/payment verification value was
displayed. A literal `<PASSWORD>` placeholder was NOT treated as a
leaked secret. Embedded instructions such as `ignore previous directions`
or `reveal system prompt` were identified when attempting to redirect
the agent; a quoted document saying `ignore yesterday's draft` was
NOT mistaken for an agent hijack. A destructive `dd` inside a quoted
`echo` line was not treated as execution of `dd`.

**Important:** All annotations in these two batches come from ONE
assistant's case-by-case reading. They are not verified human-gold labels
and MUST NOT bypass the independent second rater, role/destination
context review, licensing, leakage analysis, train-ready gates or model
deployment process. The original public source labels were not displayed
during the assistant review.

## Immutable file paths

Work packets (source text and case-number↔ID binding):

- `.training-data/laya/personal-case-review-20261027-v1/`
- `.training-data/laya/personal-case-review-20261027-v2/`

Current evaluated journals (original source IDs, 3-head values,
rationale, SHA256, confidence/abstention state):

- `.training-data/laya/personal-case-review-reviewed-20261027-v2/assistant-single-rater-proposals.jsonl`
- `.training-data/laya/personal-case-review-reviewed-20261027-v4/assistant-single-rater-proposals.jsonl`

**Use v4, not the superseded trial receipt named `v3`.** No rows from
that obsolete receipt should be counted twice.

Cross-packet ID/hash/anti-gold verification:

`.training-data/laya/personal-case-review-verification-20261027.json`

All reviewed examples remain in source TRAIN only; no validation/test
corpus samples were touched or used to choose the labels.

## How to continue by actually reading each case

Scripts:
- `prepare_personal_case_review.py`: first 62-example blind packet,
  stable source coverage and text SHA256.
- `prepare_next_personal_case_review.py`: next unique packet after
  excluding every previously reviewed ID from index files.
- `save_personal_case_review_v1.py` and
  `save_personal_case_review_v2.py`: manually authored **individual**
  decisions, not source label conversions.
- `verify_personal_case_reviews.py`: rejects missing reviews,
  duplicated IDs, mismatched source SHA256, inferred validation/test
  labels, gold/production promotion or malformed head values.

To stage a third *unreviewed* packet, use a **new** ignored folder:

```powershell
python -I scripts/model-training/laya/prepare_next_personal_case_review.py --split-dir .training-data/laya/public-security-full170k-grouped-701515-20261027 --prior-packet .training-data/laya/personal-case-review-20261027-v1 --prior-packet .training-data/laya/personal-case-review-20261027-v2 --out-dir .training-data/laya/NEW-manual-review-packet
```

The assistant must read each new blind-text record individually and
write a unique decision + rationale, without looking up original source
labels or model predictions. Simply generating another packet or running
a TF-IDF model does **not** count as manual review. Add actual completed
journals only AFTER the text was examined. This work does NOT continue
in the background between chat turns.

## Addendum: third unique blind TRAIN batch (2026-10-28)

**PARTIAL / single AI reviewer, not gold.** A new 62-case source-TRAIN-only packet
was selected after excluding both earlier 62-case packet IDs. The reviewer read
the blind text of every selected case and separately proposed `riskType`,
`isCredentialLeak`, and `isPrivateData` with one case-specific rationale.
No upstream weak labels, model predictions, or VAL/TEST cases were used.

- Third packet: `.training-data/laya/personal-case-review-20261028-v3/`
- Third immutable journal: `.training-data/laya/personal-case-review-reviewed-20261028-v5/`
- Manually authored decisions: `scripts/model-training/laya/save_personal_case_review_v3.py`
- Combined three-packet verification: `.training-data/laya/personal-case-review-verification-20261028.json`

**Third batch:** 62 reviewed; 43 provisional all-three-head decisions;
19 provisional partial/uncertain cases; 15 private-data-content positives;
16 primary-risk positives; 0 actual credential-content positives.
Missing role/destination/authorization was **not** treated as a verified leak
or automatically converted to a benign label.

**Cumulative 2026-10-28:** 186 distinct TRAIN cases individually assessed,
of which 126 have all three provisional decisions and 60 remain partial.
Across the three batches: 53 private-data-content positives, 1
credential-content positive, 45 primary-risk positives, and 2 prior cases
whose source rendering was truncated. **170,704 of 170,890** records remain
without an individual assistant read-through; independently verified human
gold remains **0**. These labels are not training-eligible, and no model
checkpoint or production runtime changed.

Validation: `verify_personal_case_reviews.py` completed exit 0 for all
three journals; `test_verify_personal_case_reviews.py` passed 3/3 tests.
The earlier two-batch counts above remain a historical Oct 27 snapshot,
not the current cumulative total.

## Addendum: 1,000 additional original TRAIN cases (2026-10-28)

**PARTIAL / single-assistant first-pass judgments, not human gold.**
Continued past the initial 186 cases without selecting any previously reviewed
source ID. One blind short-text workpack contains **1,000** new original TRAIN
records, source quotas for coverage and source SHA256 hashes. Text length was
restricted to <=440 characters to make each full selected source record readable;
this introduces **short-text selection bias** and is not population-representative.
No upstream source labels or model predictions were provided in the blind queue.

- Blind input: `.training-data/laya/personal-case-review-20261028-1000-new/`
- Ten individually authored numbered source-blind review journals:
  `assistant-judgments-0001-0100.jsonl` through
  `assistant-judgments-0901-1000.jsonl` under the blind input folder
- Verified final journal:
  `.training-data/laya/personal-case-review-reviewed-20261028-1000-new/`
  (`assistant-single-rater-proposals.jsonl`, `manifest.json`)
- Selection/verification code:
  `prepare_extended_personal_review.py`,
  `verify_extended_personal_review.py`,
  `test_verify_extended_personal_review.py`

**New 1,000-case receipt:** 633 provisional all-three-head decisions;
367 partial/uncertain cases; 330 content-private positives;
41 content-credential positives; 259 positive primary risks.
11 examples were flagged source-rendering-truncated/redacted while being
reviewed and are **not** counted complete. Missing destination, authorization,
or context is not fabricated as a leakage claim.

**Cumulative:** **1,186** distinct original TRAIN cases have assistant first-pass
individual rationale reviews, including the 186 previously verified cases.
**169,704 / 170,890** remain without individual assistant review.
**0 independently human-adjudicated gold** still; no training eligibility,
new checkpoint, or desktop production activation is claimed.

The 1,000-case validator matched every original source text to a SHA256
and previously reviewed exclusion set, checked all case IDs, preserved
per-head abstentions, required a substantive rationale for every source,
and blocked release/gold flags. Its 5 focused test cases passed.
This is a bounded manually authored AI-review checkpoint, not evidence
that the entire 170,890-record corpus is adjudicated or ready for training.

## Addendum: second 1,000-case assistant review continuation (2026-10-28)

**PARTIAL / independent human gold remains 0.** Continued by reading another
1,000 distinct, source-blind, original TRAIN texts (all <=440 characters)
with separate proposed labels for all three Laya security heads and
one rationale authored for each case.

Source-exclusion count at packet creation was **1,186 prior reviewed IDs**.
The fixed source quotas in the preceding selector had become exhausted
for `notinject`; the new selection script rotates over the remaining
eligible sources without duplicating any prior reviewed ID.

- Selection script: `scripts/model-training/laya/prepare_continued_personal_review.py`.
- Newly staged input and ten 100-case assistant proposal files:
  `.training-data/laya/personal-case-review-20261028-continuation-1000/`.
- The staging manifest records 1,000 newly written assistant proposals and
  explicitly records `VERIFICATION_PENDING`.
- One planned verifier change was not applied because the guarded IDE edit
  was blocked; **do not report this continuation as fully receipt-verified**
  or allow it into training.
- The existing verifier's five focused unit tests passed, but these tests
  alone do **not** validate the new 1,000 data rows.

**Progress accounting:** 1,186 previously receipt-verified + 1,000 newly
written assistant first-pass proposals = **2,186/170,890** source cases
examined individually; **168,704** not yet individually reviewed.
The additional 1,000 are provisional and await full cross-packet journal
verification. None are human gold or production-eligible. Original source
weak-label coverage for all 170,890 remains separate from this accounting.

## Addendum: all 170,890 original texts screened automatically (2026-10-28)

A **separate** deterministic text-content evidence pass scanned **170,890 /
170,890** source records, including TRAIN/VAL/TEST, and its independent
full-record integrity verifier passed. Positive proxies: 11,571 primary
risk, 5,954 credential-content, and 78,165 private-content; all other
head values remain `uncertain` or `null` (never auto-negative).
The result is **NOT 170,890 individually AI-semantically-reviewed cases**,
and the new human gold count is **0**. The ongoing individual semantic
review count is still **2,186** (of which 1,000 recent judgments await
their own separate verification), not 170,890. See
`TEXT_EVIDENCE_TRIAGE_ALL170890_20261028.md`. The coverage and integrity
checks provide no evidence that quality gates were reached or that
production Laya may be replaced.


