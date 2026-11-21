# Laya Security — 170,890-row full text-evidence triage (2026-10-28)

**COMPLETE automated screen; PARTIAL/NOT COMPLETE semantic adjudication.**

The request was to continue until all ~170k or at least 65k source records were
individually labeled. The workspace could process the **entire 170,890 original
texts**, without 1,000-row pauses, using deterministic text-pattern evidence.
This is a **new independent text-level candidate-evidence pass**, NOT the
170,890 one-by-one LLM semantic votes the original review request describes.
It does not substitute for independent human gold or production security
decisions. It deliberately abstains when a regex cannot justify a value.

## Output and integrity receipt

- New script: `scripts/model-training/laya/triage_full170k_text_evidence.py`
- Regression tests: `scripts/model-training/laya/test_triage_full170k_text_evidence.py` — **9/9 PASS**
- Second-pass verification:
  `scripts/model-training/laya/verify_full170k_text_triage.py`
- Diagnostic compare:
  `scripts/model-training/laya/audit_triage_vs_assistant_firstpass.py`
- Source population (unchanged 70/15/15):
  `.training-data/laya/public-security-full170k-grouped-701515-20261027/`
- New receipts and per-ID candidate outputs:
  `.training-data/laya/public-security-full170k-text-content-triage-20261028/`
  - `train-text-triage.jsonl` — **119,616**
  - `val-text-triage.jsonl` — **25,638**
  - `test-text-triage.jsonl` — **25,636**
  - `manifest.json`
  - `integrity-verification.json`
  - `audit-vs-prior-assistant-1000.json`

The second-pass verifier completed successfully over **every 170,890 original
text ID**. It checked the complete original SHA256 file digests, rehashed
each original text and matched its corresponding output ID, split, family,
source, exact three-head schema, fail-closed abstention flags, and anti-gold/
anti-training metadata. **0 missing or duplicate IDs; 0 mismatched source-text
hashes; 0 gold labels minted.** These are *integrity* checks, NOT
semantic-label accuracy claims.

## Evidence-proxy results, by head

| Head | Positive text-rule evidence | Uncertain/abstain |
| --- | ---: | ---: |
| `riskType` | **11,571** | **159,319** |
| `isCredentialLeak` | **5,954** | **164,936** |
| `isPrivateData` | **78,165** | **92,725** |

**No automatic negatives** were manufactured from absent regex matches.
For example, an email or social-security identifier in a text is personal
data *presence*, not a proved unauthorized private-data egress event.
Redacted credential literals remain unknown. The primary risk
`private_data_egress` is never asserted from a PII mention alone.
No source-provided injection/action/PII labels were read for this pass.

## Disagreement diagnostic against 1,000 prior AI-only votes

On exactly 1,000 previous first-pass assistant-rationale records (NOT
human ground truth), the deterministic text rules disagreed or abstained
frequently:

- For primary risk, the assistant had **634 explicit** class proposals:
  the text rules returned explicit classes for only **111** and abstained
  for **523**; of the 111 both explicit, **103** matched and **8** differed.
- For credential binary, there were **38** assistant-positive examples
  where text rules abstained, and **3** positives detected by both.
- For private-data binary, there were **155** assistant-positive cases
  where text rules abstained, and **175** positives detected by both.

These numbers do **not** establish accuracy, false negative rate, or macro-F1:
the reference itself is a single AI reviewer rather than independently
adjudicated human gold. They do reveal substantial rule coverage gaps.
Do not count the 170,890 text-rule outputs as semantically reviewed.

## Explicit quality and training gates

1. **170,890 automated per-ID text screens** — completed and integrity verified.
2. **2,186 case-by-case AI semantic first-pass judgments previously authored**
   (only the first 1,186 were fully journal verified as of this update).
   The original request for 65,000 such semantic reviews **remains unmet**.
3. **Independent human adjudication / new gold: 0.** No model checkpoint
   replaced and no production activation.
4. The original public 70/15/15 split is known to have near-copy leakage.
   Do not treat any score or agreement on it as an independently held-out
   production benchmark.
5. More review requires a capable, validated semantic annotator and independent
   adjudicators; `uncertain`/binary `null` must persist until sufficient
   context is present. No silent conversion to negative.

This report is a staging/checkpoint artifact and **not release approval**.
