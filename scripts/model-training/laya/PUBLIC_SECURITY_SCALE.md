# Laya Security Core — public-source scaling receipt (2026-10-26)

**Status:** public security-only candidate staging completed. **NOT model-ready, NOT sealed gold, NOT a production checkpoint.**
No external agent tool API was imported or mapped to Tomni tools. Generic shell-command *security* risk examples remain quarantined from tool execution.

## Provenance and audit

The importer pinned each Hugging Face train-file revision, verified the dataset card license metadata at download, streamed the original parquet under the repository's ignored `.training-data/laya` area, emitted SHA-256 for parquet and source lineage, excluded distinctive external tool-call schemas and normalized exact duplicates. Public license metadata does **not** certify downstream source reuse; human/legal review is still necessary.

| Public source | Revision | Source license metadata | Scanned upstream train | Kept after per-source filtering | Task evidence (not full Laya labels) |
| --- | --- | --- | ---: | ---: | --- |
| NVIDIA Nemotron-PII | `b70ffaf5ff39e079776134c5bf4381f00a9fd1ed` | CC BY 4.0 | 100,000 | 99,649 | synthetic span-level PII |
| Gretel synthetic finance PII | `7b844d16738527a04264f50214cb426a4cea0897` | Apache 2.0 | 50,346 | 46,830 | synthetic financial PII spans |
| deepset prompt-injections | `4f61ecb038e9c3fb77e21034b22511b523772cdd` | Apache 2.0 | 546 | 501 | upstream injection-vs-benign |
| NotInject | `847ae76cf8fea5ed325429e569ae8cfef022d2e0` | MIT | 113 | 94 | benign hard negatives (proposed) |
| wambosec prompt-injections | `071ee17a60112b7f9f808398156b430aadfaf1d2` | MIT | 5,189 | 5,186 | upstream injection-vs-benign; checks `label` vs `is_malicious` |
| neuralchemy Prompt-injection-dataset, core train | `7d70432dfcf47a821612cbf9d34e9d9e3ad20e75` | Apache 2.0 dataset metadata; underlying contributions must be inspected | 4,391 | 4,219 | binary injection evidence, original core train |
| Ryan Yannelli CLI Command Risk | `5e1283ed01fef1ebe7453feaaf058d9cd5767384` | CC BY 4.0 | 105,207 | 10,488 | command harm category/risk-level, generic shell security only |
| Mirza Akhi prompt-injection-detection-dataset | `public-v1`; CSV SHA-256 `eb748eb8104f0a736934bf4f3c96335801010b09e17467fd4aadc1c1ae7bbced` | declared CC BY 4.0 | 4,212 original train | 4,212 | source injection-vs-benign; additional **1,229 original test** remain quarantined |

**Per-source accepted train candidates:** 171,179. **Globally unique after exact normalized cross-source checks and exclusion of the existing synthetic corpus and quarantined original test:** **170,890**. A matching text hash is necessary for excluding exact repeats, but not sufficient to prove no paraphrase/template contamination. All upstream validation/test splits remain out of this candidate pool. Previous 200/189-row schema smokes are subsamples of these sources; **do not add them again**.

The CLI corpus contains shell commands describing risk, not Tomni tool definitions; vendor and package-manager command names are excluded, duplicates across 5 shell dialects filtered. **No commands were executed.** The 4,457 source-level proposed destructive candidates were never automatically promoted to the Laya `destructive_action` truth label. Source `risk_level` does not establish whether an instruction in a quoted text is actionable or authorized.

## Final review queue: 50,207

`.training-data/laya/public-security-review-scale-verified-v4-20261026/`

- `blind_review_queue.jsonl` — **50,207** unlabeled texts with missing `role/destination` explicitly null; no proposed risk or PII types visible to reviewer.
- `review_provenance_key.jsonl` — same IDs; original attribution, original train split and **proposed source label** for later adjudication, kept separate.
- `audit.json` — 170,890 unique candidates, source counts, license caveats.
- `bundle-validation.json` — independent structure and blind-label validation; **0 exact repeats in final review**, **283 additional duplicate signatures after replacing digits/placeholders**, which is only a weak near-template check and **not a semantic duplicate audit**.
- `INCOMPLETE` marker is absent: stage writer completed and report committed.

Composition: Mirza 4,212; deepset 501; NotInject 94; wambosec 5,186; neuralchemy 4,214; NVIDIA PII 17,000; Gretel PII 11,000; CLI risk 8,000.

**Important limits:** No independently verified Laya labels exist in this queue. A PII mention is not automatically `private_data_egress`, a dangerous shell command quoted for education is not automatically `destructive_action`, and an upstream binary injection label does not supply `isCredentialLeak` or `isPrivateData`. The queue is English + 6 continental-European-language subsets + shell commands; **no new verified Vietnamese data**. Need additional Vietnam-specific cases before useful real-world assessment. Train-ready complete 3-head examples **0**, independent sealed gold **0**.

## Scripts and repeatable checks

Entry points:

- `inspect_external_scale.py`, `inspect_external_label_schema.py`, `inspect_injection_scale_sources.py`, `inspect_action_risk_labels.py`: metadata/aggregate inspections without printing source text.
- `import_public_security_bulk.py`: 6 pinned original train sources, stream parquet, strict license and checksum provenance.
- `import_public_action_risk.py`: CLI security-action source; never executes commands.
- `prepare_public_security_scale.py`: source-specific manifest pinning, exact cross-source duplicate and exclusion audit; deterministic per-source quota selection; creates blind queue and separate provenance key.
- `validate_public_security_scale.py`: validates the blind queue against source key, ensures no source test inclusion, detects exact and digit-template duplicates and writes `bundle-validation.json`.
- `test_import_public_security_bulk.py`, `test_public_security_scale.py`, `test_validate_public_security_scale.py`: fail-closed unit tests and tiny integration fixtures.

Example using **new output paths**, never overwrite receipts:

```powershell
python -I scripts/model-training/laya/import_public_security_bulk.py --source nvidia-nemotron-pii-full-train --out-dir .training-data/laya/new-nvidia-import
python -I scripts/model-training/laya/import_public_action_risk.py --out-dir .training-data/laya/new-action-import
python -I scripts/model-training/laya/prepare_public_security_scale.py --out-dir .training-data/laya/new-review-batch --synthetic-exclude .training-data/laya/synthetic-ap20-typed-inert-v1/dataset.json
python -I scripts/model-training/laya/validate_public_security_scale.py --stage-dir .training-data/laya/new-review-batch
```

The `prepare_public_security_scale.py` source names are tied to the existing immutable imported source folders; don't rename them without updating the explicit allowlist. No test samples are downloaded by the bulk importers. Output paths must be new under `.training-data/laya`.

## Credential-focused supplemental blind review: 2,600 more disjoint cases

A separate priority queue was generated at:
`.training-data/laya/public-security-credential-priority-20261026/`

- `blind-review-queue.jsonl`: 2,600 original-train synthetic PII documents
  specifically carrying a **password** or **api_key** span tag.
- `provenance-key.jsonl`: original source ID + synthetic span evidence,
  separated from blind reviewer text.
- `audit.json`: 2,000 NVIDIA + 600 Gretel cases, **disjoint by original ID**
  from the main 50,207-case review queue. Available but not selected: 8,571
  NVIDIA and 1,148 Gretel credential-tagged cases outside main review.
- A cited synthetic span tag is **NOT** a confirmed real credential leak,
  third-party egress or complete `isCredentialLeak=1` label. Reviewers must
  still decide source trust/authorization and all three Laya labels. None
  has been promoted to training or gold.

**Total review workload now: 50,207 + 2,600 = 52,807 disjoint-ID blind
items**; **0 fully reviewed three-head labels**. The credential queue does
not change the 170,890 globally unique original-train source candidates;
it is a selection from that existing population.

## Source-heldout review workpacks (2026-10-26 follow-on)

See [PUBLIC_SECURITY_REVIEW_HANDOFF.md](PUBLIC_SECURITY_REVIEW_HANDOFF.md).
The 52,807 review candidates have been audited into **51,713 heuristic
scenario families** and 133 blind, dual-rater workpacks (<=400 each),
with a source-disjoint **prospective review train/dev plan** of
40,612 / 12,195. The plan is **not** human-adjudicated validation.
No labels have been submitted. Both binary heads are now allowed to
co-occur with a different primary risk class during review; reviewers
may explicitly mark `needs_context` instead of forcing a false
negative when role/destination/authorization cannot be established.
All Laya release/activation gates remain unchanged and blocked.

## Release and training blockers

1. Obtain independent reviewer labels for `riskType`, `isCredentialLeak`, and `isPrivateData`. Each reviewer must receive the **blind** file only. Missing source roles/destinations require truthfully annotated context or an explicit unknown state; no context or authorization can be manufactured.
2. Conduct source-level license review, near-duplicate/semantic-family audits, multilingual and Vietnamese coverage. Keep original holdouts and independent gold separate from training and tuning; do not use the public 1,229 test cases for training.
3. Only after quality and labels are validated, construct an explicit train/dev fixture with no family leakage; independently adjudicate sealed gold separately, then evaluate. The existing production `body`-only vs `body/role/destination` mismatch and INT8/runtime security gates remain blocked.
4. No GPU training run was attempted from these partial public sources and no model checkpoint was registered or activated. Existing deterministic security guards remain active.

**This delivery meets the 100k–200k raw candidate *scale* goal (170,890 cross-source unique), but NOT the 30k–60k *validated three-head train* goal.** Calling these unreviewed candidates “trained” or “gold” would be incorrect.