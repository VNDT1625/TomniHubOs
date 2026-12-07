# D-027 — Desktop-1 checkpoint, 07/12/2026 (+07)

Scope: code and unit tests only; no live provider calls, OAuth account operations, UI acceptance, deployment or billing after instruction 18:33. Shared main worktree, selective commits only.

## Changes

- Main Provider Execution Broker: explicit consent, exact saved provider/model, destination authority, semantic egress inspection and account checks, cancellation; image transport retained. New bounded video, music, TTS and STT protocol/payload handling. STT audit projects audio hash and size, not raw recording.
- MakeVideo: voice/video adapters select Settings media default in Main; renderer stores voice ID and duration only, scrubs legacy credentials. Video submit/poll/download uses exact xAI artifact host, pinned transport without redirect or credentials on artifact GET, bounded MP4 and cancellation/account checks; writes local clip only on broker output.
- Gateway compatibility: restored stable `transcribeSpeech` export; `registerSpeechTranscriptionBridge` configures the single transcriber and IPC uses the same export. Before composition, reject `PROVIDER_EXECUTION_BROKER_REQUIRED`. No change to gateway lifecycle.ts.
- Settings modality options follow supported provider/model combinations. No claim that provider API availability is verified. Audio generation transport is brokered; separate Music package UI call site is not verified in this checkpoint.

## Unit evidence (read from JSON reports)

Previous full run, exit 0, 17.013 s: `.omni/d027-desktop1-final-20261207.json` (15 files, 109/109, no failed or skipped tests).
Command prefix: `bunx vitest run`; suffix: `--maxWorkers=1 --reporter=json --outputFile=.omni/d027-desktop1-final-20261207.json --silent`.

| Test path under tests/ | Pass/total |
|---|---:|
| unit/agentChat/providerExecutionBroker.test.ts | 46/46 |
| unit/agentChat/providerMediaPayload.test.ts | 5/5 |
| unit/agentChat/providerMediaProtocol.test.ts | 6/6 |
| unit/agentChat/providerDestinationAuthority.test.ts | 6/6 |
| unit/contentExtract/speechTranscription.test.ts | 5/5 |
| unit/settings/mediaModelDefaults.dom.test.tsx | 6/6 |
| integration/makevideoVoiceEgressComposition.test.ts | 2/2 |
| integration/makevideoVoiceEgressAuthorityContract.test.ts | 1/1 |
| unit/makevideo/voiceEgressAuthority.test.ts | 5/5 |
| unit/makevideo/videoClipGen.test.ts | 8/8 |
| unit/makevideo/voiceGen.test.ts | 6/6 |
| regression/wave0/providerExecutionMigrationInventory.test.ts | 3/3 |
| unit/makevideo/useMakeVideoConfig.test.ts | 2/2 |
| unit/makevideo/videoClipEgressAuthority.test.ts | 6/6 |
| integration/makevideoVideoEgressComposition.test.ts | 2/2 |

Latest focused rerun after restoring gateway export and rechecking actor/destination before video download, awaiting the download before grant revocation:
```
node --max-old-space-size=768 node_modules/vitest/vitest.mjs run tests/unit/contentExtract/speechTranscription.test.ts tests/unit/agentChat/providerExecutionBroker.test.ts --maxWorkers=1 --reporter=json --outputFile=.omni/d027-stt-export-broker-20261207.json --silent
```
Exit 0, 11.295 s: SpeechTranscription 6/6, ProviderExecutionBroker 46/46, total 52/52. The added test imports the gateway export, checks denial before configuration and invokes it after composition. These results overlap the earlier run; do not add the two totals. Latest full rerun pending resource availability.

Typecheck: NOT RUN to completion for this changed tree. Desktop-1 retried after checking RAM: `node --max-old-space-size=3072 ... -p tsconfig.json` exited 134 after 47.2 s with V8 heap OOM at ~3.05 GB. A 5120 MB retry returned an MCP internal error and remained active; Desktop-1 stopped only its own PID 37196 when free RAM reached 186 MB, leaving other lanes untouched. A 4096 MB retry likewise remained active; Desktop-1 stopped only its own PID 6224 when free RAM reached 162 MB. Latest probe: 328 MB free with three other `tsconfig.s4f-desktop.json` processes (PIDs 16912, 37444, 29472); none were stopped. Retry root tsc only when those other typechecks finish and RAM is adequate. Previous Social typecheck is not proof for current changed files.

## Deferred TEST THAT — Tomny Check

Do not execute during build rounds. Use the initialized Main broker and saved provider config, not direct raw HTTP or credentials. Explicitly authorize any cost-bearing operation first, using synthetic inputs and a separate test project. Record model/provider IDs, stable error code, elapsed time, output type/size/hash and sanitized audit receipt. Never record API keys, OAuth tokens, signed URLs, raw audio, private transcript or private account screenshots.

Build-round verification (07/12, code + fixtures only): runner `docs/core/tomny-check/d027-media-acceptance.ts` is covered by `tests/unit/agentChat/d027MediaAcceptance.test.ts`; final run 10/10 PASS, including authorization gate, exact saved model routing for all four modalities, no fallback, malformed MP4, pre-aborted run, missing provider/model and STT transcript mismatch. The runner is still deferred and must only be invoked from the initialized Main broker; unit fixtures do not establish provider availability or consent acceptance.

## Model & Agent — code/unit evidence (07/12)

- ChatGPT OAuth/model-routing suites: `chatgptOAuthClient` 7/7, `providerOAuthBootstrap` 12/12, `providerOAuthBridge` 10/10, `providerOAuthCatalog` 3/3, `providerDestinationAuthority` 6/6, `tomnyAppProviderCatalog` 4/4 (42/42 total). Code requires OIDC signature/nonce/audience validation, `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, checks both `resource.invoke` and `chatgpt.tokens.use.direct` before inference, rotates refresh tokens, isolates account actors, binds routing to saved provider/model/account and keeps credentials out of renderer/status. No live sign-in, refresh, disconnect, quota or inference was run.
- Assistant/Agent configuration suites: `assistantCatalogStore` 3/3 (model `hydrogen`, tool, skill, plugin and hook persistence across reload); `assistantDefaultTools` 10/10 (only enabled + approved tools attach; denied/missing/over-limit selections become notices); `agentCatalogStore` 2/2 (custom ACP create/readback/update/disable/remove); `testAgentIpc` 1/1 (agent catalog IPC); `PermissionStore` 11/11 (scoped grants, deny precedence, expiry/revoke, audit and persistence integrity); `experimentalCoreRegistry` 7/7 (Antigravity and other CLI adapters, signed binary promotion). Combined with D-027 runner: 44/44.
- Antigravity is present as an ACP CLI adapter in `experimentalCoreRegistry`; its OAuth provider-catalog row is deliberately marked `restricted`, so do not bypass that policy by inventing an OAuth client. The full `experimentalCoreRegistry` suite passed 7/7 with a 30 s per-test limit; the earlier 10 s timeout was transient.
- No literal `hydrogen` provider alias is hard-coded in the Desktop TypeScript catalog; model IDs are selected from the saved provider/model catalog and carried as data. The fixture verifies assistant persistence only, not availability of a real `hydrogen` endpoint or Pro entitlement.

| ID | Prerequisite / steps | Expected |
|---|---|---|
| D027-V | xAI key stored securely, supported saved video model enabled; choose as default, MakeVideo test frame, generate 5s clip, approve one-time consent | exact provider submit/poll; pinned artifact GET without key, local playable MP4 (size/hash), no external URL fallback |
| D027-A | ElevenLabs key and supported music model, selected audioGeneration default; run broker acceptance adapter with synthetic music prompt | exact provider audio bytes, playable audio, hash, receipt; verify Music UI separately if not wired |
| D027-T | OpenAI compatible TTS key/model, supported voice; select TTS default; MakeVideo synthetic narration | approve consent, MP3 persisted and playable, exact model; cancel -> no network request or artifact |
| D027-S | OpenAI/Deepgram/ElevenLabs saved STT key/model; synthetic WAV with known phrase; select STT default | before consent no external request; approve -> text matches fixture, audio hash/length in audit, no raw audio logged; decline -> denied |
| D027-DENY | Synthetic requests; decline, revoke/change account/provider or cancel while running | deny/cancel with stable code; no fallback, no output written after cancellation, no secret in logs |

Provider live results: all NOT RUN by explicit instruction; availability/key/cost not checked. Do not report as PASS or assume missing credentials.
Future script: `docs/core/tomny-check/d027-media-acceptance.ts` is a deferred Main-injected runner (no automatic calls on import); execute only once integrated in Tomny Check with the actual Main broker. It is not a production IPC or credential bypass.
