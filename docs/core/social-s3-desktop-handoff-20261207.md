# Social S3 — Desktop S3 handoff ledger — 07/12/2026

This ledger supplements the earlier Social round-6 evidence. Desktop-owned items remain assigned to Desktop; do not treat code/unit-test success as live acceptance.

## 1. Seven additions: Social boundary and acceptance

| Item | Existing evidence | Social-owned remaining work | Desktop/live status |
|---|---|---|---|
| Super Search header | S4f rerun: DOM suites 21/21 PASS; earlier broader source suite 113 PASS/1 SKIP | Social has no package-owned Feed search source registration; no package contribution API exists in current host contract | Desktop owns package-source registration at `packages/desktop/src/renderer/components/layout/SuperSearch/useSuperSearchSources.ts:118-145`; add package Feed contribution contract + provide Social Feed results gated by `social.feed.read`; live file/Feed search remains TEST THẬT |
| Notifications | Earlier evidence: drawer suite 8/8; live action `Đánh dấu đã đọc hết` changed footer count `Xem tất cả (+39)` → `Xem tất cả (+34)` | No Social-specific notification producer proven; do not synthesize alerts | Live panel action observed; screenshot not persisted. Native capture and image-save path handed to Desktop |
| LayaSidecar | Earlier evidence: 4 suites, 25 PASS; process query `python|laya` returned 0 matched processes | No Social Laya-specific integration | Relaunch after app restart, process lifecycle and log path remain Desktop-owned |
| Subagent | Earlier evidence: 2 suites, 29 PASS | No Social-owned subagent execution API | Live attempt returned `CAPABILITY_PERMISSION_DENIED`; Desktop must identify and grant correct approved capability, then test real spawn |
| Company | Earlier evidence: 21 suites, 168 PASS; live empty state and create form opened; no data submitted | No Social-specific company integration | Live screen/form observed; no company created |
| Onboarding | Earlier evidence: PackageRestoreOnboarding 1 suite, 10 PASS; this is package restore, not first-run onboarding | No Social-specific onboarding code required by current boundary | Full first-run route/state remains Desktop-owned; only retry after Dev build and isolated profile work |
| IDE | Earlier evidence: 4 suites, 85 PASS | No Social-specific IDE feature | Live IDE file edit/search not attempted; package absent from live profile; alias/build issue handed to Desktop |

## 2. Required Desktop handoffs with exact evidence

### D-027 — Dev build import mismatch
- Import site: `packages/desktop/src/process/tomnigateway/lifecycle.ts:13` imports `transcribeSpeech` from `@process/services/contentExtract/speechTranscription`.
- D-027 code/unit is now CLOSED by Desktop checkpoint `9292ea13701f001e93e3eaa82eca944c577a38ee`: `packages/desktop/src/process/services/contentExtract/speechTranscription.ts:79` exports `transcribeSpeech`, matching `packages/desktop/src/process/tomnigateway/lifecycle.ts:13`. Social did not edit, stage or commit either Desktop file.
- S4f full-root typecheck no longer reports TS2305. Remaining root typecheck error is Web-owned TS2322 at `packages/web-host/src/static-server.ts:125`; exact output is in `social-s4e-typecheck-20261207.md`. Dev build + isolated Path B live acceptance remains queued as TEST THẬT 248.
- Tracked HEAD source and concurrent modified source differ. Social did not edit, stage or commit either file.
- Desktop acceptance: resolve the lifecycle call to the current exported contract (or restore a deliberate compatible export), then run Dev build and typecheck. Do not patch around the uncommitted D-027 work.

### D-028 — Isolated Dev profile override
- `packages/desktop/src/process/utils/configureChromium.ts:21-27` reads `TOMNY_CLEAN_MACHINE_PROFILE_DIR` under `TOMNY_CLEAN_MACHINE=1`.
- `configureChromium.ts:29-35` then assigns the unpackaged Dev app userData path, overriding the requested clean profile.
- Earlier observed profile unexpectedly resolved to `%APPDATA%\\Tomny-Dev-2`; requested isolated profile directory was not created.
- Desktop acceptance: in unpackaged Dev, preserve the explicit clean profile after app-name setup; add test proving the requested profile path wins, and verify no existing Dev process shares it. Only then permit one OAuth sign-in in that isolated profile.

### D-029 — IDE alias/build resolution
- Source exists: `packages/package-apps/ide/src/process/data/memory/ideMemoryBridge.ts`, previously verified tracked blob `8229d270`.
- Prior runtime error: `Cannot find module '@package-apps/ide/process/data/memory/ideMemoryBridge'`.
- This is a Desktop/IDE alias or build-resolution issue, not missing Social source. Desktop acceptance: verify alias resolution in Dev and packaged builds; open IDE and complete a disposable-file edit/revert test.

### D-030 — OS credential encryption fail-closed
- Existing tests: `tests/unit/automation/credentialStore.test.ts:126-135` verify unavailable OS encryption fails closed and preserves legacy data; `tests/unit/omni-gateway/omniGatewayStartupRetry.test.ts:7-25` covers bounded retry for transient startup failure.
- Prior log: `[OmniGateway] Could not start gateway: OS credential encryption is unavailable`.
- This is protected credential-store/Gateway startup behavior; no evidence it invalidates Store auth. Do not weaken fail-closed behavior.
- Desktop acceptance: reproduce on supported Windows credential backend, provide actionable diagnostics, verify retry/recovery without plaintext fallback.

### D-031 — Native UI capture and durable image writing
- Prior UI automation fallback: `DESKTOP_MODE_NOT_SUPPORTED`; direct native control retries: `DESKTOP_NATIVE_PROCESS_FAILED` (two attempts).
- Previous notification action was observed live, but screenshot was returned to session only; no PNG persisted.
- Prior strict MTUI binary-write attempts were refused; temporary base64 files were removed. No image files are claimed.
- Desktop acceptance: expose an approved screenshot/media-save capability through MCP; save PNG bytes into `docs/assets/social-acceptance-20261207/`; verify each file by listing and byte size. Do not use arbitrary filesystem write as a bypass.

### D-032 — Native Subagent permission
- Previous safe one-job spawn attempt returned exactly `CAPABILITY_PERMISSION_DENIED`.
- No live subagent was created and no repeated denied attempt was made.
- Desktop acceptance: identify the capability group/tool requiring approval, expose the correct approval flow, then run one approved minimal job and persist the result/log.

### D-033 — Store local-dev live session
- `TOMNI_STORE_LOCAL_ARTIFACTS` is read at Vite config startup/build time, not hot runtime.
- D-027 code/unit is closed on HEAD `9292ea13701f001e93e3eaa82eca944c577a38ee`; D-028 profile override remains OPEN. No app restart or live Store test was performed in S4f.
- D-033 remains OPEN for Store surface/catalog, package-service provenance and C4 host tool transport. Super Search source registration is separately Desktop-owned at `packages/desktop/src/renderer/components/layout/SuperSearch/useSuperSearchSources.ts:118-145`; it currently enumerates local/apps/web/custom/connected MCP providers and has no package Feed contribution contract.
- Desktop acceptance: after D-028 and D-033 prerequisites, run one isolated Dev instance with `TOMNI_STORE_LOCAL_ARTIFACTS=1`, user completes OAuth only by selecting an already signed-in Google account; if password/2FA appears, stop. For packaged main Path A, management must coordinate restart while all five ChatGPT tabs are idle.

## 3. Social-specific ownership boundary
- Feed/DM local service, fixture validation, local persistence and permission tests remain Social-owned and were re-tested in S3 Pha 5.
- Real provider OAuth/feed/DM waits for Thuận's platform credentials and authorization; no credentials were read or entered.
- AI tools need a Desktop first-party app-tool contribution/runtime contract. Social can define package-scoped operations only after the host contract exists; do not create a fake global tool or bypass C4 consent, package state, trust and per-operation permission checks.
- Do not modify shared dirty `socialBridge.ts`, `speechTranscription.ts`, `electron.vite.config.ts`, or package-manager core files in this handoff.
