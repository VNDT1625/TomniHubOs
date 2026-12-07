# Desktop-1 — Foundation run failed / slow session bootstrap investigation

**Checkpoint:** 2026-12-07 22:21 +07  
**Owner:** Desktop-1 runtime investigation  
**Priority:** Tomny Check #354  
**Deadline:** preliminary cause before 2026-12-08 10:00; fix + unit tests before the full-system acceptance run  
**Scope:** investigation only; no speculative runtime fix applied in this checkpoint.

## 1. Evidence-backed conclusion about the visible error

The exact UI text `Foundation run failed.` is emitted by the Foundation conversation wrapper only when the Foundation run terminates before the Core execution callback has started.

- `packages/desktop/src/process/bridge/foundationBridge.ts:611-679`: Foundation first builds targets by calling `runtime.listTargets()`, resolving each target's network host, and loading external targets. The callback `onCoreExecutionStarted` is invoked only at lines 637-660, immediately before `runtime.executeToCompletion(...)`.
- `foundationBridge.ts:779-795`: when `coreExecutionStarted === false` and the receipt is not verified, the wrapper logs `[FoundationConv] Run ended before core started` and returns the generic text `Foundation run <status>.`
- Therefore, if the screenshot's exact text is confirmed, the failure is **before the Core agent begins**. It is not the ordinary result of Gmail tool execution failing after the model has started. A connector problem may still explain slow bootstrap or a separate Core error, but it is not yet established as the cause of this Foundation terminal.

### Pre-Core failure branches to distinguish

The durable `run.failed` event payload contains a reason. `runKernel.ts:229-255` logs that payload as `[RunKernel] run.failed: <JSON> runId: <id>`.

| Reason | Source | What it means |
|---|---|---|
| `SENSITIVE_GOAL_DENIED` | `runKernel.ts:320-338` | Secret firewall classified the exact goal as containing an unredacted secret |
| `SECURITY_PREFLIGHT_FAILED` | `runKernel.ts:358-377` | Security preflight threw |
| `SECURITY_DENIED` | `runKernel.ts:412-427` | Preflight Trust policy denied the run |
| `CONTEXT_PROJECTION_FAILED` | `runKernel.ts:430-449` | Context projection failed |
| `CANDIDATE_SELECTION_FAILED` / `NO_CANDIDATE_SELECTED` | `runKernel.ts:456-498` | Target candidate selection threw or returned no target |
| `TARGET_SECURITY_PREFLIGHT_FAILED` / `TARGET_SECURITY_DENIED` | `runKernel.ts:504-562` | Selected target failed its Trust preflight |
| `RUN_BUDGET_EXCEEDED` | `runKernel.ts:565-580` | Selected target estimate exceeded the run budget |
| `RESOURCE_LEASE_REJECTED` | `runKernel.ts:600-630` | Resource coordinator refused or failed the 128 MB default lease request |

If the run reaches the executor, failures become `EXECUTION_THREW_ERROR` at `runKernel.ts:666-716`; the Foundation wrapper has already observed Core execution start, so that path should not produce the generic pre-Core text.

## 2. Journal limitation and next diagnostic step

- The run-kernel journal persists the `run.failed` reason. The account-scoped reader is `RunKernel.getEventsForAccount(accountId, runId)` at `runKernel.ts:286-300`; it verifies the run's owner digest and returns the redacted timeline.
- App-control was queried first at 23:xx +07; status returned PID 11468, packaged=false, visible=true, settingsPermission=true, approval=null. It still exposes no action to query the Foundation journal.
- The active dev journal was located at `%APPDATA%/Tomny-Dev/tomny-core/runs/foundation.jsonl`. Only event type, runId, timestamp and reason code were extracted; goal text stayed redacted.
- The non-Scene3D session candidate `f90d0838-12b7-4d60-a155-1a699fc3a04e` has two consecutive runs:
  - `39e58e36-1f60-48bc-80c7-f5eaad529ac7`: run.created 21:49:08.382; run.failed 21:49:38.413; reason `RESOURCE_LEASE_REJECTED`.
  - `a1470a0d-6e8c-46df-a1c5-3bbfd6d36414`: run.created 21:50:13.516; run.failed 21:50:43.622; reason `RESOURCE_LEASE_REJECTED`.
- Both failures occur about 30 seconds after creation, matching `LEASE_QUEUE_DEADLINE_MS = 30_000` in `resourceAdapter.ts` and `ResourceRequestDeadlineError` in `resourceCoordinator.ts`. The RunKernel catches all lease errors and persists the generic reason `RESOURCE_LEASE_REJECTED`; it does not preserve the underlying coordinator error or queue reason. Thus the proven terminal code is exact, but whether the queue was blocked by initialization, concurrency, memory ceiling or pressure is not recoverable from this journal.
- The other session `f9f1ccdf-d90f-4f7f-b123-772ab80fcf09` is positively identified as Scene3D from its durable tool names (`search_3d_models`, `load_3d_model`). It had an `EXECUTION_THREW_ERROR` at 21:54:46.058, then a separate run verified at 21:59:35.640. This is a comparison run, not the same conversation as the f90d session.
- The goal projection for f90d is `redacted`, so the journal cannot independently prove the session title was Email. It is the only non-Scene3D session in this failure window and matches the email investigation context, but that label remains a correlation rather than a journal field.
- No email content was exported. The exact reason code is not inferred from UI text.

## 3. Email connector path — verified code risk, not yet proven as this Foundation failure

- `experimentalCoreRuntime.ts:2196-2206` resolves the selected capability hosts for the turn; the phase marker `capability hosts ready` is emitted at line 2291 after host resolution and workflow-host setup.
- `tomnyCoreAdapter.ts:1924-1958`: when starting a process with an HTTP connector, Main performs schema discovery, filters the live tool list against the connector's recorded `server.toolGuide`, and throws `CONNECTOR_SCHEMA_EMPTY: <server>` if none of the recorded names match. This is a concrete connector-specific startup failure candidate if Gmail's guide is missing or stale.
- `tomnyCoreAdapter.ts:1994-2055`: the process then waits for ready and connector schema acknowledgement; the proxied-connector fallback timer is 12 seconds. The process ready ceiling is 30 seconds (`READY_TIMEOUT_MS`, line 150).
- The f90d failures terminate at the resource-lease stage, before the executor callback. No corresponding Core tool events exist for f90d in `tomny-core/events.jsonl`. Therefore Gmail schema discovery was not reached for either of these two runs; an empty Gmail tool list cannot explain these specific terminal events.
- The separate f9f1 session's durable tool events are Scene3D tools, not Gmail. Its later successful run does not establish Gmail connector health.
- Current local runtime evidence: `connections.json` contains zero connection records and the legacy local `mcp_servers` table is empty. The active Gmail server's `toolGuide` and live discovered names were not available from this local state. This does not prove a remote connector is absent; it means the Desktop-2 hypothesis cannot be independently verified from this runtime snapshot.
- Conclusion: Gmail empty-tool discovery is **not the cause of the f90d pre-Core failures** because the code path never reached connector discovery. It remains a separate, unverified issue for runs that actually start Core.

## 4. Slow-start investigation — code paths and timing evidence

### Existing phase timing

`experimentalCoreRuntime.ts:2086-2090` already emits `[Tomny:send]` phase timings relative to Core run start. Current markers include:

- `initialized` (line 2091-2102)
- `targets detected` (line 2102-2103)
- `capability hosts ready (<n>)` (line 2291)
- `first agent event (<type>)` (line 2577-2580)
- `starting the agent` (line 2655)
- The Native Conversation service separately logs `started` and `first output` relative to turn acceptance (`service.ts:2256-2285`, `2568-2573`).

No live `[Tomny:send]` or `[NativeConversation]` log samples were exposed by app-control during this investigation, so per-stage milliseconds are not yet measured.

### Repeated work / cache behavior

- Foundation EventStore initialization is one-time for the process: the process-wide kernel is a singleton and `EventStore.initialize()` is guarded by its initialized promise. It loads up to 10,000 events only on first initialization. This explains a possible one-time cold-start cost, not repeated slow turns by itself.
- Native Conversation's SessionStart dispatch is cached per conversation in `sessionStarts`. Each send waits at most 10 seconds for the same promise. If a hook remains pending, repeated sends can each wait on that same unresolved promise; this is a concrete repeat-delay candidate to measure.
- `ExperimentalCoreRuntime.run()` awaits `resolveCapabilityHosts(...)` on every run (lines 2196-2206), before its `capability hosts ready` marker. Built-in hosts registered with `cache=false` are recreated per resolve; the registry's cache behavior is explicit in `electronSurfaceCapabilityHosts.ts:22-25, 46-84`.
- Tomny CLI processes are pooled with max 8 sessions and a 5-minute idle timeout (`tomnyCoreAdapter.ts:1633`; `sessionPool.ts:27-39`). The pool key includes session, target, workspace, provider scope, surface, MCP endpoint/header fingerprints, connector Tool Guide and tool-catalog patterns (`tomnyCoreAdapter.ts:526-573`). A changed connector set or Tool Guide creates a different process and repeats startup. The pool can also trim idle processes under resource pressure (`tomnyCoreAdapter.ts:1839-1842`).
- On a new process, provider credential/model resolution, strict workspace setup, HTTP connector schema discovery, process spawn, ready, and MCP acknowledgements all occur before the first model turn (`tomnyCoreAdapter.ts:1863-2055`).
- The process-level Tool Guide is rendered into the system prompt at spawn (`tomnyCoreAdapter.ts:1503-1564, 1576-1591`). Tool descriptions are not independently timed today.
- The current tool dispatcher uses 10-second connect/listTools bounds; its connection cache is local to a dispatcher instance. Need to measure how often a dispatcher is reconstructed for a turn and whether the email route repeatedly rediscovers schemas.

### Machine snapshot via read-only System Manager

At approximately 22:21 +07, the read-only machine snapshot showed:

- CPU: **100% overall**, all 16 logical cores at 100%.
- RAM: **14,996 / 16,147 MB used (93%)**, about **1,151 MB free**.
- Process inventory: 461 processes. Largest visible entries included a Node process at about 2,553 MB / 88% CPU, Microsoft Defender at about 1,295 MB, and Memory Compression at about 2,157 MB. The Node process command line was not resolved in this snapshot, so it is not attributed to TypeScript or any particular project.
- This level of host pressure is a credible contributor to slow process spawn, connector startup and resource-lease denial. It is **not proof** that it caused the specific failed email run.

## 5. Root-cause decision tree for the next pass

1. Obtain the failing run's exact journal reason first.
2. If `SENSITIVE_GOAL_DENIED`: reproduce the exact user goal through the same secret-firewall path and add a regression test only if a false positive is proven.
3. If `SECURITY_DENIED`: compare `capabilityGrant`, surface, actor, policy version and Trust reason code between the failing email run and successful Scene3D run.
4. If `RESOURCE_LEASE_REJECTED`: inspect coordinator queue/pressure and the exact requested lease; reproduce with a controlled coordinator test. Do not weaken admission limits without evidence.
5. If a thrown error occurs before `runKernel`: preserve the exact `[FoundationConv] Run threw before core started` message and stack before editing.
6. Independently inspect Gmail `server.toolGuide` against live schema names; test the missing/empty/stale guide cases and confirm that the adapter fails with an actionable connector-specific error rather than a generic chat failure.

## 6. Fix and timing plan

| Work | Start | Deadline | Current state |
|---|---:|---:|---|
| Foundation failure source trace | 22:21 07/12 | 08/12 10:00 | Journal confirms two `RESOURCE_LEASE_REJECTED` terminals in f90d; both hit the 30s queue deadline |
| Per-stage bootstrap measurements | 22:21 07/12 | 08/12 10:00 | Journal timing measured; no live per-phase sample; queue's internal blocking reason was not persisted |
| Root-cause fix + focused unit tests | 08/12 03:15 | 08/12 04:53 | Implemented: ResourceAdapter awaits shared init; queue wait capped at 120s; RunKernel records allowlisted causeCode + queueReason; 236 Foundation tests green |
| Client-ID vault/config framework (priority after Foundation investigation) | After 22:30 checkpoint | 08/12 12:00 | Not started in this investigation pass |

## 7. Checkpoint declaration

- The two historical f90d runs are confirmed as `RESOURCE_LEASE_REJECTED` at ~30s. Their exact queue reason remains unrecoverable from the old journal; the new event payload records an allowlisted `causeCode` and `queueReason` for future failures.
- Resource admission budgets, concurrency limits and memory ceilings are unchanged. Foundation now awaits the shared coordinator initialization before starting its queue timer, and the bounded normal-queue deadline is 120s (previously 30s).
- No email content, OAuth secret, bearer token or credential was read or copied.
- Tomny Check #354 still needs the manager's node update: the available app-control capability has no Check-node update action.
- Next: perform **TEST THẬT** with a real email conversation under controlled resource contention and inspect the new journal `causeCode` / `queueReason`. Gmail Tool Guide verification remains a separate task and requires a live connected Gmail server.

## 8. 2026-12-08 — Foundation resource-lease fix

- **Confirmed code defect:** Main registers the Resource bridge and starts `getResourceCoordinator().init()` detached from the rest of bridge bootstrap. A Foundation run can therefore arrive while the shared machine probe / state restore / initial persistence is still in progress. Previously, `ResourceAdapter` started a 30,000ms absolute deadline immediately and `requestLease` queued during `coordinator-initializing`; a slow cold start could consume the entire queue window even with no competing lease.
- **Fix A — readiness:** `ResourceAdapter` awaits the coordinator's shared, idempotent `init()` before it submits the request. Abort during initialization is checked before enqueue; failed initialization returns the safe code `RESOURCE_COORDINATOR_INITIALIZATION_FAILED`.
- **Fix B — normal queue window:** The Foundation queue deadline is now 120,000ms, still bounded. A normal queued run may wait 45 seconds for an active lease to release and continue. The ResourceCoordinator's admission limits, per-kind concurrency, memory ceiling, queue capacity and priority ordering are unchanged.
- **Fix C — diagnostics:** `ResourceRequestDeadlineError` captures the queue blocker at rejection time (`coordinator-initializing`, `concurrency-limit`, `memory-ceiling`, or `resource-pressure`). RunKernel journals only a fixed allowlist of `causeCode` and `queueReason`; arbitrary error messages, paths, prompts, mail content and tokens are never copied.
- **Regression evidence:** `ResourceAdapter` tests cover initialization taking 45 seconds, cancellation during initialization, and bounded init failure. RunKernel integration test queues an email-shaped run behind an active lease for 45 seconds (> old 30-second deadline), releases the blocker, and verifies the run completes without `run.failed`. ResourceCoordinator test verifies a deadline records `concurrency-limit`.
- **Verification:** targeted ResourceAdapter + RunKernel + ResourceCoordinator suites: 73/73 PASS. Full `tests/unit/foundation`: 24 files, 236/236 PASS (03:28:07 +07). No live email connector or production workload was invoked.
- **Historical qualification:** This proves the old 30s deadline was charged during coordinator initialization when the request arrived before `init()` completed, and proves the normal queue path now survives 45s. It does not prove that either 21:49/21:50 historical run was specifically blocked by initialization or concurrency; their old journal did not record that detail.
- **Tomny Check #354:** still requires a manual node update; no Check-node mutation capability is exposed in this MCP session. This investigation and test evidence are recorded in this document.
