# Tomny Harness SDK (development contract, v0.1)

This is a developer-local test API, not a production package loader or sandbox. It has no dependency on the IDE, Electron, the Tomny CLI or provider credentials.

A harness combines three independently versioned references: pipeline, chat toolset and execution logic. Model selection remains outside the manifest. An execution implementation is arbitrary developer code using host ports, not a fixed loop. Toolsets use scope `chat`; installed app-specific tools are not interchangeable with the chat toolset.

`validateHarness` checks exact refs, chat scope and the tool contract. `runHarnessDev` executes a developer-owned input/output pipeline, arbitrary execution logic and the selected toolset against an injected model host, with validation, budgets, cancellation and normalized events. The caller can supply deterministic fixture responses.

Run the working example from any terminal: `bun run packages/harness-sdk/src/cli.ts packages/harness-sdk/examples/research.ts`. To write a custom scenario, export a `scenario` object implementing `HarnessDevOptions` from a trusted local TypeScript file. No IDE dependency. Only run code you own/trust in this local runner; timeout cannot terminate non-cooperative synchronous code or undo side effects.

Run repository tests: `bunx vitest run tests/unit/harnessSdk/harnessSdk.test.ts`.

## Desktop package runtime v1

Settings → Harness Center selects the pipeline, Chat toolset and execution independently. Saved, runnable revisions appear in the separate Harness selector when Tomny Agent is selected. Model selection stays separate. A chat pins the selected revision; uninstalling or changing a dependency fails closed instead of silently switching modules. App toolsets remain surface-owned.

Third-party runnable modules use the `agent-capsule` package type and signed `contributions.harnessToolsets` and/or `contributions.harnessExecutions` entries. They are not App surfaces. The production ABI is `wasm-json-v1`; trusted local TypeScript scenarios above are a different developer test contract, not an automatic compiler to production Wasm.

Each module exports `memory`, `alloc(length)`, `invoke(pointer,length)`, and `result_len()`. The host writes UTF-8 JSON into module memory; invoke returns the result pointer; result_len returns its byte length. No imported functions, WASI, direct file or network access, or credentials. Module size <=256 KiB, declared memory maximum <=16 MiB, no tables, bounded JSON <=256 KiB. A tool receives its JSON/text value and returns JSON/text. An execution instance receives events and yields actions:

- Start event: `{kind:"start",prompt,modelId,tools}`; actions: `{kind:"model",messages:[{role,text}]}`, `{kind:"describe",id}`, `{kind:"tool",id,input}`, or `{kind:"return",text}`.
- The host supplies `model-result`, `tool-description`, or `tool-result` events. `{kind:"tool-search",query,offset?,limit?}` returns a scoped `tool-search-result` page; `describe` and `tool` accept any exact discovered id, not just the initial preview. Execution state lives in the isolated Wasm instance for that turn. The execution owns planning, branching, and completion. Model responses are text, not provider-native structured function calls.
- All model calls use the selected explicit provider/model and the Core broker. Tool calls require permission; unknown tools and stale package refs are refused. Custom execution consumes the Core-resolved interactive tool catalog, including authorized built-in and attached MCP tools (SSE, streamable HTTP and registered stdio). A replacement Toolset can explicitly select existing Core tools via `coreTools: ["tomny_read", "mcp__server__tool"]` alongside pure Wasm tools. The same selected tool identities, permission mode, connector risk checks, hooks and durable permission decisions apply to both execution adapters. A package reference or a tool selection is never a grant.
- Agent-tool attachment metadata is delivered using the same Core notice as the native Tomny adapter. The selected toolset must grant the relevant analysis tool; native binary attachment routes remain explicitly unsupported in custom execution. The current session action journal (`tomny_session_actions`) is available via the same Main-owned session scope (select the ID in `coreTools` for replacement toolsets). Existing host Pipeline still runs outside the selected execution. The local SDK is not a third-party JS sandbox.

## Independent mechanisms (V2)

A package may contribute `harnessStages` (new retrieval or pre-model step) or `harnessMechanisms` (replace a defined native implementation without changing pipeline order). Use the same capsule and ABI, with `id`, `title`, `description`, `slot`, `abi`, `wasm`. A saved profile pins the exact installed content reference. Supported slots and JSON contracts:

| Slot | Input | Output |
| --- | --- | --- |
| builtin:capability-rank | {kind:"capability-rank",candidates:[{id,name,description,score}]} | {selectedIds:[id]} (max 8 from the scoped shortlist) |
| builtin:context-builder | {kind:"context-builder",context} | {context} |
| builtin:model-response | {kind:"model-response",text} | {text} (custom execution only) |
| builtin:tool-policy | {kind:"tool-policy",tool} | {action:"none"\|"deny"\|"ask"} |
| builtin:session-context | {kind:"session-context",savedContextBytes} | {includeSavedContext:boolean} |

RTK can be replaced via a retrieve stage declaring `replaces:"builtin:rtk-knowledge"`. Core retains the policy, scope, approvals, storage and selected provider. This does not replace the model transport within the native CLI. Developer fixture tests execute a single independent mechanism with validated input/output, without network or credential access.

## Core-managed custom execution

A full custom execution can run without the native Tomny executable at the runtime boundary; a profile replacing only the Toolset still requires the native adapter. External agents and other surfaces cannot select custom Harnesses. Main validates a complete profile against the active catalog before committing it.

Ordinary interactive Connector operations are Core tool calls, governed by the action's risk and the user's grants; they are not restricted to read-only because the execution is custom. Live registered launches are revalidated before and after a call; remote credentials and placeholder values stay in Main. The pre-model retrieval contract remains read-only (no interactive approval channel). For backwards compatibility, an execution may declare `connectorReads: [{id, binding:{packageId,connectionId,tool}}]`. The `connector-read` action supplies `id` and `input` to the shared Core read gate. The connector must be manually attached, enabled and manifest-classified read-only; fresh user approval is required. The result event is `{kind:"connector-result",id,value}`. There is no arbitrary URL, command or credential access. Pipeline mechanisms with `usesContext:true` receive a bounded scrubbed `previousContext` from preceding steps; this data is not automatically sent to connectors. Connector stages use explicit configured arguments.

## Development and distribution

1. Build a zero-import Wasm module against the ABI, then embed its base64 bytes in a standard `tomny-package.json` contribution. Run `bun run packages/harness-sdk/examples/buildPackage.ts <new-directory>` for a deterministic fixture project.
2. IDE → Quick Test → Harness DevKit: load the manifest, choose a tool or execution, provide synthetic input and mock model responses, inspect the result and event trace. No installation or live model calls are made by this test.
3. Sign with the existing Store pack command: `bun run store:pack -- <project> --key <authorized-private.pem> --key-id <id>`. Keep private keys outside payload.
4. Use the existing Store publisher workflow with the authorized publisher identity and review fingerprint; agent-capsules require human review. No new signing authority or bypass. Install or import through Package Platform, select its contributions in Harness Center and choose the saved Harness in Chat.

Validation: `bunx vitest run tests/unit/harnessSdk tests/integration/catalog/packagePublishLifecycle.test.ts`. The integration test uses a local simulated Store, not a publication to the public catalog. Native CLI/model and packaged Electron GUI still need live acceptance testing.
