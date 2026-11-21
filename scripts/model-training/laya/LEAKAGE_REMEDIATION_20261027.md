# Laya Security — two-stage near-copy remediation (2026-10-27)

**Status: lexical leakage screened, but NOT independently verified GOLD.
No production training or checkpoint promotion.**

## Evidence and population

The previous source-proposed TEST macro-F1 around 98% cannot be
presented as an independent security benchmark. The first audit of
the complete 170,890 records confirmed **1,090** cross-partition
near-copy pairs, 1,235 involved IDs, and unresolved 605 oversized-bucket
and 2,849 long-text cases. **4,605 unique cases** were separated into
a retained quarantine file without deletion.

An independent, stronger 24-signature / eight 3-hash band MinHash
audit of the remaining 166,285 texts at verified word-fourgram Jaccard
>=0.76 found **248 additional cross-partition pairs**, involving 292
IDs plus 401 oversized-bucket records. **692 more unique cases** were
quarantined.

| Original partition | Retained after two passes | Quarantined |
| --- | ---: | ---: |
| Train | 116,096 | 3,520 |
| Validation | 24,733 | 905 |
| Test | 24,764 | 872 |
| **Total** | **165,593** | **5,297** |

A repeat of the stronger lexical audit on the surviving 165,593 records
found **zero detected cross-partition near-copy pairs**, zero
oversized-bucket rows and zero clipped rows at that method and
threshold. It **does not prove zero semantic leakage**.

The conservation verifier independently confirmed that every one of
the original 170,890 IDs, raw texts, source labels, source identifiers,
original split assignments and family fields was preserved exactly
once, either in the retained original partition or in quarantine.
None were deleted and no validation/test row was moved into train.

## Local immutable outputs

Repo root: C:\NDT\PJ\TomniHubOS

- Full original initial near-copy audit:
  .training-data/laya/public-security-nearcopy-leakage-audit-v2-20261027/
- Original 4,605-case quarantine:
  .training-data/laya/public-security-quarantined-provisional-split-20261027/
- Deeper audit finding another 692 cases:
  .training-data/laya/public-security-nearcopy-deep-audit-20261027/
- Deeper audit's blocked quality gate:
  .training-data/laya/public-security-deep-quality-gate-20261027/
- **Latest provisional cleaner split (165,593 cases):**
  .training-data/laya/public-security-quarantined-deep-v2-20261027/
- Verification of no additional match *within this lexical screen*:
  .training-data/laya/public-security-nearcopy-deep-recheck-v2-20261027/
- Final lexical quality status, NOT gold:
  .training-data/laya/public-security-quality-gate-postdeep-v2-20261027/quality_gate.json
- Byte/ID/label/split conservation:
  .training-data/laya/public-security-quarantine-integrity-20261027.json

## Blind review priority for 5,297 cases

The full cumulative quarantine has been placed into **15 blind
review batches**, using two blank, separate reviewer forms per batch:

.training-data/laya/public-security-quarantine-priority-review-20261027/

The batch queues contain original text and IDs but **no weak labels,
source identities, model predictions or quarantine reasons**. Families
remain within one batch. They are NOT human-reviewed or gold.
Missing authorization, role and destination context must be marked
needs_context; a PII span is not proof of unauthorized exfiltration.
Original VAL and TEST must remain isolated from model selection.

## Release and benchmark constraints

- Source weak labels are NOT complete three-head training truth.
- Human-adjudicated three-head gold samples: **0**.
- This lexical gate does NOT establish semantic/source independence,
  verified licensing, a sealed human-quality test, or readiness for
  production.
- The earlier 98% public weak-label benchmark may be optimistic
  because its original train/validation/test split contained leakage.
- No retraining or new held-out model accuracy claim was made here.
- The previous experimental models and production Laya are unchanged.

Next steps: independent human adjudication (including actual context),
licensing and source-family checks, a true gold sealed test, and only
then gated Laya three-head training/release.
