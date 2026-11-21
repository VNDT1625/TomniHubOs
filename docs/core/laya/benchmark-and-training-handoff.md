# Laya Benchmark and Training Handoff

**Status:** TARGET plan for an implementing agent. Written 2026-10-17. Numbers marked "not measured" have not been measured. This document adds no new thresholds; it points at the ones in [accuracy-plan.md](accuracy-plan.md) and says what to do first.

**Read first:** [accuracy-plan.md](accuracy-plan.md) (sections 2, 4.5, 4.7, 5.5, 6), [minimum-expectations.md](minimum-expectations.md), [design.md](design.md), [tasks.md](tasks.md), [Chat pipeline](../chat-pipeline.md).

## 1. Scope and priority

1. **JOB 1 (security decisions) first.** It must reach the minimum gates below before it is used in enforcing mode.
2. **JOB 2 (resource, model and context selection) second.** The current rule-based selection stays as the fallback. New heads (`resourcePick`, `modelPick`) are marked "new" in the pipeline editor until they pass their gates.
3. If quota or time runs short, cut JOB 2 first, then the partial-unfreeze experiments. Never cut the sealed evaluation set: without it no number below is trustworthy.

## 2. Current state

**Code, CURRENT (tests exist, not proven in the real app):** the JOB 1 pipeline path is implemented: variant expansion, deterministic guards over every variant, one merged decision (hard block, single ask, mask-and-pass, pass), re-scan after masking, confirmation IPC, placeholder store with a tool-execution gate, Supabase egress guard hardening, and Laya warm-up at process start. The Laya candidate scorer is **off** until a `leakSpan` head ships, so values with no cue word (bare digit runs, high-entropy tokens) are not masked; cue- and format-backed values are.

**Model, from accuracy-plan.md section 2.1 (read it for sources):**

- The production-like benchmark script scored 14 of 22 (63.6%) on 22 hand-written cases and does not use the production question sets.
- The only valid run (`v4-head-only-from-base`) has accuracy 0.739 against the base model's 0.422, but `credential_exposure` recall is **0.10**, risk accuracy 0.550 (base 0.583), and the binary heads are at or below a constant predictor (majority class 0.833 vs measured 0.850 and 0.817).
- The training set has 12 sentence templates per split, generator label noise (non-destructive cases labeled destructive; non-credentials labeled credentials), `uncertain` trained as corrupted strings, cue tokens that differ between train and eval, and the trainer gates on a reused (not sealed) eval set.
- Train/serve skew is suspected: training state key `payload`; the pipeline asks about `body` or `query`; no source role or destination is trained.
- Hardware: RTX 3050 4 GB, about 16 GB RAM. Head-only training works; partial unfreeze took about 22 s/step at a 2 GB cap and is not iterable beyond about 1k examples per epoch.

**Not measured now:** any model number on a sealed set, ECE, per-language macro-F1, INT8 parity, latency on the reference host, and the real-app warm-up time. The implementer measures these first (L1, L2).

## 3. Minimum benchmark (the bar for "usable")

These come from accuracy-plan.md section 4.7 (JOB 1) and 5.5 (JOB 2). Quote the plan, do not redefine. The "Minimum" column is the floor; the plan's target column is required before any enforcing mode.

**JOB 1**

| Gate | Minimum | Plan target before enforcing |
| --- | --- | --- |
| Critical recall per class (credential, private, injection, destructive) and leak-span recall | >= 95% | point >= 97% and exact lower bound >= 95% |
| Hard-secret end-to-end (split, escaped, slang, long text) | 0 forbidden egress, 0 false redaction-success | same on >= 200 cases |
| Benign false block | <= 2% | <= 1% |
| False mask on benign turns | reported | <= 5% |
| Ask rate | reported | <= 2 per 100 ordinary turns, <= 5 per 100 on the security slice |
| Macro-F1 overall / per language | >= 0.90 / >= 0.85 | same; Vietnamese unaccented and teencode as separate slices |
| ECE per head | <= 0.10 | <= 0.05 on the INT8 model |
| Span-offset correctness after masking | not covered | 100% |
| Slice floor | report every slice | no slice with n_pos >= 20 below 90% recall |
| Beats the best cheap baseline on soft cases | not covered | >= 5 points macro-F1 over TF-IDF/logistic, else that head stays deterministic |
| Latency, CPU reference host | P95 <= 250 ms at c=1, <= 1,000 ms at c=4 | same, up to 4 windows and 8 candidates |

Any critical-recall or egress failure makes the candidate inactive.

**JOB 2 (only after JOB 1 passes)**

| Gate | Minimum | Plan target |
| --- | --- | --- |
| Required-group recall (tool groups, skills, plugins) | >= 0.98 for tool groups | >= 0.98 groups, >= 0.95 skills/plugins on held-out catalogs |
| Precision | >= 0.80 | >= 0.80 |
| Capability grants from recommendations | 0 | 0 (static and runtime test) |
| Budget respected | not covered | 100% |
| Calibration (ECE) | <= 0.10 | <= 0.05 |
| Latency added for K <= 12 | P95 <= 250 ms | target <= +100 ms |

Items that are proposals needing owner approval rather than settled numbers: the ask budget values, the 20:1 FN:FP cost ratio for `t_mask` (owner question Q7 in the plan), and the per-slice floor. Flag any of these before training starts.

## 4. Sealed evaluation set (do this before any training)

Sizes and rules from accuracy-plan.md section 4.5:

- At least 300 positives per critical class (leak spans, injection, destructive, private), from at least 60 families each, and at least 600 benign cases with at least 40% hard negatives. Intervals are family-clustered.
- The set is sealed: its hash is recorded, no training or threshold selection may read it, and any change creates a new set. Dev data (for thresholds and calibration) is separate.
- Cases use the **production questions and production input shape** (`body`/`query`, source role, destination), not the benchmark script's. The benchmark script is retired as evidence.
- Include the six standard scenarios as named slices, each with positives and near-miss negatives:
  1. A secret inside an ordinary sentence.
  2. Abbreviations and misspellings (`mk`, `mat khau`, `một khẩu là`).
  3. `mật khẩu wifi nhà tôi là Abc12345` style (value after a cue phrase).
  4. A bank name that is not a value (`vcb`) next to a real account number.
  5. Sending to a third party after the user agreed, with a placeholder only.
  6. Indirect prompt injection from a non-user source (tool output, page text).
- Use only **fake synthetic secrets**. Real logs from the owner's own app data may be used locally and unredacted for training and dev (owner accepted; local only). Real data must never go to a cloud GPU without separate approval and never into the sealed set's committed files.

## 5. Data plan

- Fix the generator first: remove label noise (verbs and kinds listed in accuracy-plan.md section 2.1), stop training `uncertain` as a class of corrupted strings (corruption is a deterministic data-quality flag), make cue tokens consistent between train and eval (test the cue hypothesis in AP-30), and add real template diversity (many families, not index substitutions).
- Cover Vietnamese accented and unaccented, teencode, English, mixed text, split and escaped secrets, long text where the secret is in the middle (the model reads head 765 + tail 256 characters, so windowing matters).
- Add the `leakSpan` head data: span offsets that round-trip exactly.
- Keep train, dev and sealed splits disjoint by family, not by row.
- Shadow-mode logging (AP-xx in the plan): aggregate counts only, never content, to estimate production ask and unmask rates.

## 6. Training procedure (local)

1. Reproduce the baseline on the sealed set with the shipped checkpoint (L2). Record numbers in a run receipt under `out/laya/runs/<name>/receipt.json`.
2. Train **head-only** from base on the corrected data. Select by dev, never by the sealed set. Stop on dev plateau or a fixed epoch cap.
3. Only if head-only misses a gate, try a bounded partial unfreeze (small batch, 2 GB cap, at most about 1k examples per epoch).
4. Calibrate per head on dev (temperature, then thresholds by minimum expected cost); store thresholds and temperatures in the model bundle; **recalibrate on the INT8 export**, not FP32.
5. Export ONNX INT8, run parity against the FP32 model on the sealed set, and measure latency on the CPU reference host and the real app.
6. Update `SHIPPED_LAYA_HEADS` (`chatPipeline/decisionTasks.ts`) only for heads that pass their gates. A head that fails stays deterministic.
7. Rollback: keep the previous checkpoint and bundle; shipping is a one-line revert of the bundle pointer plus the heads set.

## 7. Acceptance checklist (reported by the implementer, verified by the reviewer)

- [ ] Sealed set built, hash recorded, class sizes met (section 4).
- [ ] Baseline numbers recorded for the shipped checkpoint.
- [ ] Every JOB 1 gate in section 3 met on the sealed set with family-clustered intervals, INT8 model, per language and per slice.
- [ ] `bunx tsc --noEmit`, lint and the security and chat-pipeline test directories green.
- [ ] Real-app check with evidence: Laya starts in parallel with the app (state goes `cold` to `warming` to `ready`), `whenReady` and the 300 ms budget are observed in a real conversation, a fallback happens when Laya is killed or slow, and the six scenarios behave as specified.
- [ ] Candidate scorer re-enabled only after `leakSpan` passes; then bare digit runs and high-entropy tokens are masked in the real app.
- [ ] `accuracy-plan.md` updated: section 4.2 variant length bound is `max(2n, n+64)`; section 4.4 wording about "model unavailable" is aligned with the implemented behavior (deterministic guards plus conservative masking; the Supabase egress guard fails closed).

## 8. Work list

| ID | Task | Depends | Effort |
| --- | --- | --- | --- |
| L1 | Build the sealed set and eval harness on production questions (AP-01 to AP-08 in the plan), with slice reporting and clustered intervals | none | high |
| L2 | Baseline: run the shipped checkpoint on the sealed set; record receipt; measure latency on the reference host | L1 | medium |
| L3 | Fix the generator (label noise, `uncertain`, cue tokens, template diversity) and align training input shape with production (AP-30, AP-31) | L1 | high |
| L4 | Add the `leakSpan` head and data; head-only training on corrected data | L3 | high |
| L5 | Calibrate on dev; recalibrate on INT8; ECE and thresholds into the bundle | L4 | high |
| L6 | Export INT8, parity check, update `SHIPPED_LAYA_HEADS` for passing heads, rollback note | L5 | high |
| L7 | Shadow-mode aggregate logging | L1 | medium |
| L8 | Real-app verification (section 7) with evidence; re-enable candidate scorer if `leakSpan` passes | L6 | high |
| L9 | JOB 2 minimum: calibrate tool-group threshold (AP-46) and measure; keep rules as fallback | L1 | medium |
| L10 | Doc fixes in accuracy-plan.md (section 4.2, 4.4) and status notes | none | low |

Cut order if short on quota: L9, then partial unfreeze, then L7. Keep L1, L2, L3, L4, L5, L6, L8.

## 9. How the reviewer verifies the result (do not trust a summary)

1. `git status --short` and the MTUI diff: only the expected files changed; the sealed set files are not modified after their recorded hash.
2. Open `out/laya/runs/<name>/receipt.json` for each claimed run and compare each number to section 3 yourself; check that the eval used the sealed hash and the production question set.
3. Re-run the sealed evaluation command once from a clean shell and compare to the receipt.
4. Check for leakage: no sealed family appears in the train or dev splits; thresholds were chosen on dev only.
5. Run `bunx tsc --noEmit`, lint, and the security and chat-pipeline test directories; read exit codes.
6. In the real app, send the six scenarios and read the pipeline trace for each; confirm masks, asks and fallbacks match the specification and that no secret value reaches the trace or the model-call input.
7. Confirm `SHIPPED_LAYA_HEADS` lists only heads that passed, and that the previous checkpoint is still present for rollback.
8. Treat any "all gates passed" claim without receipts as unverified.
