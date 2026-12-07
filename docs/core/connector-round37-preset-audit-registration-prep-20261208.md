# Round 37 — Connector preset audit and Round C registration preparation

**Evidence time:** 2026-12-08, approximately 03:35 +07
**Workspace checkpoint:** private backup branch observed at `2c7e45b42e04d5b2021f7244ed593f08c26712a7` before this documentation update.
**Scope:** Mục 1 (provider registration Round C preparation) + Mục 2 (audit the 33-item acceptance preset). No provider account was authenticated or modified in this round.

## 1. Authentication and safe execution boundary

- Tomny `auth_status`: `phase=unauthenticated`, `onlineVerified=false`, last event reason `invalidated`. Do not run Tomny Connect/Allow, live connector calls, or authenticated acceptance until the owner signs in and online verification succeeds.
- System Manager process query for `Tabbit` returned zero matches; the visible Windows-window inventory contained no Tabbit window. Therefore a Thuận-owned Tabbit session was **not available to this MCP session**.
- Tomny Browser had provider pages open, but these are not proof of the requested Tabbit profile/session and were not used for app creation or consent:
  - Discord Developer Portal displayed the Applications page / New Application control.
  - Trello, Dropbox and Notion pages were at login screens.
  - Microsoft was at an Entra sign-in flow.
  - Zoom App Marketplace and Figma Developers pages were open; account state not established.
  - Canva Developers page displayed Log in / Sign up.
  - No Telegram/BotFather page was open.
- No registration, OAuth consent, account grant, secret entry, or provider-side change was performed. Do not treat an open developer page as proof of account ownership or registration.

## 2. Audit of the 33-item acceptance set

The 33-row acceptance ledger is a **service-identity scope**, not the whole connector directory and not the number of setup routes.

| Check | Verified result |
|---|---:|
| Acceptance ledger identities | 33 (IDs 01–33) |
| Ledger identities present in `CONNECTOR_CATALOG` | 33/33, manually cross-checked |
| Registered-OAuth identities in this scope | 12 |
| Special-route identities in this scope | 21 |
| Catalog setup rows / unique identities | 55 / 50 |
| Generic remote identities outside this 33-item acceptance scope | 17 |
| Fully closed acceptance items at owner checkpoint | 0/33 |

The 12 registered-OAuth identities are Gmail, Google Drive, Google Calendar, Google Contacts, Google Sheets, Box, Google Cloud, Asana, Slack, Zoom, Canva and HubSpot. The other 21 rows are Outlook, OneDrive, SharePoint, Dropbox, Trello, Discord, Telegram, Teams, Shopify, Figma, n8n, Blender, Firebase, Docker, Azure, Photoshop, Illustrator, Premiere Pro, Unity, Unreal Engine and AutoCAD.

### Count rules (locked)

- Asana is one acceptance identity even though MCP and REST/API are separate routes.
- SharePoint and Microsoft Teams are two separate identities.
- Notion is present in the wider catalog but is outside the 33-item acceptance ledger.
- Zoom, Figma, Canva and Shopify each have multiple setup-route rows in the wider catalog; each still counts once in the 33-item ledger.
- The wider catalog's 55 setup rows and 50 unique identities must never be reported as 55 or 50 accepted items in this 33-item scope.

### Configuration status — owner reconciliation, not live acceptance

The latest owner reconciliation says **8/33 configuration-ready** and **25/33 not configured**:

- 8 configured identities: five Google Workspace services + Asana + Slack + HubSpot.
- 25 not configured: Box, Google Cloud, Zoom, Canva, Outlook, OneDrive, SharePoint, Dropbox, Trello, Discord, Telegram, Teams, Shopify, Figma, n8n, Blender, Firebase, Docker, Azure, Photoshop, Illustrator, Premiere Pro, Unity, Unreal Engine and AutoCAD.

This is configuration readiness only. It does not imply a current authenticated account, provider approval, successful live tool call, revocation/refresh acceptance, or full closure. The four local broker credential records previously observed (Asana MCP, Asana API, Slack, HubSpot MCP) represent three service identities in this ledger; the five Google endpoints share the Google Desktop OAuth client. HubSpot's registered redirect/portal confirmation and all real-account acceptance remain separate gates.

## 3. Focused verification

Command:
```powershell
bun run test tests/unit/mcp/connectorCatalog.test.ts --reporter=dot
```

Result: **1 file passed, 4 tests passed**, 0 failures, approximately 1.2 seconds.

The suite checks the wider catalog's 55 setup rows / 50 identities, six category counts, 17 remote presets / 16 registry identities, documented HTTPS endpoints, shared Atlassian identity, and the rule that OAuth/approved-client/package presence does not mean an integration is ready. It does not by itself certify provider registration or live account access.

## 4. Round C provider-registration queue (10 apps)

The batch is Discord, Trello, Telegram, Outlook, OneDrive, Dropbox, Notion, Zoom, Figma and Canva. Notion is intentionally included in this registration batch but remains outside the 33-item acceptance count.

| Provider | Preparation / least-privilege guard | Current blocker / safe next step |
|---|---|---|
| Discord | Create the Tomny application in the owner-controlled Developer Portal; follow the implemented bot/API route only. No self-bot or personal-account automation; avoid privileged intents and unnecessary write permissions. | A Developer Portal page is open in Tomny Browser, but no Tabbit session is available and ownership is not proven. Do not create in the wrong profile. |
| Trello | Use the Atlassian developer route and the read-only member/board/organization scopes already specified by the adapter; keep token material in the protected local vault. | Current tab is an Atlassian login page. Owner sign-in is required; do not enter or request credentials. |
| Telegram | BotFather-created bot only; token is a secret and must never be pasted into chat or committed. Keep the first pilot limited to bot-visible chats and declared tools. | No BotFather session is open. Owner must create/authorize the bot in their Telegram session; stop if password/2FA/passkey is requested. |
| Outlook | Personal Microsoft accounts first; delegated `User.Read`, `Mail.ReadBasic`, `offline_access`. Work/school requires separate tenant-policy/admin review. | Microsoft sign-in flow is open, not a verified Tabbit session. Use the implemented personal-account Entra lane and its exact configured redirect. |
| OneDrive | Personal Microsoft accounts first; delegated `User.Read`, `Files.Read`, `offline_access`. May share the Entra app with Outlook only while keeping separate provider grants/credential references. | Same Microsoft sign-in blocker. Use the exact configured redirect; no work/school tenant expansion. |
| Dropbox | Read-only `account_info.read` and `files.metadata.read`; preserve the documented pilot cap (≤50 users) and verify the provider's current production-review clock before enabling distribution. | Current tab is Dropbox login. No app creation or secret generation until the correct owner session is available. |
| Notion | Register the read-only API/OAuth integration for search/page/block reads. Verify the exact redirect and workspace-sharing model before enabling. | Current tab is Notion login. Supplemental to this 33-item ledger; do not add it to the 33 count. |
| Zoom | Use the official Marketplace OAuth app and only the required profile/meeting read scopes. Public external use remains review-gated. | Marketplace page open, account ownership not established. A developer draft is not approval for external distribution. |
| Figma | Treat as an approved-client route; confirm provider eligibility/approval before using any client identity. Keep file metadata read-only. | Developers page open, but public OAuth/approved-client gate remains. Do not substitute a generic OAuth app or borrowed client. |
| Canva | Use the provider-specific hosted OAuth exchange and entitlement checks; initial scopes remain profile/design metadata/folder read only. Public distribution requires review. | Developers page shows Log in / Sign up. No public app approval or hosted exchange acceptance evidenced. |

### Consent and stop rules

1. Use only the owner's Tabbit session once it is actually discoverable and confirmed. Do not substitute an unrelated embedded browser profile.
2. After verifying provider, app name, exact redirect, and minimum scopes, ordinary provider consent may be approved under the owner's standing authorization.
3. Stop and hand control back immediately at password, 2FA/OTP, passkey, payment-card/billing, tenant-admin, workspace verification, or any unexpected identity challenge. The owner enters those values; the agent must not request, infer, store, or type them.
4. Never accept expanded scopes, privileged intents, paid plans, publication/review declarations, or terms with financial/legal commitments without a fresh owner decision.
5. Keep client secrets/tokens out of chat, repository, logs and this ledger. Store them only through the approved protected local-vault path after the correct app is registered.

## 5. Next sequence after prerequisites

1. Recheck Tomny `auth_status`; proceed with Tomny connector consent/live tests only after `authenticated` + `onlineVerified=true`.
2. Locate and confirm the owner's Tabbit window/session. Recheck current page and owner identity before any provider-side change.
3. Execute the Round C queue in order: Discord → Trello → Telegram → Outlook → OneDrive → Dropbox → Notion → Zoom → Figma → Canva. Record only app-registration status, configured redirect, granted scope names and safe error codes.
4. Reconcile each registration into the protected vault and broker registration metadata; never mark a service live until the callback and real read test succeed.
5. Continue the separate 33-item acceptance sequence; preserve existing Google grants and do not count configuration as closure.

**Round 37 result:** preset audit completed; focused catalog suite PASS; Round C instructions prepared; no Tabbit session found; Tomny remains unauthenticated; no provider registration or live acceptance performed.

## 6. Mục 1 + Mục 2 checkpoint (03:45 +07)

### Mục 1 — Git, registry ownership and Desktop-2 checkpoint

- Latest private backup remote observed: `backup/desktop-20261207 = 2c7e45b42e04d5b2021f7244ed593f08c26712a7`. The remote history already contains Desktop-2 connector-guide commit `e6f660c0f` and Telegram commit `9e70f8b9e`.
- Current clean Desktop-2 verification worktree was fast-forwarded to `2c7e45b42` before this documentation change. No uncommitted Desktop-2 implementation change was found there; this round's new work is connector audit / registration-prep documentation only.
- Main worktree has two unrelated uncommitted changes and both are deliberately excluded:
  - `packages/desktop/src/process/resources/mcpRegistry/mcpRegistryBridge.ts`: adds `bindAppControlMcp` and an App Control list/disable adapter. Functional owner: App Control stream (`app-control-20261208` / `muse-appcontrol`).
  - `packages/desktop/src/process/toolselect/wiring.ts`: gates Laya capability ranking on `automaticDecisionModelEnabled()`. Functional owner: Desktop-1 Model & Agent stream (`desktop1-model-oauth-4h`).
- Neither file is staged or modified by this checkpoint. No active team lease was reported for either file.
- Tomny Check button 31 was **not updated**: this MCP session exposes no Tomny Check tool/package (package catalog is empty; package tool list only exposes the generic package CLI), and the native Desktop session is inactive. Do not claim the button is updated.

### Mục 2 — Google Workspace registry and Tool Guide

- Rechecked `auth_status`: `unauthenticated`, `onlineVerified=false`; no sign-in occurred.
- `McpRegistry.list()` reads `mcp.config` from the local `ProcessConfig` store (`tomny-config.txt`). Registry records carry `enabled`, `last_test_status`, `last_test_at`, tool metadata and connection timestamps. The app exposes this through its Desktop IPC bridge, but this session has no active Desktop window/session; `desktop_session_status` returned `active=false`.
- No database connection is saved in the IDE. No registry snapshot or OAuth vault metadata was read. Token expiry and granted scopes are therefore **not verified**; no token value or provider content was accessed.
- Google evidence table (button order supplied by the task):

| Tomny Check button | Service | Status | Missing evidence |
|---:|---|---|---|
| 289 | Gmail | PENDING_AUTH | enabled, last_test_status, expiry/scope metadata, Tool Guide visibility |
| 290 | Google Drive | PENDING_AUTH | enabled, last_test_status, expiry/scope metadata, Tool Guide visibility |
| 291 | Google Calendar | PENDING_AUTH | enabled, last_test_status, expiry/scope metadata, Tool Guide visibility |
| 292 | Google Contacts | PENDING_AUTH | enabled, last_test_status, expiry/scope metadata, Tool Guide visibility |
| 293 | Google Sheets | PENDING_AUTH | enabled, last_test_status, expiry/scope metadata, Tool Guide visibility |

- Commit `e6f660c0f` is present in the backup and contains the connected-connector Guide implementation plus focused tests. This proves the code checkpoint exists, not that the live UI is visible in the current app session.
- No Google content was read and no existing Google grant was revoked, disconnected, refreshed or re-consented.

### Resume gates

1. Thuận signs in to Tomny and `auth_status` becomes `authenticated` with `onlineVerified=true`.
2. An approved native Desktop session becomes active; then read registry metadata only and inspect the five Google grants' expiry/scope without opening provider content.
3. Verify Tool Guide visibility in the actual app, then update buttons 289–293 with evidence. Update button 31 only when the Tomny Check interface is available.
