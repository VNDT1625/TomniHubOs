# Tomny Web — feature checklist (2026-12-07)

Web is a separate phase from Cloud Runtime, developed in parallel. Public website (`cloud/site`) and authenticated Web Chat (`cloud/web`) are distinct. Desktop web-host/web-cli packages are separate local surfaces.

## Evidence and boundaries

- Private backup: VNDT1625/tomni-hub-agent-os, branch backup/web-20261207, initial commit 65d402eab96de1a37ee29834acfa4e1500f2f8e6; remote hash verified; 14 files only.
- Current Chromium integration `node cloud/tools/web-mock-chat-integration.mjs`: PASS with fully intercepted HTTPS fixtures, no production traffic. Covers two accounts, lazy import, job submit, SSE partial and final GET receipt, literal XSS payload, lost response and same-ID retry, offline/recovery, unavailable SSE fallback, cancel intent then final cancellation, quota deduction/exhaustion and account switch. The older `web-browser-acceptance.mjs` runner is superseded for mock use; its live branch is not updated/verified this round.
- Unit tests are primary. Use deterministic fixtures, no live provider calls, no billing, no DNS/Tunnel changes and no secrets outside DPAPI.
- 2026-12-07: Tomny MCP local sync verified 4/4 file hashes against a9b15a4f. Prior Web suite 50/50 PASS (mock Chromium and production dry plan also passed in that round). Current round: 55/55 PASS (5 new actual Cloud-frame contract and polling/session unit tests); syntax check PASS. Run `node --test cloud/test/web-chat-workspace.test.mjs cloud/test/web-chat-live.test.mjs cloud/test/web-chat-network.test.mjs cloud/test/web-chat-completion.test.mjs cloud/test/web-chat-progress.test.mjs cloud/test/web-chat-stream-security.test.mjs cloud/test/web-chat-lazy-locale.test.mjs cloud/test/web-screen-production.test.mjs cloud/test/web-chat-real-contract.test.mjs cloud/test/local-agent-channel-guards.test.mjs cloud/test/public-site.test.mjs`.
- Public Pages: previous preflight PASS; Thuận reports subsequent deployment and all four public URLs HTTP 200. This round does not redeploy or independently recheck URLs by instruction. No Billing/DNS/Tunnel changes.

## Web Chat

| Feature | Current implementation / unit evidence | Production acceptance |
| --- | --- | --- |
| Account login and logout | Same-origin authenticated API; reset on session change | Pending |
| Create/save/reload conversation | Durable workspace record, revision validation | Pending |
| Cloud text job | API integration, request identity persisted before dispatch | Pending real runtime |
| Local manual assignment | Explicit assignment, retry identity tested | Pending real Desktop |
| Local Agent channel | Actual device_id mapped to Desktop heartbeat; disabled/absent channel API does not block Cloud; approval is not proof of active Agent execution | Pending real Desktop |
| Network recovery | Timeout, HTTP status, malformed response, single mutation attempt unit tested; reconnect refreshes reads only | Pending browser/manual |
| History and results | Cloud/Local receipts, actual job phase, indeterminate progress and server-provided partial/final output only; stale Local history labeled | Pending |
| Automatic refresh | Adaptive 2s → 4s → 8s → 16s → 30s on unchanged/error; reset on change/manual wake; account-wide active quota or pending record keeps polling even in an idle conversation; pending refresh reads metadata without replaying mutations; offline/logout stop timers | Pending actual browser |
| Retry after lost response | Same request ID; no duplicate job in fixture | Pending production |
| Queued Cloud cancellation | Only queued jobs, owner-scoped API; unit tested | Pending |
| Running Cloud cancellation | Real POST then GET; current local Cloud code now returns 202 cancel_requested for running jobs; 409 legacy/terminal race handled, no fake success | Deploy Cloud migration 020/roles and verify actual abort/settlement |
| Local Agent permissions | Scoped revoke, Desktop-only grant, last heartbeat and owner-scoped read-only permission-history endpoint (latest 100 channel records); no credential/hash or audit-table read | Pending Desktop/manual |
| Main screens | Shared bounded JSON requests, loading/error feedback, initial and empty list states, per-section concurrency guard, catalog reset on logout | Browser/manual deferred |
| Quota seconds and tokens | Reads server allowance/receipt; disables new Cloud send for known exhausted/active quota, does not block same-ID retry; server still authoritative; mock deduction/exhaustion PASS | Pending real usage |
| Data isolation | Owner-scoped backend routes; production account isolation not verified | Pending |
| Real-time streamed results | Client matched actual Cloud snapshotFrames output; cumulative partial text replaces previous snapshot, monotonic state preview, terminal preview marked unverified until GET receipt, stale/foreign/non-Cloud events rejected, cursor reconnect 2–30s, 45s idle timeout, 403/404 fallback, token/session switch abort | Actual local DB/provider and production pending |
| Mobile and accessibility | Responsive narrow layout, 44px touch targets, contrast-oriented borders, focus indicator, skip link, keyboard submit, reduced motion, named history region, focus and scroll preservation | Unit/source checks only; physical-device and assistive technology acceptance deferred |
| Web security | Bearer held in memory, no credential browser storage or URL; no-store/omit cookies/no redirects on API calls; same-origin path checks, HTTPS auth origin validation, password clear on attempt, literal AI text (no HTML injection), existing CSP | Mock browser XSS/account switch PASS; production security review pending |
| Initial loading | 13 independent management screen modules + shared platform context; explicit static allowlist, lazy load per screen, session reset and single-flight retry. Chromium five runs each: initial JS 46,293 → 47,868 bytes; Workspace extra JS 37,221 → 4,624 bytes (87.6% less), gzip 10,148 → 2,284 bytes; median login 417 → 315 ms and Workspace 115 → 81 ms | Local intercepted fixtures, real internet timing pending |
| Vietnamese UI | Reviewed HTML and screen strings; localized Chat/login labels, retained technical terms, status/error translations, API option values, IDs and raw AI/user content | Manual visual review and provider technical data remain separate |

## Cloud API handoff (2026-12-07)

- Cancellation: POST /v1/cloud-jobs/:id/cancel with account bearer and empty JSON. Queued: HTTP 200, state cancelled. Running: HTTP 202, state cancel_requested (durable intent, idempotent); repeat request must not duplicate abort or settlement. GET /v1/cloud-jobs/:id and conversation job list expose cancel_requested while pending; terminal completed/failed/uncertain/cancelled is authoritative. 404 for unknown/foreign ID; 409 for terminal conflict or legacy runtime; refresh GET and show actual state, never claim stopped from POST alone. Latest local Cloud source already implements intent and watcher; deploy migration 020 and least-privilege role policy, verify propagation to provider transport, late-result race, quota settlement exactly once, and distinguish local abort from provider-side work/cost uncertainty. Cloud team owns runtime and production acceptance.
- Streaming Web/Cloud contract (client matched to latest local job-stream.mjs; server now includes cumulative partial_result for running jobs, capped at 32,000 characters, and final result up to 131,072 characters; true provider execution and production not verified): GET /v1/headless/jobs/:conversationId/events, Authorization bearer header, Accept: text/event-stream, Last-Event-ID header on reconnect; owner-scoped stream, event: job, positive strictly increasing numeric id (up to 15 digits), JSON data {conversationId,jobId,state,partialResult?} (cumulative plain text <=131072 chars), LF/CRLF framed, heartbeat comment at least every 30s, replay after cursor without mutation, final receipt remains authoritative via existing GET. 401 ends session stream; 404/405/410/501 or non-SSE successful response falls back without repeated probing for that active conversation. Transient failure/EOF retries 2–30s; 45s idle abort. Polling reconciles results even when SSE connects. Cloud owns deployment, auth, replay/storage and real provider streaming. Latest server emits actual partial text snapshots when present, polls DB every 1.5s, heartbeat 7.5s, stream lifetime 25s; Web replaces cumulative text rather than concatenating and verifies terminal state via GET. 403 is also a non-retry fallback. Normal heartbeat/EOF resets reconnect delay; transient failures retain backoff. The contract test imports actual Cloud snapshotFrames in the combined workspace, so the Cloud release must include job-stream.mjs; no duplicate Cloud runtime snapshot in Web-only backup.
- Permission history: GET /v1/local-agent/permission-history returns {items:[{id,device_id,name,created_at,expires_at,revoked_at,device_revoked_at}]} max 100 latest channel records; owner filter and same-owner device join, existing SELECT privileges only. This is lifecycle history, not the entire action audit log. No DB migration or audit SELECT grant required; include route in Cloud release. Disabled endpoint 503 or old server 404 is unavailable, not empty.

## Local real-backend verification (current round)

- Docker Engine unavailable: docker info reports missing dockerDesktopLinuxEngine named pipe. Local HTTP 127.0.0.1:8080/health connection refused (curl exit 7). Isolated HTTP test command refused by strict MTUI guard; no workaround attempted. No full local database/auth/provider integration run, no live job or billing changes. Unit tests consume real Cloud serialization code with deterministic rows; this is contract evidence only, not live execution.

## Production runner and Cloud release handoff

- `node cloud/tools/web-production-acceptance.mjs` (dry plan PASS, zero network); `--run-approved` requires the explicit approval and DPAPI-injected disposable account, approved HTTPS origins and Local Agent channel described in `docs/core/web-screen-cloud-handoff.md`. Runner has a bounded two-Cloud-job/one-Local-job gate, terminal-state and quota checks, reports missing streaming/cancellation evidence as BLOCKED. Live mode not run. Shared server allowlist and HTTP fixture updated locally; handoff documents exact changes because the Web-only branch does not contain those shared Cloud files. HTTP integration deferred.
- Reproduce benchmark: `node cloud/tools/web-load-benchmark.mjs`; compares previous backup 9cd3122 with current workspace in five Chromium contexts each, entirely intercepted HTTPS fixtures, not production speed. Each screen extra module 553–5,972 bytes before compression, excluding shared context (2,856 bytes).

## Waiting for Thuận — manual/risk acceptance after Cloud deployment

- [ ] External browser login with authorized test account; logout and switch account; no old history leakage.
- [ ] Create conversation, reload browser, check persisted data and revision conflict.
- [ ] Run one authorized Cloud task; verify actual provider result, elapsed seconds/tokens, reservation and settlement. No paid call before explicit approval.
- [ ] Test quota exhausted/disabled states and 401/409/503 handling without unintended repeat execution.
- [ ] Cancel a queued task, verify terminal status and no provider execution. Running cancellation intent exists locally; verify migration/role deployment, abort, races, late result, no double settlement and provider-side best-effort semantics.
- [ ] Validate auto-refresh while queued/running, offline/reconnect, browser background, switching conversation, logout and switching account.
- [ ] Local manual assignment, approved Local Agent channel, online/offline Desktop, permission revocation, duplicate request and unauthorized device rejection. No sensitive tool execution without approval.
- [ ] Verify isolation across two real accounts, no credential exposure; use authorized test data only.
- [x] Public Pages deployment and four HTTP 200 responses reported by Thuận; no further deploy unless public content changes. Independent title/404 recheck deferred.
- [ ] Publisher reviews draft privacy/terms and Google disclosures before claiming verification.

## Additional Web surfaces

Store/catalog, downloads and entitlements; distribution/release catalog; workspace records/files/objects; manual tasks; notifications and workflows; connectors/managed endpoints and compute panels: UI/API wiring exists, not all verified against production. Treat paid checkout, OAuth permissions, tool calls, destructive actions, managed provisioning and external effects as manual acceptance items requiring specific approval. Billing stays out of this phase.
