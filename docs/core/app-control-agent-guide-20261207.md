# App Control — agent guide and acceptance record

Updated 2026-12-08, 01:20 ICT. This document describes source-code capability, not an assertion that the running Desktop has been upgraded.

## Safe usage

- Discover settings with `settings_catalog` (optional tab); read with `settings_get` and an allowlisted id. Use `settings_set` only for a writable descriptor and the documented value schema.
- Use `settings_batch_set` with entries only when all selected descriptors are batchable. The transaction validates first and rolls back ordinary persisted writes on failure. Standalone service actions do not join a batch. Use `settings_reset` only for resettable descriptors.
- Honor authorization receipts. Ordinary settings permission can be granted locally; sensitive actions require individual confirmation. A rejected or cancelled request is not permission. Never access arbitrary configuration keys or use App Control as general IPC or shell execution.
- Guide: `settings_navigate` with tabId and optional childId, or `guide_start` with a known targetId. Poll `guide_status`; `guide_cancel` ends a guide. Use `guide_validate` with tabId to obtain target match counts and route evidence. Missing/duplicate targets are not successful exact navigation; the unique tab anchor is a fallback. No arbitrary selector or guessed click.
- Entity catalog: `settings_entity_catalog`; `settings_entity` with a request conforming to the chosen operation schema. Mutation responses require backend readback. Existing service stores are authoritative.
- Manual action catalog: `settings_actions_catalog`; `settings_action` with actionId opens an approved in-app guide. `settings_action_status` exposes safe status where available. A displayed/completed guide does not establish execution; executionVerified stays false. Never request passwords, OAuth secrets, token text, QR image content or raw logs.
- `audit_log_get_masked` returns only the bounded semantic egress summary, not individual records.

## Implemented inventory

42 settings descriptors, 14 guide tab routes, 24 typed entity operations, 29 in-app manual workflows and one masked audit aggregate. These categories overlap and must not be summed as distinct functions out of the requested 235.

The entity surface includes Harness list/get/catalog/create/rename/archive, personal status/learning/secrets status, MCP list/get/disable, provider list/get/rename, agent list/get, assistant list/get/create/rename/disable, and 9Router status/autostart. Provider/agent/MCP metadata excludes credentials, environment values, executable arguments and raw transport details.

Manual guides cover OAuth, Gateway, WebUI, billing, storage, restart/CDP, updater, TTS, components/Ollama, personal secrets, connectors and extensions. Most guide routes are tab-level fallback; only WebUI start/stop has an independent safe status adapter in this checkpoint. Users complete sensitive actions themselves.

## Acceptance evidence

- Prior App Control commits: 278f550de and 7e65cfcee; Guide/entity/manual checkpoint 8775ec7e213d8d0e6b7ae0052de9d92a27ac4355 on backup/desktop-20261207.
- Latest targeted run at 01:19:58 ICT: 37/37 tests, 5/5 suites, exit 0. Command: `bunx vitest run tests/unit/desktop/tomnyAppControl.test.ts tests/unit/desktop/tomnyAppControlEntities.test.ts tests/unit/desktop/tomnyAppControlServiceSettings.test.ts tests/unit/common-config/configService.test.ts tests/unit/renderer/tomnyAppGuide.dom.test.tsx --maxWorkers=1`.
- Previous live runtime test: notification.enabled and notification.cronEnabled were changed, read back and restored to the original unset values. Running Desktop still advertises the old action schema, so the new Guide/entity/manual actions and audit cannot be claimed as live PASS.
- Language and default-app guide routes correctly resolve to Application (system), not their catalog tabs.
- No production restart, logout, payment, public exposure, cleanup or credential manipulation performed.

## Remaining acceptance gates — NOT complete

1. Full desktop TypeScript check/build is not certified; previous full check caused MCP interruption and free physical RAM was approximately 2.96 GB.
2. Run the new build with explicit coordination. Validate live navigation and exact anchors across all 14 tabs, including missing or duplicate elements. Fix mismatched control schemas such as colorScheme against the actual UI. No invented anchor or arbitrary click; aria-label fallback is not yet implemented.
3. Complete service-level coverage for remaining provider/agent/channel/skill/extension CRUD, model consumers, remote agents, full personal profile/learning records and Harness pipeline operations. Do not expose execution/configuration bypasses.
4. Add exact per-action backend readback and real user-approved acceptance for remaining sensitive flows. A route is not a successful action.
5. Obtain a canonical inventory with stable IDs for all 234 settings functions plus masked audit, deduplicate descriptor/operation/workflow counts, and reconcile Tomny Check nodes 357–364. No complete inventory or writable Tomny Check registry was exposed in the available MCP tools; do not mark those nodes PASS based solely on this document.
