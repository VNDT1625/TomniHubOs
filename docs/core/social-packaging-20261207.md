# Social — S4g regression and packaging record (2026-12-07)

## Scope and safety
Build-round policy 18:33 was followed: code/unit tests/documentation only. No live UI, Store install, screenshot, app restart, credentials, production signing or Billing actions were performed. Shared worktree was not reset, checked out, cleaned or globally staged.

## Git reconciliation
- MCP bootstrap succeeded in a new session.
- Workspace root: `C:\\NDT\\PJ\\TomniHubOS`.
- Worktree is on `main` at `7e7fddde4f67086a291772f5a4545f7afbdf2ccf`, ahead of `tomny/main` by 107 commits, with numerous unrelated modified/untracked Cloud, Web, Mobile, Desktop and Social files. No branch switch was performed.
- Remote `tomni-agent-os-private/backup/social-20261207` was `23d916aeeb5bae235984020d39170a89d42f85ae` at S4g start, not the previously observed `f44ea7ed1175f0f26e8b6b12f115e502cf09e262`. The new tip is a descendant of f44ea7ed (merge-base = f44ea7ed). Commit 23d916a title: `docs(social): record S4f regression and typecheck evidence`.
- The earlier S4f checkpoint f44ea7ed remains in the ancestry. No new Social source/artifact delta was found against the current remote tip in the reviewed paths.
- Do not stage shared metadata wholesale. `store-artifacts/first-party-package-metadata.dev.json` diff contains formatting changes to unrelated entries and a Blender entry; it does not contain a Social entry delta. Production metadata changes are unrelated packages/catalog signing material. Neither metadata file was staged.
- `scripts/package-apps/build.ts` differs from remote only in the Calculator/Studio/staticFiles/preservedPackages work of another stream; the Social aiAccess hunk is already present on remote. No part of this file was staged.
- `tests/unit/social/unifiedMessenger.dom.test.tsx`: worktree hash and remote hash both `4ea2190d390953ced21c886ea87dc09a5626664a`; no delta against backup. Its focused suite was rerun: 1 file, 5/5 PASS.
- Reviewed Social file hashes match remote: `aiAccess.ts` e5afa32e9abab879882eb3fb64cf6cab80ec0281; `socialAiAccess.test.ts` c4b16a942161b4948b4d006fe623b44665e216f2; `socialDevArtifactSignature.test.ts` 67f9ecc4f6b624dc3be90ec775396faa8faeccc5; `verifySocialDevArtifact.ts` 0d47f5de66087d93f8de43261c8b3a8ed941725b; Social dev artifact 29ba32712610b8ea63568f6b6cf00a4c704041e1. Their remote tree entries exist and contents match.

## Tests

### Full Social regression
Command: `bunx vitest run tests/unit/social --maxWorkers=1 --reporter=dot`
Result:
```
Test Files  1 failed | 29 passed (30)
Tests       1 failed | 144 passed (145)
```
The only failure remains the previously handed-off i18n key generation boundary:
`tests/unit/social/socialI18nSync.test.ts:15`
Missing keys:
- `settings.systemSettingUpdateFailed`
- `settings.systemSettingsLoadFailed`
- `settings.systemSettingsRetry`
These keys are present in en-US and vi-VN Settings locale JSON but absent from generated `i18n-keys.d.ts`. Ownership is Desktop/i18n, not Social. No locale or shared type files were changed.

### Focused Social/package suites
- `socialAiAccess.test.ts` + `socialDevArtifactSignature.test.ts`: 2 files, 43/43 PASS.
- `unifiedMessenger.dom.test.tsx`: 1 file, 5/5 PASS; content equals remote backup.
- `localDevelopmentCatalog.test.ts`: 1 file, 8/8 PASS.
- `service.test.ts`: 1 file, 78/78 PASS.

### Package-manager grouped regression results
The full directory invocation `bunx vitest run tests/unit/package-manager --maxWorkers=1` did not return a completed Vitest summary (MCP execution timed out/internal failure). Alternate `tomny_command` attempt also timed out. A `--maxWorkers=4` attempt failed internally. Therefore the historical 75-file / 1002-test full suite is NOT claimed as completed in S4g.

The following bounded groups did return real Vitest results:
- Adapter/manifest/contribution/activation/first-party/remote catalog/process endpoints group: 10 files, 183/183 PASS.
- Package MCP/process/publisher/release group: 10 files, 89/89 PASS.
- Account sync/AI Challenge/Browser/Calculator/Cloud library group: 10 files, 104/104 PASS.
- Device/downloader/goal-surface/Hub Store search/installed package/library IPC-contract group: 10 files, 146/146 PASS.
- Library prompt/store API/release/ledger group: 9 files, 111/111 PASS (command contained repeated paths; Vitest de-duplicated them).
- Design VIU/repo-to-package/avatar/theme/Web Dev Config group: 6 files, 29/29 PASS.
- Repo packaging sub-suite: 11 files, 233/233 PASS.
- Package-manager service: 1 file, 78/78 PASS.
- Local development catalog: 1 file, 8/8 PASS.
Some individual files are intentionally represented in more than one grouped command; do not sum these group totals as a unique full-suite total. No Social-specific regression was observed in these groups.

## Store and artifact evidence
- `store-artifacts/com.tomni.social-1.0.0.dev.tomny`: 1,716,018 bytes (worktree and remote content hash match).
- `packages/package-apps/social/src/aiAccess.ts`: 1,658 bytes.
- `tests/unit/social/socialAiAccess.test.ts`: 2,057 bytes.
- `tests/unit/social/socialDevArtifactSignature.test.ts`: 2,351 bytes.
- `scripts/package-apps/verifySocialDevArtifact.ts`: remote hash matches worktree hash above.
- Social evidence documents in `docs/core` are present. Sizes from the workspace listing:
  - social-round2-evidence-20261207.md 3,058 bytes
  - social-round6-evidence-20261207.md 44,338 bytes
  - social-s2b-feed-local-20261207.md 1,098 bytes
  - social-s3-desktop-handoff-20261207.md 8,281 bytes
  - social-s3-phase5-feed-dm-20261207.md 1,940 bytes
  - social-s3-store-signing-readiness-20261207.md 3,798 bytes
  - social-s4c-aiaccess-integration-20261207.md 1,952 bytes
  - social-s4d-artifact-20261207.md 1,192 bytes
  - social-s4e-live-handoff-20261207.md 2,587 bytes
  - social-s4e-typecheck-20261207.md 4,386 bytes
  - social-s4f-desktop-handoff-20261207.md 6,405 bytes
  - social-store-dev-catalog-s1c-20261207.md 5,095 bytes
  - social-test-that-plan-20261207.md 10,789 bytes
- No PNG evidence was generated in this build-only round; A1 remains deferred to TEST THẬT.

## Final status across six plan groups
1. Ownership classification + Social package/6 permissions: DONE (historical acceptance 97/97 after split; commit 038164b20).
2. Core Social backlog:
   - 2a UI live/screenshots: DEFERRED to TEST THẬT.
   - 2b full Desktop typecheck: NOT GREEN; S4f root tsc exit 2 with Web-host TS2322 at `packages/web-host/src/static-server.ts:125`. D-027 TS2305 is closed on HEAD 9292ea137 (`transcribeSpeech` export at speechTranscription.ts:79).
   - 2c live Store install/enable/disable + six permission acceptance: service-level dev lifecycle previously PASS (87 tests at S1d evidence); live Store path deferred.
   - 2d Social AI access: Social declaration/gate present; focused suites 43/43 PASS. Runtime provenance propagation and production host integration remain Desktop-owned.
   - 2e local Feed/DM: previous checkpoint reports 26/26 PASS; external platform sync remains credential/app-review gated.
   - 2f Store signing preparation: dev signing verification previously 9/9 PASS and runbook committed; production key is user-held and not created/read here.
3. Seven added product areas:
   - Super Search: existing regression 113 passed / 1 skipped; Social Feed package contribution is not exposed by host registry `useSuperSearchSources.ts:118–145`; Desktop host contract needed.
   - Notifications: prior code suite 8/8; live delete action deferred.
   - LayaSidecar: prior code suite 25/25; restart recovery deferred to Desktop.
   - Subagent: prior code suite 29/29; live permission/run evidence pending Desktop capability authorization.
   - Company: prior code suite 168/168; expanded rerun recorded 178 passed across Company UI/automation/MCP groups; no Social-specific integration gap found.
   - Onboarding: prior code suite 10/10; first-run live acceptance deferred.
   - IDE: prior code suite 85/85; live IDE acceptance deferred; IDE alias/build issue remains Desktop-owned.
   - Social layout: live screenshot/responsive verification deferred; no screenshots created this round.
4. Desktop handoffs: D-027 code closure noted; D-028 profile isolation, D-029 IDE alias/build, D-030 credential encryption fail-closed, D-031 native screenshot/media persistence, D-032 Subagent permission path, D-033 Store provenance/C4 runtime and Super Search source contract remain open with Desktop. Super Search source contract details are in `social-s4f-desktop-handoff-20261207.md`.
5. Final acceptance A1/A3/B-live: all deferred to TEST THẬT plan items 238/239/240/248. No live/native/Store actions in this round.
6. User dependencies: production signing key via `TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH`, Store release/publishing authority, and real Social platform OAuth/app review. None were requested or handled in S4g.

## Remaining owners and exit conditions
- Desktop/Web host: fix `packages/web-host/src/static-server.ts:125` TS2322 and rerun full root typecheck.
- Desktop/i18n owner: regenerate `i18n-keys.d.ts` for the three Settings keys and rerun `socialI18nSync.test.ts`.
- Desktop: close D-028..D-033 and publish host-side package source contribution contract for Super Search Social Feed.
- Test coordination: run TEST THẬT 238/239/240/248 after native control and authenticated Dev profile prerequisites are ready.
- Thuận: provide production signing key/authority and approve real platform OAuth/app-review steps when ready.

## S4g checkpoint
This document is the only intended new Social change for the final S4g documentation checkpoint. All previously committed Social code, tests, metadata entries and artifact are already present on remote tip `23d916aeeb5bae235984020d39170a89d42f85ae`; unrelated shared-worktree diffs are excluded.

## S4h continuation (2026-12-07, approximately 20:40 +07)
- MCP bootstrap recovered successfully on the primary `tomny` connector at this time; a fresh session was issued. This establishes recovery after the reported 20:31 authentication outage. No app restart, live acceptance, Store operation, credential handling or production signing was performed.
- Fetched `tomni-agent-os-private` branch `backup/social-20261207`. Remote tip is `bd3287564c107f516441106707a2c19fde3fe8e4`.
- Commits observed after the 23d916ae baseline (newest first):
  - `bd3287564` — `docs(social): record S4f targeted Super Search rerun`
  - `5de5cb52f` — `docs(social): refresh S4f Desktop handoff evidence`
  - `0f81ec3d7` — `docs(social): update S4f final handoff and test plan`
  These are Social documentation commits. The fetch output identifies bd3287564 as the fetched branch tip. The command intended to verify ancestry of f44ea7ed and 23d916ae did not complete because git reported `fatal: --is-ancestor takes exactly two commits`; ancestry must be rechecked with a corrected command before final sign-off.
- Package-manager full suite retry: `bunx vitest run tests/unit/package-manager --maxWorkers=1 --reporter=dot` returned MCP `Script error: The tool failed internally.`; alternate `tomny_command` retry returned the same MCP internal error. No Vitest summary/exit code was returned. The full 75-file/1002-test suite therefore remains NOT VERIFIED. Prior bounded group results in this document remain the only available evidence and are not to be summed as a unique suite total.
- No package-manager source changes were made. No Social-specific failure requiring a code fix was observed in the previously completed bounded groups.
- This continuation could not be checkpointed to GitHub during this turn because the full suite did not return and the subsequent documentation/commit verification phase was not completed. Do not claim a new S4h commit or push. Preserve remote tip `bd3287564c107f516441106707a2c19fde3fe8e4` as the safe base.

## S4h follow-up — verifier process exit fix
- Added explicit `process.exit(0)` immediately after the successful verification result is printed in `scripts/package-apps/verifySocialDevArtifact.ts`. The existing catch path remains unchanged and sets `process.exitCode = 1`, so failure remains non-zero.
- Ran the verifier exactly once after the fix: `bun scripts/package-apps/verifySocialDevArtifact.ts`; result `[exit 0 in 5140ms]`. Output reported `"ok": true`, `"signature": "VALID"`, `"keyId": "tomni-store-dev-local"`, package `com.tomni.social`, all six permissions, `artifactBytes: 1716018`, and `inDevCatalog: true`.
- Immediately checked for matching Bun processes with PowerShell `Get-CimInstance Win32_Process ... CommandLine -match 'verifySocialDevArtifact'`; result `[exit 0]` and `(no output)`. Therefore zero matching verifier processes remained after this run. The two older processes mentioned by coordination were not individually terminated or altered in this turn; this check confirms no matching process remained at the time of inspection.
- No additional verifier run was made. No Social test failure was produced by this script fix; package-manager full regression remains unverified due the two MCP internal errors recorded above.
- This follow-up is intended to be committed together with the packaging document, staging only these two Social-owned files.
