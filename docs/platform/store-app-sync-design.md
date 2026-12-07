# Store App Sync Design (Tier 1)

**Status:** TARGET design on a CURRENT baseline. **Evidence date:** 2026-10-16. Baseline is `main` at `d5b3c5308` plus the uncommitted working tree. The working tree changed while this doc was drafted; section 2 records what changed.

**Scope:** Tier 1 only. Each device is independent and local-first. One account may be used on several devices. Supabase stores only the account app list, and that list is used only to suggest downloads.

Adjacent canonical docs: package trust, state and disk rules in [packages.md](packages.md); ordinary-payment entitlements in [store-commerce.md](store-commerce.md); repo-converted packages in [repotopackage-design.md](repotopackage-design.md).

This document changes no code. Tasks are in section 11. Test plan is in section 12. Future tiers are in section 13 (no tasks).

## 1. Decisions (fixed)

1. **Tier 1 only.** Devices are independent. Supabase stores the account app list, nothing else about apps.
2. **Login suggests, never forces.** Missing apps (in the account list, not on this device) produce a small prompt with checkboxes. Nothing installs without a user choice.
3. **Extra apps are never touched.** Apps on this device that are not in the account list produce a notice only: "N other apps on this device are not in your account list". No question, no removal.
4. **Declines are remembered per device (and per account).** A declined suggestion is not offered again on that device for that account. Store still offers a manual Download.
5. **Account switch on the same device uses the same rule.** Only apps missing for the new account are suggested.
6. **Uninstall on device A never affects device B.** A reports `removed` to the account list (so other devices stop suggesting it). B keeps its copy.
7. **Restore or manual re-download enables the package automatically** after a successful install (Q1 confirms the gate; see rule 5 in section 5).
8. **No automatic re-download.** A `needs-download` package gets a manual "Tải lại từ Store" button. Uninstall removes the record and files, so Store then shows a normal Download.
9. **Paid apps** are bound to the account (entitlement). Downloadable on that account's devices. Not transferable to another account. Paid restore is a later, dependent task (P1). The user accepts rental risk; the design does not try to prevent it.
10. **MCP gateway settings are per device and never synced** (section 6).
11. **Renderer session storage is a separate non-blocking follow-up** (F1).

## 2. Baseline

**CURRENT narrow import UI checkpoint (2026-12-04, working tree):** `StoreControls.tsx` prevents overlapping imports in one mounted surface, ignores stale results after unmount, and preserves a successful import receipt when the subsequent catalog refresh fails. `tests/unit/renderer/hub/StoreControls.dom.test.tsx` covers the successful-import/failed-refresh distinction. This does not establish live account sync, remote paid entitlement, or packaged release readiness.

Status labels follow [AGENTS.md](../../AGENTS.md) section 2.

| ID | Concern | Evidence | Status |
|---|---|---|---|
| B1 | Library table and RLS | `database/migrations/20261015_user_package_library.sql`: `(user_id, package_id, name, created_at)`, owner-only policies, `anon` revoked. [packages.md](packages.md) records deployment to project `Tomny` (remote version `20261015141653`). | CURRENT schema; live two-device proof PARTIAL |
| B2 | Library client | `renderer/pages/hub/cloudPackageLibrary.ts`: read, upsert, DELETE, bounded localStorage outbox, serial flush. The bearer token is read in the renderer. | CURRENT; boundary PARTIAL |
| B3 | Reporting seam | `renderer/pages/hub/packageClient.ts` line ~149 calls `syncCompletedPackageMutation` after a successful native mutation. | PARTIAL (G1) |
| B4 | Prompt | `renderer/pages/hub/PackageRestoreOnboarding.tsx` with `buildRestorePrompt`, mounted at `renderer/pages/guid/shell/HubShell.tsx` after `packageLibraryReady`. Uses a per-device boolean `tomni.hub.package-restore-handled.<userId>`. Defaults from `renderer/pages/guid/HubHome/sidebarPins.ts` `DEFAULT_ONBOARDING_APPS`. | CURRENT logic; decision model replaced (section 4) |
| B5 | Disk state | `process/extensions/package-manager/PackageManagerService.ts`; `rootDir` = `<userData>/tomny-packages`; state in `installed.json` (`packageStore.ts`); payloads in `packages/<id>/<version>/`. Uninstall removes record and payload (packages.md). | CURRENT |
| B6 | Missing payload | `needs-download` state (`recordReconciliationFailure`). The automatic re-download and its startup call are gone: no reference to them remains under `packages/desktop/src`. Manual entry point implemented: `PackageManagerService.redownloadPackage` (install, then enable through admission), `library.restore`, and the Store detail button `store-product-redownload`. Tests: `storePayloadRedownload.test.ts`, `storeRecordCommitted.test.ts`. Copy in `settings.json` `needsDownloadAction` (vi-VN "Tải lại từ Store"). | CURRENT (state); manual entry point CURRENT (tested; no two-device E2E) |
| B7 | Revoked or removed | `PACKAGE_CATALOG_REVOKED` quarantine. Restore filters revoked and unavailable at read time only. | CURRENT |
| B8 | Repo-converted exclusion | `cloudPackageOf` and `isCloudRestorablePackage` exclude `local-built`, revoked and `unsigned-revoked`. `isRedownloadableStorePackage` requires `delivery === 'downloaded-package'` and a Store artifact. | CURRENT (client); Main path PARTIAL |
| B9 | Renderer session | `renderer/services/supabaseAuth.ts` stores the session in `localStorage` (`tomni_supabase_session`). Main has `process/services/security/accountSession/`, which the library path does not use. | Conflicts with [store-commerce.md](store-commerce.md) section 1 and AGENTS.md section 4; tracked as F1 |
| B10 | Entitlements | Ordinary-payment entitlements are in Main SQLite `StoreCommerceLedger`. No remote entitlement API ([store-commerce.md](store-commerce.md)). | BLOCKED for paid restore (P1) |

### Gaps

- **G1 Reporting bypass.** Only renderer-initiated mutations report. Uninstall through the extension strip (`process/integrations/connections/ipc/connectionBootstrap.ts`), the federation provider and the HTTP route never reach the account list. A crash between the native commit and the enqueue loses the report.
- **G2 Hard DELETE, no ordering.** A stale queued install can re-add an app another device removed later.
- **G3 "New account" inferred from emptiness.** An account that uninstalled everything is treated as new on a new device.
- **G4 Dismissal is a boolean.** Skip on one device hides every future suggestion on that device.
- **G5 Renderer token exposure** (B2, B9).

## 3. Requirements to status

| Spec | Requirement | Status | Note |
|---|---|---|---|
| 1 | First login of a brand-new account: choose and download default apps | PARTIAL | Needs onboarding record (G3) |
| 2 | Login on another device: offer to restore account apps (all, some or none) | PARTIAL | Replaced by the suggest prompt (section 4.2) |
| 3 | Same device, later login: nothing to download, nothing asked | CURRENT (unit) | Extras notice only (section 4.3) |
| 4 | Store install and uninstall reported; uninstall deliberate; manual re-download | PARTIAL | G1, G2; B6 manual entry point |
| 5 | Repo-converted packages never synced, never re-downloaded from Store | CURRENT (client), PARTIAL (Main) | Section 7 |

## 4. Behavior

### 4.1 Data

**Supabase, `public.user_package_library` (extend the existing table):**

| Column | Rule |
|---|---|
| `user_id`, `package_id` | Existing PK and FK; `package_id` regex and max 160 (existing) |
| `name` | 1 to 160 (existing) |
| `state` | `installed` or `removed`. A `removed` row is a tombstone. |
| `installed_version` | Semver, informational only |
| `trust` | `signed-store` or `signed-first-party`. A hint, never authority |
| `entitlement` | `free`, `sponsored` or `paid`. Intent only for paid (section 7). |
| `intent_at` | Time of the user action, taken in Main, clamped (5.3) |
| `device_id` | Random UUID per install. Not a hardware identifier. |
| `updated_at` | Set by trigger from the server clock. Clients cannot write it. |

**Supabase, new `public.user_package_onboarding`:** `user_id` (PK), `decision` (`installed` or `skipped`), `decided_at`. Owner-only RLS. Its only job is to tell a brand-new account from an existing one (G3).

**RPC `public.package_library_apply_intent(...)`:** `SECURITY INVOKER`, uses `auth.uid()`, validates every argument, applies only when `intent_at` is not older than the stored one (ties: larger `device_id` wins), refuses more than 500 `installed` rows per user, returns the stored row. Direct table writes are removed from `authenticated` after cut-over (Q10).

**Main-process local state** under `<userData>/tomny-packages/library/`, written atomically with corrupt-file backup:

| File | Content |
|---|---|
| `device.json` | Random device id |
| `outbox.json` | Pending intents per (account, package), coalesced, max 100 |
| `device-state.json` | Per account: declined package ids, extras-notice state, onboarding decision cache |

No file holds a token, a path or a permission.

### 4.2 Login: suggest missing apps (spec 2)

1. After sign-in, flush the outbox, then read the account list (installed rows) and the onboarding row.
2. No onboarding row: brand-new account, go to 4.4.
3. `missing` = account-list apps that are available in the verified catalog, not installed here (a `needs-download` record counts as present), and not in `declinedIds` for this device and account.
4. If `missing` is empty, show nothing.
5. Otherwise show a small prompt: "Tải các ứng dụng còn thiếu?" listing `missing` with checkboxes (default all checked). Buttons: "Tải ứng dụng đã chọn" and "Không tải". Unchecked items at confirm time are added to `declinedIds`. "Không tải" declines all of them.
6. Each chosen app: consent **P** if needed, then install, then enable (5.5). One failure does not stop the others. Failed items stay in the prompt for this session only.

### 4.3 Login: extra apps (spec 3)

1. Extra = installed Store apps on this device that are not in the account list.
2. Show a notice only: "N ứng dụng khác trên máy này chưa có trong danh sách tài khoản". No question, no removal, no upload.
3. Shown once per login. Dismissible.
4. A login with no missing and no extras shows nothing.

### 4.4 Brand-new account (spec 1)

1. No onboarding row means brand-new.
2. Show the first-login chooser with `DEFAULT_ONBOARDING_APPS`. Available = verified, compatible, not revoked. Unavailable rows are disabled with a reason. Apps already on this device show as "Đã cài trên máy" and are not reinstalled.
3. **CURRENT source (2026-12-03):** One onboarding dialog owns both app selection and system inventory. Quick Setup preselects all available missing defaults and retains existing AI settings; Custom Setup permits changing app selections and exposes Component Center and LocalVoicePanel actions inside the dialog. Optional AI downloads retain their existing explicit confirmation and prerequisite checks, and are not silently batched with app installs. The separate Layout QuickSetup modal and third Local AI Setup mode are removed. Unavailable app rows can be refreshed; failures are reported inline, and installed apps are not downloaded again on retry. Existing account restore suggestions and declines retain their separate decision semantics. Scope is first-login after successful authenticated account and package inventory reads; offline account failure does not create a new account. Cross-device onboarding write and packaged-machine verification remain PARTIAL.
4. Confirm: install the checked apps as in 4.2.6, then write `user_package_onboarding` (`installed`). Skip writes `skipped`.
5. An unreachable catalog or account keeps the onboarding unwritten. The account is never marked decided by a failure.

### 4.5 Account switch on the same device

Same rules as 4.2 and 4.3, for the new account. Apps installed under the previous account are extras for the new one (notice only). They are never removed and never uploaded. Declines are keyed by account, so switching back does not reset them.

### 4.6 Store install and uninstall reporting (spec 4)

1. Single reporting seam in Main: `PackageManagerService` emits a post-commit event after `installed.json` is written. A Main sync service subscribes. The renderer call is removed (G1).
2. Install: enqueue `installed`, then flush.
3. Uninstall: enqueue `removed` (tombstone), then flush. Only the account list changes. Other devices keep their copies (decision 6).
4. Only Store trust (`signed-store`, `signed-first-party`) with `delivery = downloaded-package` produces intents (section 7).
5. Crash repair at sign-in: an installed Store app missing from the account list gets an `installed` intent. An account-list `installed` app that is not on this device is left alone (it becomes a suggestion, not a removal).
6. Failure keeps the intent in the outbox. The Hub shows "Chưa đồng bộ danh sách ứng dụng. Sẽ thử lại khi có mạng." Disk is unchanged.

### 4.7 Manual re-download, needs-download and uninstall (spec 4)

1. **needs-download** (folder deleted outside the app): no automatic action. Store detail and Settings show "Tải lại từ Store". Clicking runs the normal install, with **P** if the permission set changed, then enables it (5.5).
2. **Gỡ** (uninstall): removes the record and payload (existing). Store then shows a normal Download. No prompt, no tombstone-driven action on this device.
3. **Re-install** is an ordinary Store install.
4. **Restore result codes** (`library.restore`, T6 follow-up). An app not on this device returns `INSTALL_REQUIRED`: the renderer runs the normal Store install with its consent step, and Main never installs an absent app. A `needs-download` app is re-downloaded and enabled; the result carries `enabled`, and when enabling fails, `enabled: false` with `enableError: ENABLE_FAILED`. Success never means "running" without reading `enabled`.
5. **Crash repair is per device** (T6 follow-up). A committed Store app is re-reported only when this device has no row for it, installed or removed. A tombstone written by this device is never re-added. Rows written by other devices do not block repair.

### 4.8 Offline and logout

- Offline launch: no account-list read, no prompt, no notice. Local apps keep working.
- Offline uninstall is allowed; its `removed` intent stays in the outbox.
- Logout: best-effort flush (3-second timeout). Remaining entries stay under that account and flush at its next sign-in. Packages stay installed. Logout never uninstalls (Q8).

## 5. Conflict and enable rules

1. **The account list is only a suggestion source.** It never changes disk on any device.
2. **Last intent wins.** Each write carries `intent_at` (user action time, from Main). A write applies only if not older than the stored one. Ties: larger `device_id`. Offline replays keep their original time.
3. **Clamp.** `intent_at` is accepted within [now minus 90 days, now plus 5 minutes]; outside it, the server uses `now()`.
4. **Tombstones** (`removed`) remove the app from suggestions until a newer `installed` intent arrives.
5. **Enable after restore or re-download.** The package is enabled after its install succeeds. This reuses the install-time consent **P**. Admission still runs in full: signature, compatibility, sandbox, runtime checks. If an enable check fails, the package stays installed and disabled with the failure reason shown. This replaces the earlier "enabling still needs approval" behavior in [packages.md](packages.md) (Q1).
 Amended after implementation (2026-10-16): this covers admission, compatibility and dependency failures. A payload verification failure during enable quarantines the package (existing rule, `PACKAGE_PAYLOAD_INCONSISTENT`) and it stays quarantined; it is not returned to installed-disabled. See 11.1.

## 6. Per-device settings (never synced)

The external MCP gateway settings are per device. They are not written to Supabase, the account list, or any file that syncs.

| Setting | Where it lives today | Rule |
|---|---|---|
| Public domain (`remote.stableMcpBaseUrl`, `stableWebuiBaseUrl`) | Main gateway config; edited in `renderer/pages/settings/ToolsSettings/ExternalMcpGatewaySettings.tsx` | Per device. Not synced. The domain is a host-of-domain question for Tier 2. |
| Local port | Default `127.0.0.1:47821` (`OMNI_GATEWAY_DEFAULT_PORT`, `process/omni-gateway/`) | Per machine. Not synced. |
| Bearer tokens (External MCP token, debug bridge tokens) | Main process (`omniGatewayExternalToken.ts`, in RAM with TTL) | Secret. Never synced, never shown in config snippets. Snippets use `<PASTE_TOKEN>`. |
| `tomny-omni-ide` MCP server entry | Written by the user into their MCP client config | Per device. Not part of this sync. |

**M1 requirement (task M1):** when a user saves a public domain that already appears on another connection on this device, show a warning. Detection is local only; Tier 1 has no cross-device view, so a domain used on another device is not detected. Tier 2 owns host-of-domain decisions.

## 7. Repo-converted and paid packages

**Repo-converted (spec 5).** `local-built` packages (from `/repotopackage`, GitHub, local folder, `.crx`/`.zip`, Chrome Web Store) never produce intents and are never restored or re-downloaded. The client path enforces this (`cloudPackageOf`). The Main path must enforce the same filter (Store trust and `delivery = downloaded-package`) before any intent. A "publish condition" means the package passed [publisherSubmissionBoundary.ts](../../packages/desktop/src/process/extensions/package-manager/publisherSubmissionBoundary.ts) and a Store-signed artifact exists under the same package id. Only then does its first Store install produce an intent (Q6). Local signing keys never produce intents.

**Paid apps (rule).** A purchase binds an entitlement to the **account**. The app is downloadable on that account's devices. An entitlement cannot be shared or transferred to another account; the design does not try to prevent this. No paid apps exist yet. Until a remote entitlement API exists (P1), `entitlement = paid` rows are suggestions only and are never installed automatically. The suggestion shows "Cần xác minh quyền mua để tải {{name}}".

## 8. Security

- **Authority.** A list row is a hint. Every install passes catalog signature, integrity, compatibility and consent **P**. A forged row can at most produce a suggestion for a verified Store app.
- **Enable** (5.5) does not bypass admission.

- **RLS.** Owner-only; `anon` no grants; `updated_at` and `removed_at` not client-writable; RPC uses `auth.uid()`.
- **Input bounds.** Package id regex and length, name ≤ 160, semver version, enumerated trust and entitlement, row cap, RPC payload cap. Names render as text only.
- **Minimization.** Only id, name, version, trust, entitlement, timestamps and a random device id. No hostnames, paths, permissions, app data, secrets or usage.
- **Token.** Main does not persist the renderer's access token. Its source is decided in Q2. Moving the renderer session out of `localStorage` is F1 (non-blocking). Until then, the exposure is limited by owner RLS and listed in [packages.md](packages.md).
- **Logs.** No tokens, no full rows; package ids only.
- **Advisors.** Run Supabase advisors after the migration; record the result in [packages.md](packages.md).

## 9. UI wording

Existing keys are kept where they fit. New keys go under `guid.hubHome.sync.*`. All strings go through i18n; run `bun run i18n:types` and `node scripts/check-i18n.js` after changes.

| Key | vi-VN | en-US | Status |
|---|---|---|---|
| `sync.suggestTitle` | Tải các ứng dụng còn thiếu? | Download missing apps? | new |
| `sync.suggestDescription` (`{{count}}`) | {{count}} ứng dụng trong tài khoản chưa có trên máy này. | {{count}} apps in your account are not on this device. | new |
| `sync.suggestConfirm` / `sync.suggestDecline` | Tải ứng dụng đã chọn / Không tải | Download selected / Not now | new |
| `sync.extrasNotice` (`{{count}}`) | {{count}} ứng dụng khác trên máy này chưa có trong danh sách tài khoản. | {{count}} other apps on this device are not in your account list. | new |
| `layout.firstLoginTitle` | Cài 5 ứng dụng mặc định | Install the five default apps | existing |
| `layout.firstLoginDescription` | Chào mừng đến với Tomny. Chọn ứng dụng mặc định muốn tải. Bạn có thể gỡ hoặc cài lại sau. | Welcome to Tomny. Choose default apps to download. You can uninstall and reinstall them later. | existing |
| `sync.queuedOffline` | Chưa đồng bộ danh sách ứng dụng. Sẽ thử lại khi có mạng. | App list not synced yet. Will retry when online. | new |
| `sync.entitlementNeeded` (`{{name}}`) | Cần xác minh quyền mua để tải {{name}}. | Verify your purchase to download {{name}}. | new |
| `settings.needsDownloadAction` | Tải lại từ Store | Download again from Store | existing |
| `sync.uninstallNotice` (`{{name}}`) | Gỡ {{name}}? Ứng dụng sẽ không tự tải lại. Bạn có thể tải lại từ Store bất cứ lúc nào. | Uninstall {{name}}? It will not download again automatically. You can download it again from Store any time. | new |

Copy rules: no package ids, paths or versions in prompts. Names are plain text, max 160 characters.

## 10. Edge cases

| Case | Behavior |
|---|---|
| Account list unreachable at login | No prompt, no notice. Never treated as brand-new. |
| Catalog unreachable at first login | Onboarding unwritten; retry later; catalog-read message (`guid.hubHome.layout.catalogReadFailed`). |
| Partial install failure | Per app; failed ones stay retryable in this session; disk unchanged for failures. |
| Consent cancelled | Treated as not selected; disk unchanged. |
| Enable check fails after install | Installed, disabled, reason shown. |
| Revoked package | Hidden from suggestions; disk package quarantined (existing). |
| Removed from catalog | Hidden from suggestions and from Download; the list row stays. |
| Declined app later updated | Still declined on this device; Store shows Download. |
| Two windows on one device | One Main sync service serializes all flushes. |
| Wrong device clock | Clamp (5.3). |
| Renderer crash after install | Main emits the event; the renderer is not involved. Crash repair (4.6.5). |
| Renderer localStorage cleared | Old outbox lost; one-time import (Q9). |
| Over 500 installed rows | RPC refuses with `LIBRARY_LIMIT`; the UI says so. |
| Account deleted | Cascade deletes rows; local `device-state.json` for it is ignored and purged on the next sign-in. |

## 11. Implementation tasks

Each task edits only its allowlist. Shared files belong to the Integrator (AGENTS.md section 8). Subagents use `claude-haiku-5-5`, effort **high** for security-sensitive tasks and **medium** otherwise. Note: uncommitted edits exist in `PackageManagerService.ts` and `packageBridge.ts`; rebase on them, do not overwrite.

| ID | Owner | Effort | Task | Allowlist | Depends | Acceptance |
|---|---|---|---|---|---|---|
| T1 | Integrator | high | Migration: new columns, enums, trigger, column grants, onboarding table, RPC, row cap, retention function (not scheduled) | `database/migrations/20261017_user_package_library_v2.sql` (new) | Q1 to Q4 | Applies on a branch; RLS matrix passes; advisors clean |
| T2 | Integrator | medium | Shared contract types, parsers, bounds, clamp | `packages/desktop/src/common/packages/libraryContract.ts` (new); `tests/unit/package-manager/libraryContract.test.ts` (new) | T1 | Out-of-range input rejected; tsc clean |
| T3 | Subagent | high | Main sync client: RPC, snapshot, onboarding read; host allowlist; token never persisted by Main | `packages/desktop/src/process/extensions/package-manager/library/accountLibrarySync.ts` (new) | T2, Q2 | Mocked-fetch test: no token in results or logs |
| T4 | Subagent | high | Outbox: coalescing, bounds, atomic write, corrupt backup, one-time import (Q9) | `.../package-manager/library/syncOutbox.ts` (new) | T2 | Unit tests pass |
| T5 | Subagent | high | Device id and per-account device state (declined ids, extras notice, onboarding cache) | `.../package-manager/library/deviceState.ts` (new) | T2 | Decline persists per account; account switch keeps declines |
| T6 | Integrator | medium | Main wiring: post-commit subscription, sign-in suggest data, crash repair, IPC handlers, enable after restore or re-download | `packages/desktop/src/process/extensions/package-manager/packageBridge.ts` | T3, T4, T5, T7, T8 | Seam tests in section 12 pass |
| T7 | Integrator | medium | IPC channels and schemas: `library.snapshot`, `library.decline`, `library.restore`; sender validation | `packages/desktop/src/common/adapter/ipcBridge.ts`; preload registration | T2 | Sender validation test passes |
| T8 | Subagent | medium | Post-commit install and uninstall events; explicit manual re-download entry point `redownloadPackage(id)`; enable after successful install when asked; confirm no automatic re-download path remains | `packages/desktop/src/process/extensions/package-manager/PackageManagerService.ts` | T0 decisions | Unit tests: no automatic re-download; manual works; enable runs admission |
| T9 | Subagent | medium | Pure decision function: returns `first-login`, `suggest` (with `missing`) or `none`, plus extras count | `packages/desktop/src/renderer/pages/hub/libraryPromptDecision.ts` (new) and its test (new) | T2 | Table tests (section 12) pass |
| T10 | Subagent | medium | Prompts: first-login chooser, suggest prompt, extras notice, decline; no network calls from the component | `packages/desktop/src/renderer/pages/hub/PackageRestoreOnboarding.tsx` | T7, T9, T11 | All states render; i18n check passes |
| T11 | Integrator | medium | i18n strings (vi-VN and en-US first) and key types | `packages/desktop/src/renderer/services/i18n/locales/{vi-VN,en-US}/guid.json`; `i18n-keys.d.ts` | - | `bun run i18n:types`; `node scripts/check-i18n.js` |
| T12 | Subagent | medium | Reduce renderer client to IPC calls; remove renderer sync call | `packages/desktop/src/renderer/pages/hub/cloudPackageLibrary.ts`; `packages/desktop/src/renderer/pages/hub/packageClient.ts` | T7 | No direct PostgREST call from renderer |
| T13 | Subagent | medium | Store detail: "Tải lại từ Store" for `needs-download`; uninstall notice | `packages/desktop/src/renderer/pages/hub/StoreProductDetail/` (existing files only) | T8, T11 | Button runs the normal install; keys present |
| T14 | Integrator | medium | Mount gating: prompts only after sign-in and state ready | `packages/desktop/src/renderer/pages/guid/shell/HubShell.tsx` | T10 | Unit and manual check |
| T15 | Subagent | medium | Tests (section 12); change the DELETE assertion to a `removed` upsert | `tests/unit/package-manager/*`; `tests/integration/package-manager/*` | T3 to T10 | Suite green |
| T16 | Integrator | high | Two-device E2E harness, packaged Electron, two `userData` roots | `tests/e2e/` (new harness) | T6 to T14 | Run recorded with exit codes |
| T17 | Integrator | - | Update canonical docs after evidence: [packages.md](packages.md) rows 18 to 19 and B6; [store-commerce.md](store-commerce.md) paid rule | `docs/platform/packages.md`; `docs/platform/store-commerce.md` | T16 | Labels match evidence |
| M1 | Subagent | medium | Duplicate-domain warning on this device | `packages/desktop/src/renderer/pages/settings/ToolsSettings/ExternalMcpGatewaySettings.tsx` | - | Warning shows; no synced data |
| F1 | Integrator | high | **Follow-up, non-blocking.** Move renderer Supabase session out of `localStorage` into Main | `packages/desktop/src/renderer/services/supabaseAuth.ts`; `packages/desktop/src/renderer/hooks/context/AuthContext.tsx` | Q2 | No `tomni_supabase_session` in renderer; sign-in tests pass |
| P1 | - | - | **Later, BLOCKED.** Paid restore and download verified against a remote entitlement API | - | Store entitlement API | Do not start |

Order: T1, then T2 and T11 (parallel), then T3 to T5 and T7 and T8, then T6, T9, then T10, T12, T13, T14, then T15, T16, T17. M1 and F1 run independently.

### 11.1 Task status (evidence 2026-10-16)

Labels: **IMPLEMENTED-TESTED** = code exists and its unit or integration tests pass in the review run. **WRITTEN** = file exists but was not run against its target. **NOT RUN** = no evidence.

Review run: 17 library-related test files (`tests/unit/package-manager/` library, ipc, cloud and StoreProductDetail tests; `tests/unit/renderer/hub/PackageRestoreOnboarding.dom.test.tsx`; `tests/integration/package-manager/` libraryAccountSync, storeRecordCommitted, storePayloadRedownload, storeTwoDeviceIsolation, cloudAccountLibrary, quarantinedRemoval, firstPartySelfHeal). Result: 264 tests passed. Vitest exit code is 1 because of one unhandled error in the PackageRestoreOnboarding DOM test (Arco `Message`). The full suite was not run for this status.

| ID | Status | Evidence and gap |
|---|---|---|
| T1 | WRITTEN, NOT APPLIED | `database/migrations/20261017_user_package_library_v2.sql`. Its header says it is not applied to any project. RLS matrix, last-write-wins ordering, clamp, row cap and advisors (section 12) not run. |
| T2 | IMPLEMENTED-TESTED | `packages/desktop/src/common/packages/libraryContract.ts`; `libraryContract.test.ts` passes. |
| T3 | IMPLEMENTED-TESTED (mocked fetch) | `library/accountLibrarySync.ts`. The test asserts no token in results, errors, bodies or console output. No live Supabase call. |
| T4 | IMPLEMENTED-TESTED | `library/syncOutbox.ts`; `syncOutbox.test.ts` passes. One-time legacy import (Q9) is covered by `libraryAccountSync.test.ts`. |
| T5 | IMPLEMENTED-TESTED | `library/deviceState.ts`; `deviceState.test.ts` passes. |
| T6 | IMPLEMENTED-TESTED | `packageBridge.ts`: post-commit subscription, snapshot, per-device crash repair, restore. `libraryAccountSync`, `storeRecordCommitted` and `storeTwoDeviceIsolation` (two-root fixture) pass. |
| T7 | IMPLEMENTED-TESTED | Channels are `LIBRARY_SYNC_CHANNELS` in `libraryContract.ts`, exposed on the preload `accountLibrary` bridge with Main handlers in `packageBridge.ts`. `ipcBridge.ts` adds only the `library-queue-changed` event. Sender validation: `libraryAccountIpc.test.ts`. |
| T8 | IMPLEMENTED-TESTED | `PackageManagerService.ts`: post-commit events, `redownloadPackage` with enable through admission. No startup re-download (`storePayloadRedownload.test.ts`). |
| T9 | IMPLEMENTED-TESTED | `renderer/pages/hub/libraryPromptDecision.ts`; table test passes. |
| T10 | IMPLEMENTED, TEST CAVEAT | `PackageRestoreOnboarding.tsx`. Assertions pass, but an unhandled Arco `Message` error (`ReactDOM.render` is not a function under the test environment) makes the run exit 1. Fix the test environment before calling the gate green. |
| T11 | IMPLEMENTED; i18n check PASSES | `sync.*` keys in `en-US` and `vi-VN` `guid.json`. `node scripts/check-i18n.js` passes with warnings. `bun run i18n:types` not run in this review. |
| T12 | IMPLEMENTED-TESTED | `renderer/pages/hub/cloudPackageLibrary.ts` is an IPC client and calls no PostgREST endpoint. `cloudPackageLibrary.test.ts` and `cloudPackageLibraryIpc.test.ts` pass. `packageClient.ts` was not re-read in this review. |
| T13 | IMPLEMENTED-TESTED | `StoreProductDetail/index.tsx`: `store-product-redownload` button for `needs-download`; uninstall notice (`sync.uninstallNotice`). `StoreProductDetail.dom.test.tsx` passes. |
| T14 | IMPLEMENTED, NO TEST | Gate in `HubShell.tsx` (`user?.id && packageLibraryReady`). No dedicated test; manual check not run. |
| T15 | PARTIAL | Library test files written and passing (above). The DELETE assertion became a `removed` tombstone check in `cloudAccountLibrary.test.ts`. Full suite not run. |
| T16 | NOT RUN | No two-device E2E harness exists. `tests/e2e/` holds only the existing single-app feature specs. |
| T17 | THIS CHANGE | `packages.md` rows 18 and 19; `store-commerce.md` paid binding section; this status section. |
| M1 | IMPLEMENTED, NOT TESTED | `ExternalMcpGatewaySettings.tsx`: `findDuplicateDomainOwner` and the `settings.externalMcpDuplicateDomain` warning. No test references it. Same device only (Q13). |
| F1 | NOT STARTED | `renderer/services/supabaseAuth.ts` still stores `tomni_supabase_session` in `localStorage`. Non-blocking. |
| P1 | BLOCKED | No remote entitlement API. |

**Implemented behavior notes (tested):**

- **Enable failure.**
  - Admission, compatibility or dependency failure during enable: the package stays installed and disabled, and `lastError` is recorded (section 5.5). Covered by `storeRecordCommitted.test.ts`.
  - Payload verification failure during enable: the existing quarantine applies (`rejectRuntimeVerificationFailure`, `PACKAGE_PAYLOAD_INCONSISTENT`). The package stays quarantined and is not returned to installed-disabled. Section 5 rule 5 is amended to match. Covered by `storeRecordCommitted.test.ts` ("keeps a package disabled and quarantined when the enable step rejects its payload").
  - Restore path: a download that succeeds but whose enable fails returns `enabled: false` with `enableError: ENABLE_FAILED`. The raw error is not returned.
- **INSTALL_REQUIRED.** An app not on this device returns `INSTALL_REQUIRED`. The renderer then runs the normal Store install with its consent step. Main never installs an absent app and downloads nothing for it (`libraryAccountSync.test.ts`).
- **Per-device repair.** Crash repair reads only this device's rows (by device id). It re-reports a committed Store install when this device has no row for it, installed or removed. A tombstone this device wrote is never re-added. Rows written by other devices do not block repair (`libraryAccountSync.test.ts`).

**Open item: directory limit (not fixed in T17).** AGENTS.md section 5 allows at most ten direct children per source directory. Current counts, each including files added by this work:

- `packages/desktop/src/process/extensions/package-manager/`: 13 (includes new `library/`).
- `packages/desktop/src/common/packages/`: 17 (includes new `libraryContract.ts`).
- `packages/desktop/src/renderer/pages/hub/`: 15 (includes new `libraryPromptDecision.ts`).

These need a split by responsibility in a separate change. Do not fix them inside T1 to T17.


## 12. Test plan

**Unit** (`tests/unit/package-manager/`):

- `libraryPromptDecision` table: brand-new account gives `first-login`; onboarding row present with an empty list gives `none`; account has missing available apps gives `suggest`; all present gives `none`; declined ids are excluded; `local-built` and revoked rows are ignored; `needs-download` counts as present; extras count is correct and never produces a question.
- Outbox: coalescing, max 100, per-account isolation, corrupt-file backup, no token in the file.
- Device state: declines persist per account; account switch keeps declines for the first account.
- Contract parser: clamp, tombstone precedence, enum and regex bounds.

**Integration** (`tests/integration/package-manager/`):

- Reporting seam: install and uninstall from each caller (renderer IPC, extension strip, federation, HTTP) produce exactly one intent; repo-converted produces none.
- Uninstall on device A leaves device B's files and record untouched in a two-root fixture.
- Crash after `installed.json` commit and before enqueue: crash repair emits the missing intent.
- No automatic re-download on startup; manual re-download works; enable after restore runs admission and a failing check leaves the package installed and disabled.
- Partial failure and cancelled consent leave disk unchanged for failed items.

**Database** (branch of the Supabase project): RLS matrix (owner read and write; other user denied; `anon` denied; direct write denied after cut-over); LWW ordering; clamp; row cap; trigger sets `updated_at`; retention job.

**Two-device E2E** (T16, packaged Electron, two `userData` roots, one account): device A installs an app; device B signs in and is offered the app; B accepts; B uninstalls; A keeps the app and the account list shows the removal. Required before packages.md can say "two-device flow proven".

**Gates** per [AGENTS.md](../../AGENTS.md) section 7: `bun run lint`, `bun run format:check`, `bunx tsc --noEmit`, `bun run test`. Renderer text also needs `bun run i18n:types` and `node scripts/check-i18n.js`.

## 13. Future plans (no tasks)

- **Tier 2:** one host device plus guest devices sharing capabilities. Needs its own design. Open questions: which device hosts the gateway, how a domain is assigned to a host, and how guests authenticate. The domain question in section 6 belongs here.
- **Tier 3:** per-component hosts (for example IDE on device A, browser on device B) reached over the local network. Needs its own design, network trust model and failure handling.

Nothing in Tier 1 should block these. Tier 1 keeps per-device state local and per-device settings out of sync.

## 14. Open questions

- **Q1 Enable after install.** Recommended: enable reuses the install consent and runs full admission; a failed enable check leaves the package installed and disabled with a reason. This changes the earlier "enabling still needs approval" note in packages.md. Confirm before T8.
- **Q2 Token source for Main sync.** Which session can Main see at sign-in? Recommended: Main uses its own session if sign-in populates it; otherwise the renderer passes the access token per call over validated IPC and Main never persists it. Decides T3.
- **Q3 Default selection in first login.** Recommended: all available apps checked.
- **Q4 Retention and age.** Recommended: `removed` rows deleted after 180 days; outbox entries older than 90 days dropped with a diagnostic.
- **Q5 Extras notice frequency.** Recommended: once per login, dismissible.
- **Q6 Repo-converted promotion identity.** Recommended: same package id only, and only after Store publication.
- **Q7 Restore version.** Recommended: newest compatible signed release from the current catalog.
- **Q8 Logout.** Recommended: best-effort flush with a 3-second timeout; packages stay installed.
- **Q9 Old renderer outbox.** Recommended: one-time import on first Main start, then delete the old key.
- **Q10 Old client compatibility.** Recommended: keep direct writes until a minimum-version gate is in place, then revoke them.
- **Q11 Row cap.** Recommended: 500 installed rows per user.
- **Q12 Revoked and removed-from-catalog rows.** Recommended: keep the row, hidden from suggestions, so a republished package reappears.
- **Q13 Duplicate-domain warning scope.** Recommended: same-device check only (M1). Cross-device detection is out of Tier 1.

## 15. Document conflicts to resolve

- [store-commerce.md](store-commerce.md) section 1 says session material belongs in Main or OS storage. The renderer currently stores it in `localStorage` (B9). Tracked as F1.
- [packages.md](packages.md) rows 18 to 19 describe a startup re-download and "enabling still needs approval". This design replaces both (decision 7, decision 8, Q1). Update packages.md in T17.
 Done 2026-10-16: rows 18 and 19 updated. Lines 37 to 38 of packages.md still say that enabling a package recovered from quarantine at startup needs the normal approval. That path is startup self-recovery, not restore, so the text was kept; decide whether it should change.
- `tests/integration/package-manager/cloudAccountLibrary.test.ts` asserts a hard DELETE. It changes to a `removed` upsert (T15).
