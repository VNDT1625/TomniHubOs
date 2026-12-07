# Web screen split — Cloud handoff (2026-12-07)

The Web backup branch contains the 13 screen modules and explicit allowlist `cloud/web/screen-assets.mjs`. The shared Cloud server and HTTP fixture are concurrently maintained by the Cloud phase and are not present in the preceding Web-only backup. The following narrow changes are already applied on Thuận's machine; preserve them when merging the Cloud release, without replacing the Cloud server with an older snapshot.

1. In `cloud/src/server.mjs`, import:
   ```js
   import {screenAssets} from '../web/screen-assets.mjs';
   ```
   Add `...screenAssets,` to the existing `webAssets = new Map([...])` after the chat-workspace asset. Retain existing CSP and static-file response logic. No catch-all path or arbitrary file serving.
2. In `cloud/test/http.test.mjs`, change the existing platform assertion to `assert.match(await js.text(),/createScreenContext/)` and add:
   ```js
   const screen=await get('/screen-store.js');
   assert.equal(screen.status,200);
   assert.match(await screen.text(),/catalogRefresh/);
   ```
3. Build/deploy Cloud with all `cloud/web/screen-*.js`, `screen-assets.mjs` and existing Web files. Run the Web unit suite in the combined workspace. The screen unit test checks the server spread, the explicit allowlist, module imports and HTML IDs. The modified HTTP integration fixture is deferred; no live deploy has been performed in this phase.

## Production acceptance

`node cloud/tools/web-production-acceptance.mjs` prints the plan without reading credentials or contacting a backend. The live option `--run-approved` requires explicit cost/Local Agent approval and the following environment variables supplied only through the authorized DPAPI secret context, not source, console, or a checked-in .env:

- TOMNY_WEB_PROD_APPROVAL=approved-two-cloud-jobs-one-local-text
- TOMNY_WEB_PROD_ORIGIN and TOMNY_WEB_PROD_AUTH_ORIGIN (exact approved HTTPS origins)
- TOMNY_WEB_PROD_EMAIL and TOMNY_WEB_PROD_PASSWORD (disposable test account)
- TOMNY_WEB_PROD_CHANNEL_ID (explicitly authorized Local Agent channel, benign text-only test, no tool privileges)

The runner gates writes, permits at most two Cloud job POSTs and one Local Agent job POST, uses synthetic conversations, tests login, final receipt, SSE evidence, cancellation, quota settlement, Local Agent text and logout. No auto retry of mutation, no billing writes or device revocation. Use an idle account with at least 60 seconds of approved quota. If a task does not settle, stop and inspect server-side state before retrying. Test records remain in the disposable account for evidence. Exit 0 PASS, 1 FAIL, 2 BLOCKED/incomplete evidence. State/final SSE events are not proof of incremental model tokens. Run only after Cloud deploy and explicit approval. Real account isolation, quota exhaustion and revoke/offline tests remain separately gated manual checks.
