# Laya Security — 170,890 corpus cross-split contamination remediation

**2026-10-27.** Security dataset status: **NOT PRODUCTION READY**, independent
human gold **0**. The earlier public-source binary classifier scores
(98.26% injection macro-F1, 98.52% shell-risk macro-F1 on a nominal
15% test) must be regarded as **potentially optimistic**, not as
sealed independent quality evidence.

## 1. Full-source audit finding

The 170,890-record public source corpus was previously split
119,616 TRAIN / 25,638 VAL / 25,636 TEST. Original pipeline removed
exact and number-normalized template duplicates, but that did not
exclude all high-overlap lexical families across splits.

A new bounded MinHash LSH cross-split audit, followed by actual
4-word-shingle Jaccard verification with threshold 0.82, found:

| Property | Count |
| --- | ---: |
| Distinct original records audited | 170,890 |
| Verified near-copy pairs crossing split boundaries | **1,090** |
| Distinct records involved in verified pairs | **1,235** |
| Of these: TRAIN / VAL / TEST | 665 / 292 / 278 |
| Rows in oversized candidate buckets (not fully assessed) | 605 |
| Long-text rows with shortened fingerprint input (not fully assessed) | 2,849 |
| Distinct union of possible quarantine cases | **4,605** |

These categories overlap (the sum of reason counts is not the number
of distinct original records). Unresolved is **not** a determination
that the text is invalid or a malicious attack; it means the audit
cannot clear it as independent.

Source results:
`.training-data/laya/public-security-nearcopy-leakage-audit-v2-20261027/`

- `audit.json`
- `cross_split_near_copies.jsonl`
- `saturated_unresolved_ids.jsonl`
- `clipped_unresolved_ids.jsonl`

No original text is emitted into the audit report; original records
and their labels remain in the ignored local repository.

## 2. Remediation without erasing original data

From the original immutable 170,890 split, a **new provisional**
partition was built that preserves every original ID either in its
original split or in `quarantine.jsonl`. Quarantine cases are not
destroyed; the other 166,285 cases stay in the same original
train/val/test as before. We did not reassign samples after seeing
test data, preventing a misleading freshly optimized test.

| New provisional partition | Count | % of non-quarantined |
| --- | ---: | ---: |
| TRAIN | **116,555** | 70.0935% |
| VAL | **24,859** | 14.9496% |
| TEST | **24,871** | 14.9569% |
| QUARANTINE | **4,605** | Not eligible for current split |
| TOTAL preserved | **170,890** | |

The final canonical provisional file set is:
`.training-data/laya/public-security-quarantined-provisional-split-v2-20261027/`
containing `train.jsonl`, `val.jsonl`, `test.jsonl`,
`quarantine.jsonl` and `manifest.json`.

**This is not a clean gold test**: earlier model selection/diagnostics
already touched the original test source, and remediation itself uses
cross-split text similarities. Even after lexical deduplication,
remaining paraphrases, common-generation families, licenses,
PII trust boundaries and source-ground-truth errors are not all
independently adjudicated.

## 3. Audit repeated on all non-quarantined cases

A second complete bounded lexical audit on **166,285 records**
reported:

- **0 confirmed cross-split near-copy pairs at the declared Jaccard threshold**
- **0 saturated unresolved candidate rows**
- **0 input rows shortened due to length**
- **12,653 cross-split LSH candidate pairs actually verified**
- **0 human-adjudicated gold cases**

Result:
`.training-data/laya/public-security-nearcopy-recheck-quarantined-v2-20261027/audit.json`.

**Scope of this finding**: no high lexical similarity was found by the
specific 12-signature, 4x3-band MinHash candidate search plus
4-word-Jaccard confirmation. MinHash is approximate; it does NOT
guarantee no paraphrases, broader semantic duplicates or adversarially
reworded content. A more exhaustive family/source audit and human
adjudication are still required before independent benchmark claims.

The safety gate in
`.training-data/laya/public-security-quality-gate-postquarantine-v2-20261027/`
reports `NO_DETECTED_LEXICAL_LEAKAGE_NOT_SEMANTIC_GOLD`,
with `safeForIndependentGoldBenchmark=false` and
`safeForProductionRelease=false`.

## 4. Safety code, constraints, and next work

New code:
- `audit_full170k_near_copies.py`: deterministic 170k-row MinHash
  + actual Jaccard verification, with honest saturation/long-input warnings.
- `gate_full170k_quality.py`: source/partition audit integrity,
  fail-closed gate and advisory quarantine ID list.
- `prepare_leakage_quarantine.py`: preserve all source records across
  provisional splits and a disjoint quarantine.
- Tests `test_audit_full170k_near_copies.py`,
  `test_gate_full170k_quality.py`, and
  `test_prepare_leakage_quarantine.py`.

Updated `train_full_public_170k.py` to require a quality-gate receipt
before running any **new** held-out weak-label benchmark; the original
contaminated split is blocked. These scripts do not release checkpoints.

**Quality bottleneck after this work:** source-specific weak security labels
for 170,890 records are still not the true five-class risk labels plus two
complete binary labels. Only 124 cases have prior single-assistant,
case-by-case preliminary judgments; none are independently verified.
An independent human-reviewed gold test and actual authorization-aware
`body/role/destination` labels are the next necessary gates.

**No production model was trained, replaced, or activated in this remediation.**
