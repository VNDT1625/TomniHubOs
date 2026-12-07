# S4f — Desktop handoff 4.2: Super Search Social Feed source registration

## Ownership and current evidence
`packages/desktop/src/renderer/components/layout/SuperSearch/useSuperSearchSources.ts:118–145` is the host-owned source registry. The returned provider set is Local, Apps, Web, configured Web engines, Custom definitions and Connected MCP tools. There is no contribution point in this function for installed package sources and no `com.tomni.social`/Social Feed provider included by the current code. Social package does not own this host registry; do not implement a duplicate renderer registry or hardwire Social into core.

## Desktop change requested
1. Add a host-side package contribution contract for search sources, preferably through the existing package contribution registry/service (coordinate with Package Manager owner). Discover only installed + enabled packages whose manifest declares the relevant capability; require explicit granted permission `social.feed.read` before asking Social for data.
2. Define a narrow typed provider adapter contract: stable `sourceId` (e.g. `social-feed`), localized label, `search(query, limit, abortSignal)` returning normalized Super Search hits (stable hit ID, title, subtitle/snippet, score, icon, safe action/URL, optional package/source metadata). Validate and bound result count, strings, URL schemes and execution time at the host boundary. No package-provided arbitrary renderer components.
3. Social package contribution should query only the user's already-authorized Feed source/cache; return no private message content and no DM/reels unless separately authorized. Feed data must carry account/source attribution, freshness and stable post IDs; no silent live account login or platform OAuth during this build round.
4. On disable/uninstall/revoke `social.feed.read`, remove provider from the active registry, abort in-flight searches and prevent cached/private results from appearing in subsequent queries. Keep permission errors explicit and fail closed.
5. Add host unit tests for provider discovery, installed/enabled filtering, permission denied/granted, disable/revoke during query, cancellation, bounded/invalid results, stable IDs, deduplication and error isolation. Add Social package tests for its contribution adapter/Feed fixture once the contract is agreed. Run Super Search regression suite.

## Social-side closure
- No Social source code change is justified until Desktop publishes the contribution contract and data shape. Current Super Search suite rerun: 14 files, 113 passed, 1 skipped; no regression in host's existing providers.
- Social full suite rerun in this continuation: 30 files, 144 passed, 1 failed. The sole failure is `tests/unit/social/socialI18nSync.test.ts:15`: missing generated keys `settings.systemSettingUpdateFailed`, `settings.systemSettingsLoadFailed`, `settings.systemSettingsRetry`. Evidence points to unrelated Settings work: `tests/unit/settings/SystemModalContent.dom.test.tsx` references these keys; locale files contain the new strings but generated `i18n-keys.d.ts` is stale. Desktop/i18n owner should run the approved key-generation workflow and rerun the test. Social must not stage or edit shared Desktop locale/type files.
- Company search: repository search found `com.tomni.social` only in Social artifact/catalog/package-manager tests and verification script; no Company package path references it. Company test suite rerun (company + automation/companyAction + mcp/companyServer): 23 files, 178 passed. This exceeds the older 168-test subset because it includes additional Company UI/automation/MCP files.
- Package-manager full-suite command `bunx vitest run tests/unit/package-manager` failed internally at the MCP execution layer; retry through `tomny_command` with `--reporter=dot` also returned `The tool failed internally.` No result is claimed for the full 1,002-test suite. Four directly relevant suites did run in this S4f continuation: `localDevelopmentCatalog.test.ts` 8/8, `service.test.ts` 78/78, `socialDevArtifactSignature.test.ts` 1/1, `socialAiAccess.test.ts` 42/42 — total 129/129 PASS.
- A Desktop-only temporary tsconfig typecheck attempt timed out at the MCP execution layer; wrapper left zero-byte stdout/stderr and exit file `2`. It is not accepted as a valid Desktop-only typecheck result.

## D-027..D-033 handoff snapshot
- D-027: CODE/UNIT CLOSED by Desktop checkpoint on HEAD `9292ea13701f001e93e3eaa82eca944c577a38ee`; `speechTranscription.ts:79` exports `transcribeSpeech`; focused STT + broker 52/52. S4f full-root typecheck no longer emits TS2305.
- D-028: OPEN; unpackaged `configureChromium.ts:21–35` userData override/profile isolation remains to be verified/fixed by Desktop.
- D-029: OPEN/unverified in this S4f pass; IDE alias/build `ideMemoryBridge` must be closed by Desktop with build/typecheck.
- D-030: OPEN/unverified; OS credential encryption fail-closed UX/store path must be addressed without weakening fail-closed.
- D-031: OPEN; screenshot/media persistence not demonstrated as workspace PNG files. A1 stays deferred.
- D-032: OPEN; Subagent capability approval/permission path not proven. B-live stays deferred.
- D-033: OPEN; Store live provenance/C4 host and package source contribution contract remain pending. A3 and Social Feed Super Search integration stay deferred.

## Current global typecheck
S4f reran root `tsc --noEmit --pretty false -p tsconfig.json` with 12GB heap and PowerShell Start-Process capture. Latest successful capture: `%TEMP%/social-s4f-final.exit` = `2`; stdout `%TEMP%/social-s4f-final.stdout.log` 440 bytes; stderr `%TEMP%/social-s4f-final.stderr.log` 0 bytes. Sole current diagnostic:
`packages/web-host/src/static-server.ts(125,30): error TS2322: Type 'string | string[]' is not assignable to type '(string | (string & string[])) & ((string | number) & OutgoingHttpHeader)'.`
No Desktop TS2305 remains. Web-host error is outside Social and must be handed to Web owner.

## Build-round policy
No live/native/Store live/screenshot acceptance/restart/OAuth/credential/production signing/Billing/deploy was performed in S4f. A1, A3 Path B (first in final comprehensive TEST THẬT queue, item 248), and B-live remain deferred. See `social-test-that-plan-20261207.md`.
