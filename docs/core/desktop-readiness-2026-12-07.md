# Desktop readiness audit — 2026-12-07 (+07)

Scope: Desktop, Connector, Harness/Store; no production deploy, billing, marketplace submission, or owner OAuth approval. Evidence labels: LIVE = observed on actual Dev; TEST = fixture/regression, not live acceptance; SOURCE = inspected implementation only; GAP = unfinished or blocked.

## Backup
Private VNDT1625/tomni-hub-agent-os, backup/desktop-20261207, initial commit 31e2d3e9435f02aa5c5e47125a29f6a6985c221e, remote hash verified. 1008 changed files. Public remotes not used. Scoped staged-file pattern scan reviewed synthetic test candidates; not an exhaustive secret audit. Excluded caches, local credentials, unrelated Web/Mobile/Cloud/billing work and generated artifacts. Initial diff check reported whitespace warnings; backup is not a release certification.

## Settings inventory
14 sidebar routes inspected; only Models & Agents > Models/Providers observed on new live Dev in this round. Remaining functional acceptance is not inferred from passing tests.

| Route | Subsections / implementation | Evidence and gap |
|---|---|---|
| Profile | Identity, logout; offline-first, sync, training opt-out, export, history clear | SOURCE: identity/logout wired; latter controls disabled. Do not enable placeholders or exercise destructive actions. |
| Billing | Usage, quota navigation, spending cap | TEST: placeholder rendering only. Billing deliberately deferred. |
| Personal | Profile, learning/memory, secret sets | TEST: profile/learning/secret management fixtures; real persistence and revoke pending. |
| Models & Agents | Models/Providers, Agents/Mesh | LIVE: models/providers page showed one API Key/URL and one OAuth account, usage 0, quota 0/2 unavailable/unsupported. Agents/Mesh blocked by local approval; no model calls. |
| Customize | Assistants, Skills, Hooks, Plugins, Connectors, Extensions | TEST/SOURCE: assistants, skills, connector settings and extension fixtures; hooks/plugins and install flows require live acceptance. Connector UI fixes below. |
| Pipeline | Default stages, HarnessCenter, chat intelligence, media defaults | TEST/SOURCE: harness profiles, checkpoint/runtime tests; planned AST/package/type guards, sandbox/red-to-green, diff-limit/test-lock, dual-model/rollback not certified end-to-end. |
| AI config | External image providers, temperature, context, timeout, fallback | SOURCE: image provider controls wired; remaining inference controls disabled; runtime integration needed before enabling. |
| Display | DisplayModalContent categories | TEST: rendering/navigation; live change/readback pending. |
| Notifications | Banner, sound, attention, RAM, quiet hours, sources, triage | SOURCE: real IPC bindings. Gap: optimistic banner write without error readback and silent rule-save failure; needs UI error/rollback test and fix. |
| Remote/WebUI | WebUI, MCP | TEST/SOURCE: settings/agent connect fixtures; live settings UI pending. Existing MCP status separate. |
| Resources | ResourceDashboard | SOURCE: dashboard delegate; live controls pending. |
| Privacy/Security | Workspace grants, sandbox, egress, secret masking, audit | SOURCE: grant revoke path wired; disabled security options/static domain display/audit button not actual controls. Preserve security boundaries. |
| System | SystemModalContent, default file apps | TEST: system/component setup fixtures; live read-only status available through app tool, mutation acceptance pending. |
| About | AboutModalContent | SOURCE: delegate; live version/build readback pending. |

Settings focused regression: 14 files, 58/58 passed. Actual Dev restart with -BrokerDev PID 80172 after PID 83480 returned an obscured screenshot. New window visible and Models & Agents page rendered. Subsequent tab navigation returned DESKTOP_FOREGROUND_CHANGED; scoped focus returned DESKTOP_LOCAL_APPROVAL_PENDING. Read-only window list showed additional Tomny-Dev dialog; stopped desktop session. No further input or approval attempted. Old Asana modal not restored after restart; owner should reopen if absent.

## OAuth
- Service rejects duplicate grants, malformed URL and browser-open failure explicitly; rechecks owner identity. Broker UI requires successful refresh; serializes pending requests, shows provider-specific consent and errors, explains 10-minute expiry.
- Google first-connect/retry now opens scope selection (read default); disconnect confirmation added. Broker-managed Asana, Slack, HubSpot have one new-connection route; existing direct grants retained for explicit review.
- Priority ordering added to existing catalog, not new provider integration. Google five registered OAuth; Slack/Asana/HubSpot broker; Trello/Telegram/Discord/Outlook/OneDrive/Dropbox/Shopify need adapters; Notion remote MCP metadata needs live test; Zoom/Canva registered OAuth and Figma approved-client prerequisites remain.
- Source: broker validates state/redirect/owner, consumes state once, encrypts token records AES-256-GCM with DPAPI-protected key and owner/provider scope; refreshes near expiry, retains/rotates refresh token, disconnect removes pending/local grant and invalidates registry. Provider-side revoke separate. Actual exchange/refresh/disconnect acceptance remains pending. HubSpot CLI secure credential persistence not verified; do not authenticate.
- Connector regression 103/103; final focused subset after second UI changes 18/18 (overlap, not additive). Broker 28/28; live local TLS/health, 4 credentials, unauthorized 401, four public callback 400, publicCallbackReady=true. 0/33 actual acceptance closed.

## Harness / Store
11 focused test files, 238/238 passed: signed package fixture install/open/remove; update, restart, rollback, disable, uninstall; downloader integrity, permission/egress refusal; Store route/detail/source import/filter/progress/extensions; harness runtime, signed package WASM timeout, checkpoint recovery, toolset and real stdio fixture with revoke. No real user package installed or removed. Store live visual acceptance blocked by local approval. React act/ref, THREE deprecation and SQLite experimental warnings remain. No full release build/typecheck claimed.

## Next acceptance sequence
Owner resolves current local approval dialog. Open Settings > Customize > Connectors > Refresh > Asana MCP > Open browser, review and approve personally; verify; then Asana API, Slack, HubSpot MCP, Gmail (preserve grant), Drive, Calendar, Contacts, Sheets. HubSpot CLI only after DPAPI-only secure credential storage proven. Execute provider read and authorized reversible write, refresh/reconnect/disconnect tests; repeat remaining Settings tabs and Store using isolated signed test package, not installed user data. No automatic approval.
