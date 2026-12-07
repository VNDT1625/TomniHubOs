# Desktop-1 — checkpoint, provider waves and Cloud v1 handoff (2026-12-07)

## Connector and checkpoint status

- Tomny MCP was reachable at 20:42 local time: a read of `modelSourceCatalog.ts` returned source lines 1–35. No 401 was returned in this session.
- Initial shared worktree status: `main...tomny/main [ahead 108]`; many files were modified/untracked by other workstreams. No bulk staging was used.
- Selected Desktop-1 checkpoint files only: MessageThinking renderer + DOM test, model gateway reasoning stream + test, unified model-source catalog + test (6 files).
- On shared main: `f3ebb3669` — `feat(desktop): add thinking display and unified model sources`.
- To avoid pushing 108 unrelated main commits, the commit was cherry-picked into a separate clean worktree based on backup `7e7fddde4`.
- Published backup commit: `83aac95d56baeef73a68d877e6037fc8e656034a`.
- Self-verification: backup worktree `git log` showed `83aac95d5 → 7e7fddde4`; remote `git ls-remote tomni-agent-os-private refs/heads/backup/desktop-20261207` returned the exact full SHA `83aac95d56baeef73a68d877e6037fc8e656034a`.

## Unit-test evidence

- Thinking DOM: `tests/unit/renderer/messageThinking.dom.test.tsx` — 7/7 PASS.
- Responses / Chat Completions gateway reasoning: `tests/unit/tomni-gateway/modelRoutes.test.ts` — 16/16 PASS, including text-first then reasoning and no-reasoning cases.
- Four-source catalog: `tests/unit/agentChat/modelSourceCatalog.test.ts` — 4/4 PASS.
- Combined checkpoint round: 37/37 PASS across those 3 suites plus hosted service suite (9 then-current tests); the 37 includes 16 gateway, 7 thinking, 4 catalog, 10 hosted before the final hosted additions. The final combined five-suite run after hosted/OAuth changes: 44/44 PASS.
- OAuth first-wave mock: `tests/unit/security/providerOAuthFirstWave.test.ts` — 6/6 PASS.
- Hosted Cloud v1 client: `tests/unit/tomni-gateway/tomnyHostedModelSource.test.ts` — 11/11 PASS after the Cloud contract update.
- Saved provider discovery client: `tests/unit/settings/providerDiscoveryClient.test.ts` — included in 14/14 pass group below.
- Native provider discovery bridge: `tests/unit/security/providerDiscoveryBridge.test.ts` — included in 14/14 pass group below.
- ModelCheckResult: `tests/unit/settings/ModelCheckResult.dom.test.tsx` — 4 tests.
- Combined discovery + ModelCheckResult run: 14/14 PASS across 3 files (ModelCheckResult 4 tests; discovery client + native bridge account for the remaining 10).
- `tests/integration/catalog/tomniAgentCatalogCutover.test.ts`: 5/6 PASS. The remaining assertion is Desktop-3-owned `ModelModalContent.tsx` source formatting: the actual call is `testSavedProviderModel(platform.id,modelName)`, while the test expects a space after the comma. The call itself exists and the hook implementation is independently tested. No Desktop-3 file was changed.

## Four-source catalog boundary

The committed catalog data model supports `api-key`, `oauth`, `local`, and `tomny-hosted`:
- Saved API-key and OAuth provider records map to one model record shape.
- Local adapter is intentionally empty/not-ready until the separate Local runtime is integrated.
- Hosted models map into the shared model record with capability and TOM pricing fields.

The model-source catalog is a data contract and tested mapping layer, not yet a completed chat-selector UI. The hosted client is Main-owned, but Main↔Renderer hosted IPC, persistent hosted selection, and visible price/balance controls remain unimplemented. Do not describe the four-source UI as finished.

## Cloud contract source and repository clarification

The GitHub connector search found `VNDT1625/tomny-cloud` as an empty repository (size 0); the files could not be fetched from that repository. The actual Cloud v1 contract and fixtures were fetched through GitHub from `VNDT1625/tomni-hub-agent-os`, ref `backup/cloud-20261207`, associated with Cloud checkpoint `4efddb43a`. No Cloud code was modified.

Files read:
- `cloud/contracts/tomny-hosted-models-v1.md`
- `cloud/contracts/tomny-hosted-models-v1.schema.json`
- `cloud/test/fixtures/tomny-hosted/catalog.json`
- `cloud/test/fixtures/tomny-hosted/balance.json`
- `cloud/test/fixtures/tomny-hosted/errors.json`
- `cloud/test/fixtures/tomny-hosted/invoke-success.json`
- `cloud/test/hosted-model-contract.test.mjs`

### Desktop contract expectation (for Cloud to compare at node 274)

1. `GET /v1/models/tomny-hosted`
   - Requires Supabase Bearer access token.
   - Response: `{version, currency:"TOM", pricingUnit:"TOM/1K_TOTAL_TOKENS", rounding:"CEIL_TO_0.000001_TOM", models:[{id,name,capabilities:{thinking,vision,tools},pricing:{unit,priceTOM}}]}`.
   - Empty `models:[]` is valid and means no operator-approved model is available. Desktop helper returns `no-approved-models`; selector UI still needs to render that state.
2. `GET /v1/billing/tom-balance`
   - Response: `{balanceTOM,currency:"TOM",updatedAt}`.
   - Wire values are TOM with six decimal precision. Ledger minor units are integer microTOM: 1 TOM = 1,000,000 microTOM. Desktop validates six-decimal amounts and exports `toTomMicroUnits` for exact conversion. UI display remains pending; do not show fixture values as live balances or prices.
3. `POST /v1/models/tomny-hosted/{id}/invoke`
   - Requires `Idempotency-Key`, 8–128 printable ASCII characters, account-scoped.
   - Body: `{messages:[{role:"system"|"user"|"assistant",content}],maxOutputTokens:1..8192}`.
   - Success: `{ok:true,model:{id},output:{role:"assistant",content},usage:{inputTokens,outputTokens,totalTokens},charge:{currency:"TOM",unit:"TOM/1K_TOTAL_TOKENS",reservedTOM,chargedTOM,refundedTOM,balanceTOM}}`.
   - Cloud reserve → settle actual usage → refund unused amount. Provider failure or invalid usage releases full reservation. Same key + same canonical request replays stored result without second debit; same key + different request is 409. Never automatically retry an uncertain provider outcome.

### Error mapping implemented in Desktop

| HTTP | Cloud error | Desktop stable code |
|---:|---|---|
| 400 | `IDEMPOTENCY_KEY_REQUIRED` | `TOMNY_HOSTED_REQUEST_INVALID` |
| 400 | `INVALID_MODEL_REQUEST` | `TOMNY_HOSTED_REQUEST_INVALID` |
| 401 | `UNAUTHORIZED` | `TOMNY_HOSTED_AUTH_REQUIRED` |
| 404 | `TOM_ACCOUNT_NOT_FOUND` | `TOMNY_HOSTED_ACCOUNT_NOT_FOUND` |
| 404 | `HOSTED_MODEL_NOT_FOUND` | `TOMNY_HOSTED_MODEL_NOT_FOUND` |
| 402 | `TOM_INSUFFICIENT_BALANCE` | `TOM_INSUFFICIENT_BALANCE` plus `balanceTOM` and `estimatedPriceTOM` |
| 409 | `IDEMPOTENCY_KEY_REUSED` | `TOMNY_HOSTED_IDEMPOTENCY_CONFLICT` |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | `TOMNY_HOSTED_IDEMPOTENCY_IN_PROGRESS` |
| 503 | `HOSTED_PROVIDER_UNAVAILABLE` | `TOMNY_HOSTED_PROVIDER_UNAVAILABLE` |
| 502 | `PROVIDER_USAGE_INVALID` | `TOMNY_HOSTED_PROVIDER_USAGE_INVALID` |

The Desktop client uses Main-owned Supabase session credentials only; Renderer never receives the bearer token. It generates a UUID idempotency key via `createTomnyHostedIdempotencyKey()`; callers must retain and reuse the same key for exact retries. Amounts are validated to six decimal places and can be converted to integer microTOM. Empty catalog is explicitly represented as `no-approved-models`.

### Contract/fixture discrepancies to resolve at node 274

- Cloud contract/schema include `400 INVALID_MODEL_REQUEST` and `502 PROVIDER_USAGE_INVALID`, but `errors.json` currently contains neither fixture. Desktop tests both mappings; please add both to the Cloud fixture and contract test.
- Cloud fixture catalog has two synthetic models; production config is intentionally empty. Desktop must not expose fixture names/prices as production models.
- `invoke-success.json` is synthetic and is not a live balance, price offer, or proof of a debit.
- Contract says API values are TOM, ledger is microTOM. Desktop converts TOM values to integer microTOM for exact internal comparisons; visible UI still needs to label the unit clearly and must not confuse a microTOM integer with a TOM amount.
- Cloud contract says a fresh UUID for each user-initiated logical invocation, reuse only for exact retries. Desktop exposes a UUID helper and accepts the caller-retained key. Confirm Cloud's canonical request hashing and replay response schema match the fixture.

### Hosted unit-test evidence

`tests/unit/tomni-gateway/tomnyHostedModelSource.test.ts` — 11/11 PASS:
- secure HTTPS origin and authenticated Main session
- catalog parsing, empty catalog/no-approved-models, selected/default model
- TOM balance with microTOM precision
- invoke route, request body, UUID-compatible idempotency key
- 400/401/402/404/409/502/503 mappings and insufficient-balance details
- network failure, account-switch protection, malformed response, invalid input before egress

No Cloud endpoint was live-called, no hosted model was enabled, no real balance was read, and no TOM was reserved/debited.

## OAuth coverage matrix — 30 scoped entries

Scope is the 28-entry vendored 9Router reference list plus Tomny's ChatGPT and Gemini API entries. OpenRouter and Vertex AI remain separate additional catalog entries, outside this 30-row parity matrix.

Legend:
- **Adapter + provider mock**: provider-specific adapter plus explicit mocked token flow test exists in the current repository.
- **Adapter + suite coverage**: adapter/config exists and the shared PKCE/device/browser suite covers the underlying transport; no provider-specific token endpoint mock was added in this round.
- **Conditional / approval**: keep disabled until provider-owned client/project registration and approval are supplied.
- **Native / restricted / API key**: do not invent third-party OAuth model access; use the official native agent or API-key route.

| # | Provider | Wave/status | Evidence / outstanding requirement |
|---:|---|---|---|
| 1 | Claude | Separate linked billing; not Claude Code OAuth | Claude Platform linked-billing server/Desktop route is separate; approved deployment/live verification remains. Keep Anthropic API key as direct route |
| 2 | Codex | Wave 1 — adapter + provider mock | PKCE adapter accepts a user-owned client ID/optional secret; no default ID. Do not reuse the Codex CLI client ID. OpenAI's documented open-source app path is Sign in with ChatGPT dynamic registration, already kept separate under ChatGPT; a static Codex client must be issued/approved for this app before live use |
| 3 | xAI | Wave 1 — adapter + provider mock | PKCE preset and first-wave token mock; user-owned client ID is accepted. No public xAI third-party OAuth app-registration guide was found; do not use an API key or another app's client ID as the OAuth client ID |
| 4 | Grok CLI | Wave 1 — adapter + provider mock | Separate device flow and first-wave mock; user-owned client ID is now accepted from the protected vault. Environment-provided client ID still requires explicit deployment approval; no callback is used by device flow; never reuse xAI API OAuth client |
| 5 | Muse | Wave 2 — adapter + suite coverage | Device preset verified; provider-specific preset test added in `providerWave2DevicePresetCoverage.test.ts` (3 assertions across the file); approved Meta/Muse client and eligibility required; no live validation |
| 6 | Gemini CLI | Native / restricted | Use official Gemini CLI agent or Gemini API; no third-party Code Assist OAuth relay |
| 7 | Antigravity | Native / restricted | Official harness only; do not export OAuth entitlement to raw model API |
| 8 | iFlow | Wave 2 — adapter + provider test (3/3 PASS) | `iflowOAuthClient.test.ts`; approved client ID + secret/approval required; suite currently lives in shared snapshot `31e2d3e94` rather than a separate per-provider commit |
| 9 | Qoder | Native ACP | Official Qoder ACP sign-in, not generic model OAuth |
| 10 | Qoder CN | Native ACP | Separate official CN ACP sign-in, not generic model OAuth |
| 11 | GitHub Copilot | Wave 1 — adapter + provider mock | Device flow, first-wave mock, GitHub identity validation; user creates a GitHub OAuth App and enables Device Flow. Client ID is saved in the local protected vault; device flow has no redirect callback |
| 12 | Kiro | Native / restricted | Supported Kiro native/ACP interface only; no subscription-token relay |
| 13 | Cursor | Native ACP | Official Cursor CLI/ACP sign-in; not raw model OAuth |
| 14 | Kimi | Wave 1 — adapter + provider mock | Device preset and first-wave token mock; adapter accepts a user-supplied client ID. Official Kimi Code docs describe managed device login but no third-party OAuth app-registration portal; no default/internal Kimi Code ID is reused |
| 15 | KiloCode | Wave 2 — adapter + provider test (2/2 PASS) | `kiloDeviceOAuthClient.test.ts`; provider approval required for external device flow; suite currently lives in shared snapshot `31e2d3e94` rather than a separate per-provider commit |
| 16 | Cline | Wave 2 — adapter + provider test (5/5 PASS) | Official SDK device flow and `clineOAuthClient.test.ts`; live account entitlement/inference deferred; suite currently lives in shared snapshot `31e2d3e94` rather than a separate per-provider commit |
| 17 | ClinePass | Wave 2 — conditional adapter | Catalog preset exists; provider reference reports inference HTTP 401 for this extension OAuth lane. Keep disabled pending provider fix/approval |
| 18 | GitLab Duo | Wave 2 — adapter + provider test (4/4 PASS) | PKCE + identity + inference grant checks in `gitlabDuoOAuthClient.test.ts`; Duo chat REST is not a general third-party model relay API; suite currently lives in shared snapshot `31e2d3e94` |
| 19 | CodeBuddy CN | Wave 2 — adapter + provider test (5/5 combined suite) | `codeBuddyBrowserOAuthClient.test.ts`; current reference supports conditional regional API-key routing, not personal browser OAuth approval; shared snapshot `31e2d3e94` |
| 20 | CodeBuddy International | Wave 2 — adapter + provider test (5/5 combined suite) | Separate regional browser config in `codeBuddyBrowserOAuthClient.test.ts`; provider approval required, not personal browser OAuth parity; shared snapshot `31e2d3e94` |
| 21 | Kimchi | Wave 2 — adapter + provider test (3/3 PASS) | `kimchiBrowserOAuthClient.test.ts`; provider-issued token semantics/refresh require live validation; suite currently lives in shared snapshot `31e2d3e94` rather than a separate per-provider commit |
| 22 | Trae | Native ACP | Official TraeCode CN ACP preset; no approved third-party model contract |
| 23 | Windsurf | Native ACP | Devin CLI successor ACP preset; no legacy Windsurf subscription/model OAuth parity |
| 24 | Zed | API key / Gateway client | Can use a scoped Tomny Gateway key; not Zed-hosted model OAuth |
| 25 | Z.ai GLM Coding | Wave 1 — conditional adapter + provider test | This is a provider-specific project-token flow, not a generic OAuth client-ID flow. It requires approved `clientType`/`keyName` plus the dedicated project key; the current adapter deliberately rejects ZCode identity values. Do not display a generic Client ID field or mint/copy a project key |
| 26 | MiniMax Code CN | Wave 2 — adapter + suite + preset test | CN device preset test confirms `.cn` endpoint; shared device suite covers PKCE/device-code polling; client registration and live validation required |
| 27 | MiniMax Code Global | Wave 2 — adapter + suite + preset test | Global device preset test confirms `.io` endpoint differs from CN; separate client registration; do not mix regional credentials |
| 28 | Nous Portal | Wave 2 — adapter + suite + preset test | Nous-specific catalog preset test added; shared device flow covers polling and inference-key minting; registered Nous client and live validation required |
| 29 | ChatGPT | Wave 1 — existing adapter + prior acceptance | PKCE adapter; prior acceptance recorded 31/31 across four suites (7/7, 11/11, 9/9, 4/4); no live re-consent in this round |
| 30 | Gemini API | Wave 1 — adapter + provider mock | PKCE preset and first-wave token mock; user creates a Google Cloud OAuth client with application type Desktop app. Client ID required, client secret optional for public desktop clients, quota project required by current Tomny config |

### Out-of-matrix decision — Microsoft / Azure

- **Microsoft Graph OAuth is not a model-provider adapter**: it authorizes access to Microsoft 365 data and does not grant a general model-inference endpoint.
- **Azure OpenAI is technically supportable as a separate adapter**, but only when a specific Azure resource is selected and supplied: resource endpoint, deployment name, API version, tenant/app registration and the required Azure role/scope (or an Azure OpenAI API key). This is not generic Microsoft-account OAuth and must not reuse Microsoft 365 Copilot subscription tokens.
- Decision for this 30-entry matrix: **no generic Microsoft model OAuth row and no adapter enabled**. Revisit as a distinct Azure OpenAI provider only after Thuận selects an Azure resource and supplies its approved configuration.

### OAuth wave 2 verification — 2026-12-07 21:xx

- Six provider-specific suites re-run together: **6 files, 22/22 PASS** — iFlow 3/3, KiloCode 2/2, Cline 5/5, GitLab Duo 4/4, CodeBuddy CN + International 5/5 combined, Kimchi 3/3.
- The six provider-specific test files currently originate from the existing shared snapshot commit `31e2d3e94`; they are separate test files but **were not first introduced as six separate commits**. This loop does not rewrite that shared history. Per-provider incremental fixes from this checkpoint must be committed separately going forward.
- Additional device preset checks added for Muse, MiniMax CN/Global and Nous. These validate provider-specific catalog identity/endpoints; they do not replace live provider sign-in or inference.
- ClinePass remains disabled. No provider app registration, approval, consent or live token exchange was performed.

### Hosted Desktop integration — implementation checkpoint

- Main-only Cloud v1 source is registered behind a typed Main IPC bridge for catalog, balance and selection. Chat invoke stays inside the existing Main provider execution broker (there is deliberately no direct Renderer-to-hosted-invoke channel). Every exposed IPC operation checks the trusted renderer sender and the current online Tomny account.
- Hosted model selection is stored in the account-bound model-selection vault under target `tomny-hosted`; on chat restore, the saved model is checked against the current Cloud catalog before selection is restored.
- The chat model selector now shows the hosted model name, price per 1K total tokens, current TOM balance, balance-unavailable state and the explicit `no-approved-models` state.
- Chat execution recognizes the exact `tomny-hosted:<modelId>` route inside the Main provider execution broker. It requires the persisted selection, performs Trust authorization + semantic egress inspection + durable audit before invoke, and uses only the Main-owned account session. No bearer token is sent to Renderer.
- Hosted chat currently accepts text-only system/user/assistant messages, uses a 2,048 output-token cap, and returns one completed text response (not streamed). Vision, tools and provider-supplied thinking are not yet supported by the current Cloud invoke schema; do not advertise those hosted capabilities as complete.
- A Cloud 402 `TOM_INSUFFICIENT_BALANCE` now remains a distinct safe broker error with balance/estimated-price details instead of being flattened into a network failure. There is deliberately no direct renderer-callable invoke IPC; chat invokes through the Main provider broker after Trust and semantic egress checks.
- Cloud contract remains frozen and matches the Cloud-owned v1 contract. No live catalog, balance or invoke was called in this loop; Cloud still needs an approved production model and authorized test account.

### OAuth registration checklist — owner is Thuận

No app was created, registered, approved, or consented in the user's accounts by this round.

- **Google Cloud (Gemini API)**: Google Cloud Console → APIs & Services → Credentials → Create Credentials → OAuth client ID → Desktop app. Save the client ID; client secret is optional for a public desktop client. Set the Google Cloud quota project in Tomny. PKCE is required. Tomny callback: `http://127.0.0.1:1457/auth/callback` (loopback IP; use the Desktop app client type).
- **GitHub Copilot**: Thuận creates/approves a GitHub OAuth App and enables Device Flow; provide its client ID. Tomny's device flow and identity validation are already mocked.
- **Codex**: supply the provider-approved public client ID (and optional secret if that registration requires it); loopback callback `http://127.0.0.1:1455/auth/callback`.
- **xAI**: supply approved xAI OAuth client ID; loopback callback `http://127.0.0.1:1458/auth/callback`.
- **Grok CLI**: separate provider-approved CLI client ID and explicit approval flag; do not reuse xAI API OAuth registration.
- **iFlow**: provider-approved client ID and client secret.
- **Vertex AI** (outside 30-row parity scope): if enabled later, Thuận must supply/approve Google OAuth client ID, secret and Google project ID; project is mandatory.
- **Azure**: no Azure-backed provider OAuth adapter exists in this 30-entry catalog. No Azure app should be created for this round; revisit only if an explicitly selected Microsoft/Azure provider is added.
- **GLM / CodeBuddy / MiniMax / Muse / Nous / Kimi / Kilo**: provider-owned client/project registration or written third-party authorization is required where noted in the matrix. Until then keep adapter disabled or API-key/native route.

## TEST THẬT — deferred, no live actions in this round

1. **OAuth registration and consent**: Thuận creates/approves each required provider app; verify redirect/device flow, consent, returned identity, account entitlement and scopes.
2. **Provider model access**: list models and send one short real inference request for each enabled OAuth provider; verify model-specific endpoint, quota and usage. Confirm ClinePass no longer returns 401 before enabling.
3. **Token lifecycle**: test access-token expiry, refresh/rotation, revoked/invalid refresh token, account switch, disconnect and provider revocation. Verify DPAPI vault contains no plaintext token and logs/UI do not expose secrets.
4. **Restricted providers**: test Gemini CLI and Antigravity only via official native agents; Qoder/Qoder CN, Kiro, Cursor, Trae and Windsurf via official ACP routes. No token extraction or subscription relay.
5. **Hosted Cloud**: after Cloud deploy and approved model/rate, use a test account to verify catalog/balance/invoke, 400/401/402/404/409/502/503, reserve/settle/refund, provider failure release, invalid-usage release, same-key replay after restart, same-key/different-request conflict, concurrent reservations, no double debit, and balance before/after.
6. **Empty catalog UI**: verify user sees “No approved hosted models yet” (or equivalent), no fake model, no fake price and no invoke control.
7. **Four-source UI**: verify API-key, OAuth, Local-not-ready and Tomny-hosted states in the actual chat selector; verify hosted bearer token stays Main-only.
8. **Thinking UI**: real model returns thinking delta, summary-only, or no thinking; verify the UI shows only provider-supplied data and remains accessible by keyboard.

## RAM and full-project typecheck

At 20:48, Windows reported approximately 2,707 MB free physical memory out of 16,147 MB total. At 20:54, free physical memory had fallen to approximately 828 MB. Full-project typecheck was not started because memory was clearly insufficient and other heavy workstreams were active. No other process was stopped. Recheck RAM before attempting typecheck; if still low near 22:30, report as not run rather than claiming green.

## Remaining before packaging / 23:00

- **Complete in this round**: clean thinking + four-source checkpoint pushed and independently verified; hosted v1 service contract and mocks are green; OAuth first-wave mocks are green; Desktop-1 catalog pipeline components independently tested.
- **Pending**: Desktop-3 UI assertion/format fix; hosted IPC + selector/price/balance UI; full-project typecheck when RAM permits; app registrations/consent; live OAuth and hosted billing acceptance.
- **Do not do**: no app restart, no live consent, no real billing/TOM debit, no Cloud code edits, no Fix, no staging other workstreams.

## Continuation verification — 2026-12-07 21:03 +07

### MCP and branch reconciliation

- Fresh ChatGPT MCP session bootstrapped successfully at 21:00; bound workspace is `C:\\NDT\\PJ\\TomniHubOS`. No HTTP 401 or internal MCP failure in this continuation.
- The shared main branch currently ends at `13702bdd9` and is 114 commits ahead of `tomny/main`; it contains unrelated workstream commits and a heavily modified shared worktree. It was not pushed.
- Remote Desktop backup remained `69505030c4983959fb0b3bc77b11310045e3e018`.
- The clean `TomniHubOS-desktop1-checkpoint` worktree is based on `7e7fddde4` and has the linear Desktop-only chain:
  `83aac95d5` (thinking + four-source checkpoint) →
  `5e140185a` (hosted Cloud v1 client + report) →
  `ff9bd32ef` (hosted pricing fixture) →
  `25213e2d9` (RAM evidence update) →
  `69505030c` (OAuth first-wave mocks).
- This resolves the earlier divergence: the content of local `f3ebb3669` was cherry-picked as `83aac95d5` directly on top of `7e7fddde4`, then only Desktop-1 commits were cherry-picked above it. No Social commits were included and no force-push was used.
- Independent verification after continuation: `git log` in the clean worktree ended at `69505030c`; `git ls-remote tomni-agent-os-private refs/heads/backup/desktop-20261207` returned exact SHA `69505030c4983959fb0b3bc77b11310045e3e018`.

### Re-run test results

- Re-ran the complete relevant five-suite set on the shared workspace (read/test only; no staging): `modelRoutes`, `providerOAuthFirstWave`, `tomnyHostedModelSource`, `modelSourceCatalog`, `messageThinking.dom` — **5 files, 44/44 PASS**.
- Responses API mock specifically now exercises text-first then provider reasoning summary, validates output indexes and sequence numbers, checks the completed event output ordering, and verifies plain models do not fabricate reasoning. The whole `modelRoutes.test.ts` suite passed **16/16**.
- First-wave OAuth mock suite passed **6/6**: Gemini API PKCE, Codex PKCE, xAI PKCE, GitHub device + identity validation, separate Grok CLI device scope, and Kimi device origin.
- Hosted v1 client passed **11/11**, including microTOM conversion, UUID idempotency-key shape, empty catalog, TOM precision, request validation and Cloud error mapping.
- Four-source model catalog passed **4/4**.
- Thinking DOM passed **7/7**.
- Re-ran `tests/integration/catalog/tomniAgentCatalogCutover.test.ts` after Desktop-3's current edit appeared in the shared worktree: **1 file, 6/6 PASS**. The previous whitespace assertion is now passing. Desktop-1 did not modify or stage Desktop-3's file.
- Earlier discovery + ModelCheckResult regression run remains **3 files, 14/14 PASS**.
- The isolated clean worktree has no local `vitest/config` dependency; attempts there failed at test-runner startup with `Cannot find module 'vitest/config'`. All successful test results above were run from the shared workspace where dependencies resolve. No package installation was attempted.

### Typecheck and TEST THẬT

- RAM at 21:02: approximately **1,112 MB free / 16,147 MB total**. Full-project typecheck was not started: memory remains low and other workstreams are active. No OOM was observed because the command was not launched. Do not claim typecheck green.
- No real OAuth token exchange or provider inference was performed. The OAuth app registrations/client IDs and user consent listed above remain prerequisites; mocks do not count as live acceptance.
- No production hosted model is configured (Cloud catalog is intentionally empty); no live hosted invoke, balance read, reservation, or TOM debit was attempted. Real hosted billing acceptance remains blocked until an approved model and test-account authorization exist.
- The only real execution in this continuation was local test execution against repository code and fixtures. This is not a substitute for provider/Cloud TEST THẬT.

## Desktop-1 continuation — 2026-12-07 21:57 +07

### Time-box and delivered work

| Task | Start | Deadline | Result |
|---|---:|---:|---|
| OAuth wave 2 provider audit + regression | 21:00 | 22:15 | 6 provider suites rerun; provider preset tests added |
| Hosted Main IPC + selector + chat route | 21:28 | 22:15 | Implemented and unit-tested; live Cloud acceptance remains blocked by empty production catalog |
| Full-project typecheck | 21:36 | 22:20 status checkpoint | Not green; repeated heap exhaustion and another active tsc process observed |
| Final checkpoint + backup push | Before 22:30 | 22:30 | Pending this commit/push |

### Hosted Desktop tests and exact boundary

- Canonical request helper now emits `JSON.stringify({modelId, messages, maxOutputTokens})` in that exact top-level key order, normalizes each message to `role` then `content`, and computes lowercase SHA-256 hex. The invoke body uses the same normalized messages. Test pins the exact canonical JSON and known digest.
- Main hosted IPC bridge tests cover trusted sender/online account, empty catalog, balance error, account-bound selection save/read, invoke only for selected model, insufficient TOM details and handler disposal.
- Provider broker tests cover exact selected hosted model, Trust + semantic egress + audit before invoke, wrong-selection denial and distinct 402 insufficient-balance mapping.
- Latest verification: **10 files, 92/92 PASS across the combined run plus one isolated retry**. The combined run initially timed out only on Cline's installed-SDK import (20-second per-test default); the isolated Cline suite rerun passed 5/5 with a 60-second test timeout:
  - iFlow 3/3
  - KiloCode 2/2
  - Cline 5/5
  - GitLab Duo 4/4
  - CodeBuddy CN + International 5/5 combined
  - Kimchi 3/3
  - Muse/MiniMax CN+Global/Nous preset coverage 3/3
  - ProviderExecutionBroker 49 tests
  - Hosted source 12 tests
  - Hosted Main IPC bridge 6 tests
- Core hosted TypeScript subset: **PASS**, `tsconfig.desktop1-hosted-core-check.json`, exit 0. This pass occurred before removing the direct renderer invoke channel; that final change only removes IPC DTO/handler code.
- Broader targeted typecheck including renderer selector, shared IPC and Main bridge: no diagnostics in the new hosted files after fixes, but it still reports two unrelated workspace diagnostics: missing module/type declaration for `@/renderer/assets/tomny-agentic-icon.svg` in `renderer/utils/model/agentLogo.ts`, and an existing `string | string[]` header type mismatch in `packages/web-host/src/static-server.ts`.
- Full-project typecheck attempt with a 3,072 MB Node heap exited 134 after 89,774 ms with V8 heap OOM. A later tool-level timeout left a separate `node ... tsc --noEmit --pretty false` process visible at 21:57; Windows had 2,482 MB free RAM. No other process was stopped and no concurrent full-project typecheck was launched. **Full-project typecheck is not green and remains a blocker for the beta gate.**

### Hosted demo capability and remaining limits

- Implemented: account-bound persistent hosted selection; model list, price and TOM balance in chat selector; empty-catalog and balance-unavailable states; Main-only credentials; text chat through the existing provider execution broker; Trust/semantic egress gates; canonical request helper; 402 insufficient-TOM error with safe details.
- Not yet supported by this Hosted v1 chat route: vision input, tool calls, streaming, or hosted thinking output. Current route is text-only and uses a fixed 2,048 output-token cap. Do not claim these capabilities in the beta demo.
- The selector's balance is fetched when its component mounts; refresh-after-each-hosted-invoke still needs verification/implementation. No live hosted invocation was possible because Cloud's production catalog remains empty.
- Hosted IPC catalog/balance/invoke are Main-owned; no Supabase bearer credential crosses the renderer bridge.

### Microsoft / Azure decision

- No generic Microsoft model OAuth adapter. Microsoft Graph OAuth is a data connector, not model inference.
- Azure OpenAI is technically feasible as a separate provider adapter only with a selected Azure resource, endpoint, deployment, API version, tenant/app registration and Azure role/scope (or an Azure OpenAI API key). Microsoft 365 Copilot subscription tokens are not a general model API credential.
- Keep Microsoft outside the 30-row matrix; do not create a generic Microsoft OAuth app. Revisit Azure OpenAI only when Thuận selects and supplies a concrete Azure resource.

### Remaining before demo beta 08/12

1. Real OAuth registrations/consent and one real inference per enabled provider; the 22/22 wave-2 results are mocks only.
2. Cloud deploy with approved hosted model + test account; verify catalog/balance/invoke, 402, replay/409, reserve/settle/refund and no double debit.
3. Refresh hosted balance after invoke and show insufficient-TOM details in the user-facing chat error surface.
4. Add Hosted streaming/thinking, vision and tool support only after the Cloud contract explicitly provides those fields/capabilities.
5. Resolve full-project typecheck OOM and the two targeted workspace diagnostics.
6. Run the full end-to-end beta acceptance after Thuận's 23:00 restart; fix regressions and publish the 08/12 demo build.

### Backup checkpoint — 2026-12-07 22:05 +07

- Desktop-1 selected-file commit: `11c2e435b` — `feat(desktop): integrate Tomny hosted model chat` (12 files, 909 insertions, 20 deletions).
- Before push, fetched the remote backup tip `0977afd17` and fast-forwarded the clean checkpoint worktree. This preserved already-published Super Search, connector and settings commits from other owners; no unrelated commit was force-pushed or rewritten.
- Cherry-picked only Desktop-1 commit `11c2e435b` onto that updated backup, producing `d867d6eed2254b68398e52ccda4f4e58af1d3e7b`.
- Push succeeded: `0977afd17..d867d6eed HEAD -> backup/desktop-20261207`.
- Independent `git ls-remote` returned exact SHA `d867d6eed2254b68398e52ccda4f4e58af1d3e7b`; `git log` showed the same commit at HEAD; clean checkpoint worktree status was clean.
- Final documentation-only checkpoint: `059f9637b` (`docs(desktop): record hosted integration backup checkpoint`). Latest `git ls-remote` returned `059f9637ba406d34c49fe9db1fa7e079b4fd717d`; `git log` and clean worktree status matched after the second push.
- No force-push; no Social, Mobile, Cloud or Desktop-3 uncommitted changes were staged into this commit.
- Wave-2 provider test files for iFlow, KiloCode, Cline, GitLab Duo, CodeBuddy and Kimchi pre-existed in shared snapshot `31e2d3e94`; their tests are provider-specific files, but this continuation did not rewrite the shared history into six provider-specific commits. The additional Muse/MiniMax/Nous preset test is in `d867d6eed`. Keep this distinction visible in the handoff.

### Latest test/typecheck qualification

- Latest test evidence is 92/92 distinct tests across the 10 targeted files: the combined run reported 91 passed and one Cline SDK-import timeout; isolated Cline rerun with a 60-second timeout passed 5/5. The timeout was test-runner startup/import time, not a failed OAuth assertion.
- Hosted core subset typecheck passed before the final security reduction that removed the direct renderer invoke channel. The final change only removed that channel/DTO/handler; it was not followed by another typecheck because a separate `tsc --noEmit --pretty false` process was active at 22:04 and RAM was 1,797 MB. Do not represent the final tree or full project as typecheck-green.
- Full-project typecheck remains unresolved due the documented Node heap OOM. The active tsc process belongs to the shared machine; do not terminate it or start a competing full typecheck without checking RAM/process ownership first.



## Final reconciliation and typecheck retry note — 2026-12-07 21:13 +07

- After the Desktop-1 documentation commit was pushed, other owners advanced the same remote backup branch. Their already-published commits were fetched and fast-forwarded locally; this loop did not create or push them:
  - `23b31e83e` — Desktop-3 saved-provider model-test alignment.
  - `873ac5bfd` and `f1116ae67` — Social S4f documentation and verifier fix.
  - `095dde440` — connector HubSpot/Google OAuth hardening.
  - `d3c865c79` — IDE memory bridge package alias fix.
- The Desktop-1-only chain remains present: `83aac95d5` → `5e140185a` → `ff9bd32ef` → `25213e2d9` → `69505030c` → `7da5de24c`. The last commit is the Desktop-1 documentation update. The later hashes above were already on the remote before the final fast-forward; no force-push occurred.
- Latest verified remote tip: `d3c865c7978c8e9057d343cf7c9ca42383b40cb3`; `git log`, `git ls-remote`, and clean-worktree `git status` agree after fast-forward.
- Full-project typecheck attempt 1: `node --max-old-space-size=3072 node_modules/typescript/bin/tsc --noEmit --pretty false`; exit 134 after 89,774 ms. Exact failure: `FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory`. This is a Node heap OOM, not a reported TypeScript diagnostic.
- A second typecheck invocation with a 4 GB heap returned tool-level `The tool failed internally.` without an exit code or compiler output. A fresh MCP session was bootstrapped successfully afterward; this is not evidence that the compiler passed or failed. At 21:13 Windows reported 2,034 MB free physical memory / 16,147 MB total, so no further full-project retry was made.
- No HTTP 401 was observed from the fresh ChatGPT MCP sessions in this continuation. The tool-level failure above was isolated to that single command invocation; bootstrap and subsequent lightweight MCP reads/commands succeeded.

## Desktop-1 Model OAuth handoff — 2026-12-08 02:53–03:03 +07

### Public IPC contract (Renderer ↔ Main)

- Renderer save input is `ProviderOAuthClientConfigInput`: `{ providerId, clientId, clientSecret?, quotaProject?, scope? }`. Clear input is `{ providerId }`. Both use the stable provider catalog ID; the legacy `kind` request field is rejected as `PROVIDER_OAUTH_REQUEST_INVALID`.
- `ProviderOAuthConfiguration` returns `providerId` (and legacy read-only `id` alias), `configured`, `source: 'missing' | 'saved' | 'default'`, and masked display metadata (`maskedClientId` / `clientIdHint`). `clientSource`, `hasClientSecret`, `quotaProject`, and `scope` are metadata only. It never returns the raw client ID, client secret, access token or refresh token.
- Main validates `providerId` against `isOAuthProviderKind`, converts it to the internal `OAuthProviderKind`, and persists the vault record under internal `kind`. The vault remains account-scoped and OS-protected. A personal registration overrides a deployment default as one complete registration; credentials/secret/scope/project values are never mixed between registrations.
- Save/clear handlers and the current `ProviderAccountsModal` both use `providerId`. The reusable `ProviderOAuthClientConfigCard` accepts `providerId`, `source`, `maskedClientId`, `clientSecret`, `quotaProject`, and `scope`; its `onSave` must forward the DTO unchanged and `onClear` must wrap the selected ID as `{ providerId }`. Keep the override input available when source is `default`; only show Clear for `saved`.

### Grok CLI and GLM distinction

- **Grok CLI**: `providerOAuthClientFields('grok-cli')` returns an empty field set (Client ID only). A user-owned Grok CLI client ID is saved in the protected vault and is used by its separate device flow. Never reuse the xAI API OAuth client. Environment registration still requires explicit deployment approval.
- **Z.ai GLM Coding**: intentionally not a generic OAuth Client ID provider. `providerOAuthClientFields('glm')` is undefined and generic `saveClientConfig({ providerId: 'glm', ... })` fails closed with `PROVIDER_OAUTH_CLIENT_CONFIG_UNSUPPORTED`. The existing integration is a conditional, provider-approved project-token flow using approved `clientType` / `clientVersion` / `keyName` and an existing dedicated project key. It does not claim ZCode's app identity, create a key, copy a key, or expose a generic Client ID field. Keep this exception visible in the modal.

### Focused verification and handoff

- The six-file focused OAuth verification set is `providerOAuthVault`, `providerOAuthBootstrap`, `providerOAuthBridge`, `providerOAuthCatalog`, `ProviderAccountsModal.dom`, and `ProviderOAuthClientConfigCard.dom`. The initial run found one stale UI assertion expecting `kind`; the actual Renderer already sends `providerId`. The assertion was aligned to the frozen IPC contract. Bootstrap coverage explicitly pins Grok CLI support and the GLM project-token exception. Final rerun at 03:02:52–03:03:04 +07: **6 files, 52/52 PASS**.
- Desktop-3 handoff: integrate the reusable Client ID card into the provider detail modal without changing the Main contract above. Do not pass internal vault `kind` through IPC. Preserve masked-only status, default override, and the GLM no-generic-client-ID note.
- These are unit/DOM mocks only. Real provider app registration, consent, token exchange, model discovery/inference and quota/billing are separate **TEST THẬT** gates; none is claimed complete by this checkpoint.
