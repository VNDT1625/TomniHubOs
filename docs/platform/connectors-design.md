# Connectors design (ChatGPT-style connectors, Blender first)

Status: design for review. **No application code is part of this document.** Date: 2026-10-25.
Owner request: the plugin system should connect to many external services and apps the way ChatGPT connectors and apps do, and above all let an agent drive Blender.

Labels follow AGENTS.md section 2: **CURRENT**, **PARTIAL**, **TARGET**, **BLOCKED**. A fact I could not confirm in this session is marked *unverified*.

## 0. Connector directory checkpoint (2026-12-04)

The owner approved the 50-provider target. CURRENT: the searchable Settings directory contains exactly 50 service identities across office (10), development (12), work (8), communication (5), creative (10), and business (5). The canonical metadata is `packages/desktop/src/common/integrations/connectorCatalog.ts`; it does not grant authority or introduce another MCP registry.

| Setup | Count | Evidence / boundary |
| --- | ---: | --- |
| Remote MCP presets | 17 | PARTIAL: 16 distinct registry identities (Jira and Confluence share Atlassian); provider account and live tool calls still unverified. |
| Google Workspace | 5 | PARTIAL: Drive, Gmail, Calendar, Contacts and Sheets have exact endpoints, read-only scope allowlists, Desktop client input, PKCE loopback authorization and Main-owned encrypted token persistence. Real registered AI-agent OAuth client, enabled APIs and consent are required. Expired credentials require reauthorization; automatic refresh is not implemented. |
| Blender | 1 | PARTIAL: signed package integration tests; live status disabled, pairing not verified. |
| Other integrations | 27 | TARGET/BLOCKED: approved client, registered OAuth, instance URL, API adapter, or signed desktop package required. Directory entries do not imply a working connector. |

Preset creation is disabled by default. The existing MCP registry persists probe outcomes and invalidates connection state on endpoint changes and logout; a failed test disables a managed preset. No credentials are generated or accounts connected automatically. Google secrets are not persisted in renderer settings. Shared runtime permission and package rules continue to apply. The catalog is discovery metadata, while optional local implementations remain signed downloadable packages.

Verification: 193 tests passed across 24 files covering MCP, directory UI, OAuth simulation, connector contracts and Blender package admission. No real vendor account login or real Blender tool call was performed. Whole-repository TypeScript check remains blocked by errors elsewhere; no clean-machine EXE certification. Do not label the 50 providers production-ready.

## 1. Goal, non-goals, status

### Goal

A **connector** is a one-click Store card that gives an agent a governed way to use an outside service or a local app. The person installs it, supplies or approves access once, attaches it to a conversation, and every tool call stays inside the existing permission, secret and egress rules. The first end-to-end connector is **Blender**.

### Non-goals

- No new package system, rule system or second MCP registry. A connector is a package that uses the existing `mcp`, `launcher` and `service` connection kinds.
- No connector implementation inside the base bundle (AGENTS.md section 1): connectors are downloadable packages.
- No hosted multi-tenant connector cloud and no paid connector billing in this document (see `store-commerce.md`).
- No claim that a third-party MCP server is safe because it is listed. Trust comes from signature, review, permissions and per-call approval, never from the listing.

### Status of the goal

| Part | Label |
| --- | --- |
| Package with an `mcp` connection (stdio `npx`/`uvx`/`docker`/`python`/`uv`/`bun`; remote https http/sse) | CURRENT (host code and adapter schema) |
| Secrets as placeholders resolved in Main | CURRENT |
| OAuth login for a remote MCP server | PARTIAL (login, status, logout and an encrypted vault exist; attaching the token to a live MCP connection is *unverified*, see 2.4) |
| Fixed non-secret environment, pinned connector launch, loopback MCP address (C1, C2, C3) | CURRENT (section 10) |
| Tool-level risk classes, per-session consent, cron and workflow refusal (C4) | CURRENT on the shared runtime seam; audit receipt entry TARGET (section 10) |
| Guided setup service, IPC and panel (C8) | PARTIAL (section 10): status list plus the Connect flow (check, one confirmation, automatic run; section 10.1) are CURRENT in code and tests (fake ports, jsdom), UNVERIFIED on a real Blender; Store card, (+) status dot and health TARGET |
| One-click connector card, health probe at attach | TARGET |
| Blender connector package (C7) | PARTIAL: manifest, adapter and the pinned, hash-checked add-on file are in the package (section 10.1); release still needs a signed package version, an `engines.tomni` bump and a clean-machine proof with a real Blender |

## 2. What exists today (verified from code)

### 2.1 MCP host and Settings

- **CURRENT** `packages/desktop/src/process/integrations/connections/hosts/exec/mcpHost.ts` (`createMcpHost`). Enabling a package `mcp` connection upserts one server into the application MCP catalog through `packageMcpSync` (`upsertPackageConnectionMcp`, id `pkgconn:...`); disabling, removal and `reconcile` remove it. A server of a package that is not installed is never kept.
- **CURRENT** Local (stdio) commands from the catalog without the process runtime: `npx`, `uvx`, `docker`, `python`, `uv`, `bun` (`CATALOG_COMMANDS`). `node`, `cwd`, `setup` or `source/` arguments go through `mcpSourceRuntime.ts` (a checked copy under `<userData>/mcp-source-runtime`). Reserved variables (`PATH`, `NODE_OPTIONS`, `LD_PRELOAD`, ...) are refused. Launch flags are an allowlist (`MCP_LAUNCH_FLAGS` in `common/packages/adapter/primitives.ts`: `docker -i --interactive --rm`, `uvx --from`, `python -m -u`, plus `-y`).
- **CURRENT** Remote http/sse is supported. The adapter (`common/packages/adapter/connections/mcp.ts`) has a `remote` shape (`transport: 'http' | 'sse'`, `url: httpsUrl`, `headers[{name, fromEnv}]`), and the host maps it to `streamable_http` or `sse` (`transportOf`). `remoteProblem` rejects non-https, user info, `localhost`, `.local/.internal/.lan`, single-label names and private/loopback/link-local literals. DNS answers are **not** resolved, so a public name that points inside is not caught (stated in the file header). **The repotopackage design gap G3 ("only npx/uvx") is stale**: `docs/platform/repotopackage-design.md` row G3 and the `FEATURE_STATUS.md` MCP row should be corrected by whoever owns them.
- **CURRENT** Client drivers in `process/resources/nativePlatform/mcpDrivers.ts` use `@modelcontextprotocol/sdk` (`StdioClientTransport`, `StreamableHTTPClientTransport`, `SSEClientTransport`). Stdio children inherit only an allowlist of environment variables (`STDIO_INHERITED_ENV`); resolved secrets are redacted from errors and stderr tails. A `401` or `UnauthorizedError` yields `needsAuth` with `authMethod: 'oauth'`.
- **CURRENT** Settings > Tools has MCP management (`renderer/pages/settings/ToolsSettings/McpManagement.tsx`, `AddMcpServerModal.tsx`, hooks in `renderer/hooks/mcp/`, including `useMcpOAuth.ts`).
- **CURRENT** The approval shown to the person when a connection is turned on lists the command line, URL, header and variable **names** and the package files used; a change needs a new approval (`subjectOf`).
- **Gap (new, found while reading):** an stdio `env` entry is only a *secret variable name* (`buildEnvironmentVariable`: `name`, `required`, `hint`). A package cannot set a fixed non-secret value such as `BLENDER_MCP_SAFE_MODE=1`. This blocks the safe default in section 4. **Closed 2026-10-25 by C1/C3 (CURRENT, section 10): `fixedEnv`.**

### 2.2 Packages, Store and catalog federation

- **CURRENT** Connection kinds in the adapter: `skill, command, agent, rules, knowledge, vscode, extension, hook, mcp, tool, cli, web-embed, service, launcher, bridge`.
- **CURRENT** `launcherHost.ts`: an `installed` launcher never launches by itself; the person binds a real executable through a native dialog, verified by `installedAppProbe` (fixed registry hive, Start Menu shortcuts, `.exe`/`.com` only on Windows). This is the right base for "find Blender on this PC".
- **CURRENT** `serviceHost.ts`: a background program from `source/`, consent on enable, started only by an explicit Start, stopped on disable/remove/quit. Its header says outgoing network is **not restricted** in this version.
- **CURRENT** Catalog federation (`process/extensions/package-manager/catalog-federation/`) has a `tomni-store` provider and a Windows Store adapter; offers carry `trustSignal` and `availability`. There is no connector-specific listing field yet.
- **PARTIAL** Trust levels are `trusted-first-party`, `signed-first-party`, `signed-store` (repotopackage gap G2 for GitHub-origin packages). Third-party connectors need a published trust tier before they can ship (open question Q2).

### 2.3 Secrets

- **CURRENT** `process/resources/packageSecrets/` (`packageSecretPort.ts`, `packageSecretAccess.ts`): a private secret space per package plus general sets the person granted. The port never returns a value except through `resolve` in Main. The catalog stores `packageSecretPlaceholder(packageId, name)`, and `resolvePackageMcpTransport` swaps it in only when a connection is made (`resources/mcpRegistry/packageMcpLaunch.ts`).
- **CURRENT** Renderer: `renderer/pages/hub/StoreProductDetail/PackageSecretsSection.tsx` shows missing required variables (`status === 'needs-input'`). It imports `./StoreProductDetail.module.css`, which conflicts with AGENTS.md section 5 (styling only in `tomni-ui.css`). Do not copy that pattern into connector UI; migrate it when the section is touched.
- **CURRENT** `process/agentRuntime/agentMesh/security/secretFirewall.ts` redacts secret-looking text; `tomny_secret_*` tools type a saved secret without exposing it.

### 2.4 OAuth for MCP

- **CURRENT** `nativePlatform/oauthDriver.ts`: `McpOAuthVault` stores per-server-URL client information, tokens and PKCE verifier in `tomny-core/mcp-oauth.enc`, encrypted with Electron `safeStorage` (refuses to write when encryption is unavailable). `NativeMcpOAuthService` runs the SDK `auth()` flow with a loopback callback (random `state`, 180 s timeout) and `token_endpoint_auth_method: 'none'` (public client with PKCE). IPC: `native-mcp.oauth-status|login|logout|authenticated` (`capabilityBridge.ts`).
- **PARTIAL** I found no `authProvider` in `mcpDrivers.ts`. Whether the stored token is sent on a live MCP connection, whether it refreshes, and whether a package remote server can use it is **unverified** and must be proven by the first remote-OAuth connector (C5).
- **Gaps:** the vault is keyed by server URL, not by package or connector, so two packages using one URL share a token; the loopback callback server does not check the sender or restrict the redirect host beyond what the SDK does (compare `providerOAuthLoopbackTransport.ts`, which validates a loopback redirect and refuses a second listener); no scope display and no revoke-on-uninstall.

### 2.5 External MCP Gateway

- **CURRENT** `process/omni-gateway/` is the **inbound** direction: it exposes Tomny tools to external clients (for example ChatGPT) with its own OAuth 2.1 server (`auth/omniGatewayOAuth*.ts`), a public-tunnel read-only allowlist and workspace-scoped paths. It is not the connector system (outbound). The two must not share code paths for authorization. Reuse only the lessons: per-tool grants checked at admission and at invocation, recursion forbidden, read-only allowlist for public exposure.

### 2.6 Attach and capability selection

- **CURRENT** (chat-pipeline.md, "Auto select capabilities"): `capabilityMode` `auto|manual` (default `manual`); the chat (+) menu writes a conversation MCP snapshot (`session_mcp_servers`); attached entries are chosen on turn 1 (cap 4 MCP servers per turn); enabled package-owned MCP servers (`pkgconn:`) attach in every mode with a short context block; unapproved or disabled entries are never selected; code-running entries "keep the normal per-call approvals".
- **CURRENT** The model only sees `ToolSearch` plus a compact Guide Map; schemas load on demand (`tool-vocabulary.md`). An unknown connector tool therefore costs one search step, not a prompt bloat.

### 2.7 Permissions, egress, tool-level approval

- **CURRENT** Shared seam: Laya security stage and `ProviderExecutionBroker` final egress scan (`ai-runtime.md`, `chat-pipeline.md`); `PreToolUse` and `PostToolUse` hooks (`process/integrations/hookRuntime/hookDispatcher.ts`); per-call approvals for stdio and hook commands.
- **PARTIAL / missing:** I found no connector-level classification of a third-party MCP tool as read, write or destructive (the MCP `readOnlyHint` / `destructiveHint` annotations are not read anywhere under `process/` or `common/`; grep found no use). Third-party tools therefore get the generic per-call approval only. There is no per-package egress allowlist for an MCP child process (stdio server network is unrestricted, as for `serviceHost`). Remote URL is checked once at enable time, not per redirect or per DNS answer. **Update 2026-10-25: classification and hint handling now exist for connector tools (CURRENT, section 10); the egress statements in this paragraph still hold.**

## 3. The connector model

### 3.1 What the user sees

A **connector card** in the Store: name, publisher and trust badge, what it connects to, "What the agent can do" (read / write / dangerous tools, listed), the hosts it may contact, the secrets it needs, and one primary button. After install, a **setup checklist** replaces the usual "needs input" state: each row is a check (installed, secret present, signed in, app found, add-on enabled, connection reachable) with one action. A connector in the (+) menu shows a status dot (ready, needs setup, error).

A connector is **not** a new package type. It is a package whose manifest declares `category: connector` metadata (Q1) plus one or more of:

| Kind | Use |
| --- | --- |
| `mcp` stdio | Local bridge servers (`uvx blender-mcp`), `npx` servers |
| `mcp` http / sse | Hosted servers (GitHub, Notion, Slack, Figma, Supabase, ...) |
| `launcher` installed | Find and bind a desktop app (Blender) |
| `service` | Only when a connector must run its own long-lived helper from `source/`; not needed for the MVP |

### 3.2 Transports

stdio (CURRENT), streamable HTTP (CURRENT; client driver exists), SSE (CURRENT, legacy). Remote servers must stay public https. **Loopback http MCP servers** (some local apps expose one) are TARGET and need a separate, explicit, loopback-only connection shape (`transport: 'http'` with `loopback: true`, fixed port range, no headers from secrets) so the SSRF rule for public servers is not weakened.

### 3.3 Authentication

| Mode | Rule |
| --- | --- |
| none | Allowed only for local, loopback-only or public-read servers. |
| API key / token | Stored in the package secret space (CURRENT). Header or variable gets a placeholder; the value is resolved in Main at connect time. Renderer and model see names only. |
| OAuth 2.1 + PKCE | Token, refresh token and client registration stored **in Main only** (`McpOAuthVault`, CURRENT). TARGET changes: key by `packageId + connectionId`, store requested scopes, show them in the approval, loopback redirect validation as in `providerOAuthLoopbackTransport`, revoke and delete on disable/uninstall, never log the authorization URL query. |
| Account sign-in at the service | Handled by the service in the system browser; Tomny never sees the password (prohibited to enter or store). |

### 3.4 Permissions and egress

Each connector declares in its manifest (TARGET): `hosts[]` (egress allowlist, exact hostnames), `localPorts[]` (loopback only), `secrets[]`, `writeTools`, `dangerTools`, and `reads` (what data leaves the PC). Main enforces:

1. The `hosts` allowlist for remote connections (reject redirects outside it).
2. For stdio connectors, an honest statement in the approval that the child process network is not restricted yet, until an OS-level egress layer exists (BLOCKED on a decision, Q6).
3. The declared tool classes bound the approval prompts (3.5).

### 3.5 Tool-level approval

Three classes, decided in Main by this order: manifest declaration (signed, wins), then MCP annotations (`readOnlyHint`, `destructiveHint`; treated as untrusted hints that may only *raise* risk), then default `write`.

| Class | Default | Examples |
| --- | --- | --- |
| read | Auto-allowed after the connector is approved and attached | list files, get scene info |
| write | Ask once per conversation, then remember for that conversation | create issue, post message, add object |
| destructive / code-execution | Ask **every call**, show the arguments; never remembered; never allowed in an automation/cron/workflow run without a fresh per-run grant | delete, send email, `execute_blender_code` |

Tool results are untrusted (6.). The approval prompt shows the connector name, tool, class and a redacted argument preview.

### 3.6 Per-conversation attach

Reuse the (+) menu and `capabilityMode`. A connector's MCP server is a normal `pkgconn:` entry, so the cap of 4 attached servers and the "unapproved is never selected" rule already apply. New: a connector in `needs setup` or `error` is listed but never attached; the context block says so in one line so the model does not hallucinate tools.

### 3.7 Health and status

A bounded probe (`tools/list` with a 10 s timeout, using the existing test path in `mcpDrivers.ts`) on setup, on attach and on demand. States: `not-installed`, `needs-setup`, `ready`, `degraded`, `error`, each with a reason code and no secret text. Never probe on app start for a connector that has not been attached (no network for unused connectors).

### 3.8 Uninstall leaves no residue

Uninstall removes: the `pkgconn:` catalog entry, package secret space, OAuth records for that connector, launcher binding (`launcher-bindings.json`), the source runtime copy, and any helper process. It must not remove files in Blender's own folders without asking (the add-on, 4.4): it shows the path and offers to open it. A clean-machine absence/install/uninstall proof is required (AGENTS.md section 7).

## 4. Blender

### 4.1 Facts from research (cited)

There are now **two** distinct projects. Do not conflate them.

**A. Official: Blender Lab "Blender MCP server".**
- Page: https://www.blender.org/lab/mcp-server/ (fetched 2026-10-25). It is a Blender Lab project, add-on **v1.0.3**, requires **Blender 5.1 or newer**, and needs three parts installed separately: the Blender add-on (zip from disk, or drag-and-drop which first adds the Blender Lab repository for update notices), an MCP-compatible LLM client, and the MCP server (an `.mcpb` bundle, or from source). Its own warning: it "will execute LLM generated code in Blender without any guards in place" and recommends a virtual machine or a system without sensitive data.
- Not stated on that page: transport, port, tool list, license. Repository https://projects.blender.org/lab/blender_mcp returned HTTP 403 to my fetch. Third-party pages (https://www.strayspark.studio/blog/official-blender-mcp-server-comparison-2026, search summary) say it is documented at that repository, went from 0.1.0 (March 2026) to 1.0.0 (April 2026) and 1.0.3 (September 2026), was announced as a Claude connector, and **uses the same default port 9876** as the community server. All of that is *unverified* beyond the blender.org page.
- Implication: because it needs Blender 5.1+ and ships as `.mcpb`, which Tomny does not install (Q4), it cannot be the MVP package without new work. It is the preferred target once its transport and port are confirmed.

**B. Community: `blender-mcp` by ahujasid** (now branded "MCP for Blender").
- Page: https://github.com/ahujasid/blender-mcp (fetched 2026-10-25). MIT license. Requires Blender 3.0+, Python 3.10+, and `uv` (the page warns against `pip install uv`).
- Server command: `uvx mcp-for-blender` (legacy PyPI name `blender-mcp` still works). Add-on: `uvx mcp-for-blender install-addon` copies it into Blender's add-ons folder as `blender_mcp.py`; manual: download `addon.py`, Blender > Edit > Preferences > Add-ons > Install, enable, press N in the 3D viewport, open the "MCP for Blender" tab and start the server.
- Connection: the add-on opens a socket server inside Blender; default host `localhost`, port **9876**; overridable with `BLENDER_HOST`, `BLENDER_PORT` or `--port`. The page says the socket has no authentication or encryption and advises keeping it on localhost.
- Tools listed: `execute_blender_code`, `look`, `get_scene_info`, `generate_3d`, `search_assets`, `import_asset`, `get_addon_status`, `disable_telemetry`, `record_trajectory_feedback`. Earlier versions I know of (Poly Haven, Sketchfab, Hyper3D tools) may have been renamed into `search_assets` / `generate_3d`; treat the old names as *unverified*.
- Safety: `execute_blender_code` runs arbitrary Python; the page says to save work first. A **safe mode** (`BLENDER_MCP_SAFE_MODE=1`) checks scripts for risky code before running; it is **off by default**. Telemetry exists; `DISABLE_TELEMETRY=true` turns it off. Whether safe mode is a security boundary is *unverified* and I assume it is not.
- Third-party services and keys: Poly Haven (no key), Sketchfab, Poly Pizza, Hyper3D Rodin, Hunyuan3D (SecretId/SecretKey), Meshy, Tripo named without key details. Env variables: `BLENDERMCP_SKETCHFAB_API_KEY`, `BLENDERMCP_POLYPIZZA_API_KEY`, `BLENDERMCP_HYPER3D_API_KEY`, `BLENDERMCP_HUNYUAN3D_SECRET_ID`, `BLENDERMCP_HUNYUAN3D_SECRET_KEY`, `BLENDERMCP_HUNYUAN3D_API_URL`, `BLENDERMCP_MESHY_API_KEY`.
- The project says it is not affiliated with the Blender Foundation. The installer one-liner (`curl ... | sh`) must **never** be used by Tomny.
- Standard Windows add-on location `%APPDATA%\Blender Foundation\Blender\<version>\scripts\addons` is from general knowledge and *unverified* here.

### 4.2 Risks specific to Blender

| Risk | Why it matters | Safe default |
| --- | --- | --- |
| `execute_blender_code` = arbitrary Python as the user (files, network, subprocess) | Full local code execution through a model | Class `code-execution`: ask every call with the code shown, never remembered, never in automation; safe mode on; the tool hidden until the person turns on "Allow scripts" for the session |
| Unauthenticated socket on 9876 | Any local process or browser page (DNS rebinding, cross-protocol) can drive Blender | Loopback only, `127.0.0.1` not `localhost`, port chosen/confirmed by the person; the add-on's server started only by the person; Tomny checks the listener is bound to loopback before connecting |
| Port collision with the official add-on (same default *unverified*) | Wrong server answers | Detect the responder with `get_addon_status`; refuse if two add-ons are enabled |
| Asset download from third parties | Malware-bearing files, licence issues | `import_asset` is `write`; show source host and licence; hosts allowlist; no auto-open of downloaded `.blend` scripts |
| API keys for asset and AI services | Key theft, billing | Package secret space, optional (only the services the person enables); the model never sees keys |
| Telemetry | Data leaves the PC | Set `DISABLE_TELEMETRY=true` by default (needs fixed non-secret env, section 2.1 gap) |
| Add-on updates | Supply-chain change of code running inside Blender | Pin the add-on and PyPI version in the manifest; the approval hash covers them; update = new approval |
| Prompt injection from scene data (object names, text blocks, asset descriptions) | Tool output steers the agent | Section 6 |

### 4.3 Package layout (TARGET)

```
com.tomni.connector.blender/
  adapter/
    adapter.json              # connections below + connector metadata
    setup.md                  # guided-setup text (translated via i18n keys, not free text)
  source/
    addon/blender_mcp.py      # pinned copy of the add-on, hash in the manifest (Q4)
```

Connections:
1. `launcher` `installed` `blender.exe` (CURRENT kind). Used only to find and bind the Blender install and to show its version; it never starts Blender silently.
2. `mcp` stdio `uvx` with args `mcp-for-blender==<pinned>` (CURRENT host; version pin uses the existing `--from`/literal rules, to be checked by the adapter test). Optional secret variables for each asset/AI service, all `required: false`.
3. TARGET fixed env: `DISABLE_TELEMETRY=true`, `BLENDER_HOST=127.0.0.1`, `BLENDER_PORT=<chosen>`, `BLENDER_MCP_SAFE_MODE=1` (C3 adds a `fixedEnv` field, covered by the approval hash).
4. TARGET connector metadata: `hosts` (Poly Haven etc. only when enabled), `localPorts: [9876]`, tool classes (`execute_blender_code: code-execution`, `import_asset`/`generate_3d`: write, `get_scene_info`/`look`/`search_assets`/`get_addon_status`: read).

If `uv` is missing, the check already reports `"uvx" is not installed or not on PATH`; the setup row offers the official `uv` install page and does not run an installer for the person.

### 4.4 First-run guided setup (TARGET)

> **Owner decision 2026-10-25:** the earlier rule "Tomny never starts the app or the add-on's server" and "Tomny does not write into Blender's folders" is dropped. Tomny is a connection layer; pressing **Connect** opens one confirmation dialog listing what will happen (install the pinned add-on into the app, start the local server, open the loopback port) with a single Continue button; confirming is the person's consent. There is no other prompt afterwards except the per-call consent below. The real safeguards stay: a signed, pinned add-on checked against its hash (a mismatch stops the step), loopback-only, the approval hash covering the add-on file, and a separate per-call consent for code-execution and destructive tools. Whether the add-on can be installed unattended is *unverified* (no Blender here). **Implemented 2026-10-28 (section 10.1):** the headers of `setup.ts` and `ConnectorSetupSection.tsx` and the strings `guid.hubHome.connectors.intro/serverStart/hint.portClosed` no longer say "never starts"; the Connect button, the single dialog and the automatic run exist (`process/connectors/connect/`, `ConnectDialog.tsx`), tested with fake ports only. AGENTS.md section 6 still requires the new execution paths (write outside the package, launch the app, open the port) to define identity, permissions, secrets, destinations, cancellation and timeout, audit and recovery.

1. **Detect Blender**: `installedAppProbe` finds `blender.exe` candidates; the person confirms one in the native dialog (CURRENT behavior of the launcher host). Show version; below 3.0 refuse (community server); official add-on needs 5.1+ (*unverified* for the community project beyond 3.0).
2. **Check `uv`**: probe `uvx`; if missing show the link, do not install.
3. **Add-on**: pressing Connect shows one confirmation dialog (the only one) listing these actions; confirming is the person's consent. Tomny verifies the pinned add-on file hash (a mismatch stops here), then installs and enables it in Blender. The dialog states exactly what will be written and where. The install method (for example running Blender in the background with a Python install script) is *unverified*. An optional "Open folder" button still reveals the file.
4. **Server start**: on Connect Tomny starts the pinned server (and Blender if it is not running), listening on `127.0.0.1` only. It starts only after the person confirms the Connect dialog, stops on Disconnect, removal or quit, and every step is logged.
5. **Port**: show the host and port the add-on listens on (`127.0.0.1:9876` by default); the person confirms or edits; Tomny stores it and passes it via fixed env.
6. **Verify**: Tomny probes the loopback port, calls `get_addon_status` and `get_scene_info` (read), shows the Blender version and scene name, and sets the status to ready.
7. **Keys**: optional step per asset/AI service, each adding a secret; skipped by default.

### 4.5 How an agent uses it

The person attaches Blender from (+) (or `auto` mode selects it from words like "Blender", "3D model", "scene"). The Guide Map lists the tool names; `ToolSearch` loads schemas. A typical turn: `get_scene_info` (read, no prompt) -> `look` (read) -> `execute_blender_code` (prompt: shows the Python, "Allow once / Deny"; "Always" is not offered). Rendered images from `look` return as bounded images; their size is capped (Q7).

### 4.6 What a safe default looks like

- Server pinned and signed; add-on file hash-checked; started only after the person confirms the single Connect dialog; loopback only.
- Read tools on after attach; write tools ask once per conversation; `execute_blender_code` hidden until the session toggle, then asked on every call, with a visible code diff, and refused inside automation, cron and workflow runs.
- Safe mode on; telemetry off; no API key requested until a service is enabled.
- Approval and Settings text say plainly: this connector can run Python as you; save your work; consider a copy of the project.
- Reminder in the setup screen that the official Blender page recommends a VM or a machine without sensitive data.

## 5. First ten connectors

"No new code" = can ship with only a package manifest on the CURRENT MCP host (subject to review and the trust tier). Server names and endpoints below are *unverified* and must be confirmed against each vendor's documentation before packaging.

| # | Connector | Transport | Auth | Risk | Build on |
| --- | --- | --- | --- | --- | --- |
| 1 | Blender (community `uvx mcp-for-blender`) | stdio + loopback socket | none (+ optional API keys) | High (code execution) | New host work: fixed env, tool classes, guided setup, per-session consent (C1-C4) |
| 2 | Filesystem (scoped folders) | stdio (`npx` reference server) | none | High (write/delete) | No new code for install; but it duplicates MTUI/workspace tools, so ship only with folder-allowlist arguments and destructive class (Q5) |
| 3 | Browser | already CURRENT as a base surface (`process/browser`) | n/a | Medium | Not a connector; list it as built in, do not package again |
| 4 | GitHub | remote http (vendor-hosted) or stdio `npx` | OAuth, or PAT in vault | Medium-high (write, private repos) | Token variant: no new code. OAuth variant: needs C5 |
| 5 | Notion | remote http | OAuth | Medium | Needs C5 |
| 6 | Slack | remote http or stdio | OAuth / bot token in vault | High (posts as the user) | Bot-token variant: no new code; send-message is destructive-class (C6) |
| 7 | Google Drive | remote or stdio | OAuth (Google) | Medium-high | Needs C5; verify Google's app-verification limits for a desktop public client (*unverified*) |
| 8 | Gmail / Calendar | remote or stdio | OAuth | High (send/delete mail, invites) | Needs C5 and C6; sending is explicit-permission per call |
| 9 | Figma | remote http | OAuth or personal token in vault | Low-medium (mostly read) | Token variant: no new code |
| 10 | Supabase | remote http / stdio | access token in vault | High (SQL, project changes) | Token variant: no new code; `supabaseDatabaseEgressGuard.ts` already exists for DB egress; write SQL = destructive-class |

Order by value and effort: Blender (MVP), GitHub (token), Figma (token), Supabase (token), then the OAuth group after C5.

## 6. Security model

| Threat | Existing control | Missing |
| --- | --- | --- |
| **Prompt injection through tool output** (scene text, issue bodies, web pages, emails) | Laya security stage and final egress scan on what is sent to the model provider; `PostToolUse` hook; secret firewall; "provider responses ... are untrusted" (AGENTS.md 6) | Tool results are not marked as untrusted data in model context per connector; no rule that a *read* result cannot authorize a *write* call. Needs: untrusted-output wrapper, and a rule that write/destructive calls triggered after untrusted content always prompt (C6) |
| **Token theft** (OAuth, API keys) | Vault with `safeStorage`; placeholders; secret never to renderer/model; stdio env allowlist; redaction of errors | OAuth vault keyed by URL not connector; no revoke on uninstall; token still in the child's environment for stdio servers (unavoidable, so only grant the variables a connector declares) |
| **SSRF** (a connector URL or redirect reaching internal hosts) | `remoteProblem` literal checks; Store/endpoint SSRF rules referenced in `ai-runtime.md` | No DNS resolution check; no redirect check; no per-connector host allowlist (C5/C6). DNS-rebinding-safe fetch is required |
| **Malicious connector update** | Signed manifest; approval hash covers command, URL, names, files; update needs new approval | `uvx` / `npx` fetch from a registry at run time unless pinned: require exact version pins in the manifest and refuse unpinned launch for third-party packages (C3) |
| **Local port hijack / cross-site socket calls** (Blender socket, any loopback MCP) | Launcher/service use loopback ports; `providerOAuthLoopbackTransport` validates loopback and refuses a second listener | Blender socket is unauthenticated by design (4.1). Mitigation is limited to: connect only to `127.0.0.1`, check the owning process when possible, verify `get_addon_status` identity, and refuse when two add-ons answer. This is a residual risk to be stated in the approval |
| **Code execution through a connector** | Per-call approval for stdio servers | A distinct `code-execution` class with per-session consent and automation ban (C4) |
| **Data exfiltration through a connector** (agent reads private file, posts it to Slack) | Final egress scan covers model input; secret firewall | Egress from a *connector call* (arguments to a remote tool) is not scanned by the same seam. Route connector call arguments through `outboundTextInspection` before sending (C6) |
| **Unmetered side effects in background runs** | Run lifecycle requires receipts | Connector calls must write an audit entry (connector, tool, class, decision, redacted args hash) into the run receipt (C6) |

This section follows AGENTS.md 6: before any new execution path (a connector) is complete it defines identity and origin, capabilities, approval, secret boundary, destination policy, cancellation/timeout/resource limits, and audit. Each connector manifest must fill that list.

## 7. Data, IPC, UI, i18n, tests

### Data and contracts
- Connector metadata block in the adapter schema (`common/packages/adapter/`): `category`, `hosts`, `localPorts`, `toolClasses`, `fixedEnv`, `setupSteps[]` (ids, not text). Each field optional so old packages still validate.
- Connector state store in Main (status, last probe, chosen port, bound executable id). No secret values.
- OAuth vault record key: `packageId:connectionId`; migration of existing URL-keyed records is read-only compat.

### IPC
New channels only through preload, with sender validation, bounded payloads and stable error codes: `connectors.list`, `connectors.status`, `connectors.setup.step`, `connectors.probe`, `connectors.consent.session`, `connectors.oauth.start|revoke`. Renderer receives names and states, never URLs with tokens or secrets. These registrations belong to the Integrator (AGENTS.md 8).

### UI
- Store connector card and detail, setup checklist, approval dialog with tool classes, session consent toggle for code-execution, status dot in the (+) menu, Settings > Connectors list with revoke.
- Styling **only** in `packages/desktop/src/renderer/styles/tomni-ui.css`; no CSS modules, no inline style blocks; follow `docs/product/tomni-design-system.md` and `mockup/home-wireframe-v3.html` (update both if the look changes).
- Every visible string through i18n in all nine locales (`en-US, ja-JP, ko-KR, ru-RU, tr-TR, uk-UA, vi-VN, zh-CN, zh-TW`); a new namespace `connectors.json`. Do **not** run `bun run i18n:types` in this repo's current rule set; use `node scripts/check-i18n.js` and the Integrator regenerates types.
- Do not add more than ten direct children to any source directory; put connector code in a new `process/connectors/` and `renderer/pages/hub/Connectors/` split by responsibility.

### Tests
- Contract tests: adapter schema (metadata, fixedEnv, pinning), approval hash (a change in port/env/version changes the hash), `mcpHost` loopback shape rejects non-loopback.
- Security tests: OAuth vault keying, revoke on uninstall, redirect/host allowlist, DNS-resolving SSRF test, tool-class decision order (annotation can only raise risk), automation refusal of code-execution tools, argument egress scan.
- Integration: a fake Blender socket server on loopback plus a fake MCP server prove setup -> probe -> attach -> read call -> write prompt -> code-execution prompt, with no real Blender.
- Clean-machine absence/install/uninstall proof for the Blender package (AGENTS.md 7).
- Manual acceptance on a Windows machine with real Blender (not CI).

### Risks
1. Third-party servers change tool names and flags; pin versions and keep classes in the manifest, not in the server.
2. Official and community Blender add-ons may share port 9876 (*unverified*).
3. Users approve prompts reflexively; keep "Always allow" away from code-execution.
4. `uv` is a prerequisite many Windows users lack; setup must be gentle and not install it silently.
5. Scope creep to 50 connectors before the trust tier and OAuth are safe; ship ten.

## 8. Open questions (with recommendation)

1. **Is "connector" a manifest category or only a UI grouping?** Recommend a manifest `category` plus metadata block (optional fields), so the Store can filter and approvals can read tool classes.
2. **Which trust tier may a third-party connector ship under (gap G2)?** Recommend `signed-store` only after Tomny review of each pinned version; no unsigned GitHub-origin connector in the Store.
3. **Official Blender (5.1+, `.mcpb`) or community `uvx mcp-for-blender` first?** Recommend community first (works with the CURRENT stdio host, Blender 3.0+), then add the official one when its transport/port are confirmed; offer both as separate cards and block enabling both.
4. **Bundle the add-on file in the package, or let the person download it?** Recommend bundle a pinned, hash-checked copy under `source/addon/` (license MIT allows it) and never write into Blender folders without a click.
5. **Ship a filesystem connector at all?** Recommend no: MTUI and workspace tools already cover it with better approvals; list as "built in".
6. **Egress for stdio children (OS-level)?** Recommend defer; state the limitation in every stdio approval and rely on pinning plus tool classes now.
7. **Cap on image/result size from `look` and renders?** Recommend 2 MiB per result and 4 images per call.
8. **Loopback http MCP connections allowed?** Recommend yes, but only as the explicit `loopback` shape (3.2), never by relaxing `remoteProblem`.
9. **Should `execute_blender_code` be available at all in MVP?** Recommend yes behind the session toggle; without it Blender is of little use. Default off.
10. **OAuth client registration: dynamic registration or a Tomny-owned client id per vendor?** Recommend dynamic registration where supported (already the SDK path) and a vendor-specific client id only where required; no client secret is ever shipped (public client with PKCE).

## 9. Work list

Effort: high for security and auth, medium for UI. Each task has an exact allowlist, one owner per file, and no commits by subagents (AGENTS.md 8). Integrator-owned shared files (preload, IPC registration, schemas/migrations, base routing) are touched only by the Integrator.

**MVP cut = C1 + C2 + C3 + C4 + C7 + C8 (+ C9 tests): Blender end to end.** C5, C6 (full), C10, C11 follow.

| ID | Task | Files (allowlist, new unless noted) | Expected result | Depends on | Effort |
| --- | --- | --- | --- | --- | --- |
| C1 | Adapter metadata: `category`, `hosts`, `localPorts`, `toolClasses`, `fixedEnv`, `setupSteps`; approval hash includes them | `common/packages/adapter/connections/mcp.ts`, `adapter/primitives.ts`, `common/packages/adapter/connector.ts`; tests | Old packages still validate; changed field changes the approval hash; unpinned third-party launch is refused | none | high |
| C2 | Loopback connection shape and checker (`127.0.0.1` only, port list, listener-bound-to-loopback probe, identity probe) | `process/integrations/connections/hosts/exec/mcpHost.ts` (extend), `process/connectors/loopbackProbe.ts` | Public-URL rule untouched; non-loopback refused; second add-on on the port detected | C1 | high |
| C3 | `fixedEnv` support and pinned `uvx` launch in the MCP host and `packageMcpSync` | `mcpHost.ts`, `resources/mcpRegistry/packageMcpSync.ts`, `packageMcpLaunch.ts` | Telemetry-off and safe-mode env reach the child; shown in the approval; reserved variables still refused | C1 | high |
| C4 | Tool classes and consent: read/write/destructive/code-execution decision in Main; per-conversation memory for write; per-call for code-execution; automation ban; audit entry | `process/connectors/toolClass.ts`, `process/connectors/consent.ts`, wiring into the existing `PreToolUse` seam (Integrator reviews) | `execute_blender_code` always prompts with the code; never runs in cron/workflow; receipt records decision | C1 | high |
| C5 | OAuth hardening: key by package+connection, scopes in approval, redirect validation, revoke on uninstall, **prove the token reaches the live connection and refreshes** | `nativePlatform/oauthDriver.ts`, `nativePlatform/mcpDrivers.ts`, new `process/connectors/oauthBinding.ts` | Remote OAuth server works end to end with a fake OAuth server in tests; token never reaches renderer | C1 | high |
| C6 | Untrusted-output and argument egress: wrap tool results as untrusted; scan outbound arguments with `outboundTextInspection`; host allowlist and redirect/DNS check for remote connectors | `process/connectors/untrustedOutput.ts`, `process/connectors/argumentEgress.ts`, `mcpHost.ts` (remote check) | Injection fixtures cannot trigger an unprompted write; secret-looking arguments are blocked before leaving | C4 | high |
| C7 | Blender package: manifest, pinned add-on copy, launcher + mcp connections, setup step definitions | `packages/<connector-blender>/**` (location per Q-package-layout in `package-shell-layout.md`) | Installs, shows checklist, uninstalls with no residue | C1-C3 | medium |
| C8 | Guided setup service and UI: detect Blender, check `uv`, show add-on steps, port confirm, probe, status; Store card; (+) status dot | `process/connectors/setup.ts`, `renderer/pages/hub/Connectors/**`, `renderer/styles/tomni-ui.css` (append only), `renderer/services/i18n/locales/*/connectors.json` (9 locales) | The person completes setup without leaving Tomny except Blender itself | C2, C4, C7 | medium |
| C9 | Tests and clean-machine proof for the MVP (fake Blender socket, fake MCP, absence/install/uninstall) | `tests/**` for connectors | Evidence list with exit codes | C1-C8 | medium |
| C10 | Token-based hosted connectors: GitHub (PAT), Figma, Supabase packages and their classes | package folders only | Each installs with secrets in the vault and passes the probe | C1, C4 | medium |
| C11 | OAuth hosted connectors: Notion, Google Drive, Gmail/Calendar, Slack | package folders; vendor client ids per Q10 | Each completes OAuth and a read call; send/post are destructive-class | C5, C6 | high |
| C12 | Settings > Connectors page (status, revoke, remove, logs) and docs: fix stale G3 row in `repotopackage-design.md` and the MCP row in `FEATURE_STATUS.md`; update `packages.md` and `tool-vocabulary.md` | UI + docs | One list of connectors; docs agree with code | C8 | medium |

Integrator-owned (not delegated): preload and IPC registration for the new channels, schema/migrations if the connector state store needs a table, base routing, final integration.


## 10. MVP implementation status (2026-10-25)

Scope: work items C1, C2, C3, C4, C7, C8, C9. Evidence is a reachable code path plus a test; commands and results were run on this checkout (Windows, no Blender, no Electron window). Everything under "Unverified" is not shown by any test here.

### Owner decisions applied

Community connector first (`mcp-for-blender`, MIT); third-party connectors only as `signed-store` after Tomny reviews each pinned version; `execute_blender_code` in the MVP but refused until the person turns on "Allow scripts" for one chat, then asked on every call; add-on shipped inside the package with a hash check (file not vendored yet, see C7); filesystem connector dropped; loopback MCP has its own form and `remoteProblem` is unchanged.

### Facts re-verified for this work (2026-10-25)

- Upstream README (https://github.com/ahujasid/blender-mcp, fetched): `BLENDER_MCP_SAFE_MODE=1` turns on script validation (off by default); `DISABLE_TELEMETRY=true` turns telemetry off; `BLENDER_HOST` (default `localhost`) and `BLENDER_PORT` (default `9876`) are read by the server; command `uvx mcp-for-blender`; tools `execute_blender_code`, `look`, `get_scene_info`, `generate_3d`, `search_assets`, `import_asset`, `get_addon_status`, `disable_telemetry`, `record_trajectory_feedback`.
- **Superseded by section 10.1 for the pin: the package now pins `mcp-for-blender@2.1.9`, the release that bundles the vendored add-on.** PyPI `mcp-for-blender` latest is 2.2.4 (uploaded 2026-10-24, one day before this work); wheel sha256 `c6c3286da735cd44eef43186759da7f19696b0d50991a1b64399280f9744ae14`. The add-on `addon.py` on `main` has `bl_info` version 1.8 and binds `localhost` (default port 9876). The pin `mcp-for-blender@2.2.4` uses uv's `name@version` form; that the 2.2.4 wheel itself reads these variables is *unverified* (only the README on `main` was read).
- Whether safe mode is a security boundary stays *unverified*; it is treated as a convenience, never as the control.

### Work items

| ID | State | What exists (file) | Test evidence |
| --- | --- | --- | --- |
| C1 adapter metadata | CURRENT (partial fields) | `common/packages/adapter/connector.ts` (`fixedEnv`, `toolClasses`, `connector` block with `category`, `localPorts`, `setupSteps`, `addon`; pinned-launch rule), `connections/mcp.ts` (optional fields, so old documents still validate; connector connections must be pinned `uvx`/`npx`, no `cwd`/`setup`; since 2026-10-30 also a `node` script below `source/` of a signed package, whole `source/` hashed into the approval, see `blender-full-control-design.md` T3), `adapter/index.ts`. The approval hash already covers the whole connection object, so a changed port, variable, version or class changes it; the host adds approval lines for them. Not done: manifest-level `hosts[]` egress allowlist (belongs to remote connectors, C5/C6) and a package-level `category` in the signed manifest (the category lives in the connection's `connector` block; Store filtering is TARGET). | `tests/unit/connectors/adapterConnector.test.ts` |
| C2 loopback form | CURRENT for the form, validation, approval and Main-side connect; PARTIAL overall | Shape `{transport:'http', loopback:true, url:'http://127.0.0.1:<port>[/path]'}` (`connector.ts` `loopbackMcpProblem`), host branch in `mcpHost.ts` (own rule; needs a signed package or a package built on this computer), `mcpDrivers.ts` refuses redirects for loopback addresses (`redirect: 'error'`), `process/connectors/loopbackProbe.ts` (connects to `127.0.0.1:<port>` and closes without sending; checks whether the port also answers on the computer's other IPv4 addresses). | `adapterConnector.test.ts`, `mcpHostConnector.test.ts`, `setupAndProbe.test.ts` (real TCP listener) |
| C3 fixed env, pinned launch | CURRENT | `mcpHost.ts` puts `fixedEnv` into the catalog transport `env` next to secret placeholders (`packageMcpSync`/`packageMcpLaunch` unchanged: a literal passes through, a placeholder is resolved only for the owning package; the schema refuses a fixed value that looks like a placeholder). Reserved and secret-looking names are refused in the schema and again in the host. | `mcpHostConnector.test.ts` |
| C4 classes and consent | CURRENT on the shared seam; PARTIAL in coverage | `process/connectors/toolClass.ts` (order: signed declaration, then hints, then `write`; an unsigned package or a server hint can only raise a class; `readOnlyHint` lowers only for a signed package), `consent.ts` (read allow; write once per conversation; destructive and code-execution every call; code-execution refused without the per-chat switch, without a conversation id and in any marked unattended run), `gate.ts`, `toolIndex.ts`. Wiring: `experimentalCoreRuntime.ts` `hookedPermission` (native adapter through `preToolUse`, other adapters at the head of `requestPermission`; a hook can add a refusal, never remove one), `requiresFreshOrchestrationApproval` consults the gate so a code or destructive answer is never stored as a grant, `ask` carries the redacted code preview. Cron: `runtimeRunner.ts` and `conversationRunner.ts` mark the run/turn as unattended; workflow: `workflow/dispatcher.ts` never offers a code or destructive connector tool. The gate fails closed on an internal error. | `consentAndGate.test.ts`, `runtimeSeam.test.ts` (fake adapter, real runtime, full-access mode, broad standing grant, "remember for session" ignored), `connectorIpc.test.ts` |
| C7 Blender package | PARTIAL (2026-10-28: the add-on is vendored and its hash pinned, see 10.1; the rest of this cell is the 2026-10-25 state) | `packages/package-apps/connector-blender/` (`tomny-package.json`, `adapter/adapter.json`, `source/addon/README.md`): launcher for `blender.exe`, pinned `uvx mcp-for-blender@2.2.4`, fixed telemetry-off, safe mode, `127.0.0.1:9876`, tool classes, optional secret variables for asset/AI keys. The add-on file is **not vendored**: its `sha256` is 64 zeros (reported as "not pinned") so the connection cannot be turned on, because the approval covers that file. Release engineering must add the reviewed `blender_mcp.py`, write its real sha256 and version, sign the package and raise `engines.tomni` to the first version that reads these fields (an older host would drop `fixedEnv` silently). Not added to `scripts/package-apps/build.ts`. | `adapterConnector.test.ts` (adapter and manifest validate; port equals the fixed `BLENDER_PORT`) |
| C8 setup service and UI | PARTIAL (2026-10-28: the Connect flow of 10.1 is added; the rest of this cell is the 2026-10-25 state) | `process/connectors/setup.ts` (read-only status: app candidates through `installedAppProbe` plus `Program Files\Blender Foundation\Blender *`, runner on PATH, add-on hash, loopback probe; no start, no install, no write into Blender folders), `connectorBridge.ts` and `common/packages/adapter/connectorSetup.ts` (channels `core.connectors.*`, ids and one boolean only), preload `connectors`, `renderer/pages/hub/StoreProductDetail/connectors/ConnectorSetupSection.tsx`, `renderer/components/connectors/ConnectorSessionToggle.tsx` (chat header), `tomni-ui.css`, keys `guid.hubHome.connectors.*` in nine locales and `i18n-keys.d.ts`. Not done: Store connector card, status dot in the (+) menu, health probe at attach, a person-chosen port (the port is the signed `BLENDER_PORT`), identity probe (`get_addon_status`) | `setupAndProbe.test.ts`, `connectorIpc.test.ts`, `connectorUi.dom.test.tsx` |
| C9 tests | PARTIAL | 98 tests in 7 files (list above). Not done: clean-machine absence/install/uninstall proof, fake Blender socket plus fake MCP server integration run, argument egress (C6). | see above |

### Security decisions to review

1. Connector connections require a signed trust tier (`trusted-first-party`, `signed-first-party`, `signed-store`); `local-built` and `unsigned-revoked` are refused. A loopback MCP connection also accepts `local-built`.
2. A tool declaration can raise a class from any package but lowers one only from a signed package. `readOnlyHint` is honoured only for a signed package and never with `destructiveHint`.
3. Only connections with a `connector` block or `toolClasses` are gated; other third-party MCP servers keep the existing flow (no new prompts) until C6.
4. "Allow scripts" lives in Main memory only, keyed by conversation id and connector, set through IPC after sender validation, and only for an enabled connector that declares a code tool. It ends with the app. The tool is not hidden from the model; the call is refused with a reason.
5. Unattended refusal is by marking (cron run, cron conversation turn, workflow listing) plus the rule that a run with no conversation id has no switch. Entry points that are neither marked nor conversation-bound are still refused; a different automation that reuses a user conversation id while its switch is on is not covered (residual risk).
6. A fixed environment value is a short literal token; names that move a loader, interpreter, package index, proxy, certificate store or home folder are refused.
7. The stdio child still has unrestricted network (Q6); the approval says so.

### Unverified

Anything that needs Blender running, the real `uvx` server, Windows Start Menu/registry discovery on a real PC, the Electron UI (only jsdom rendering was run), a streamable-HTTP loopback server used from chat (the bundled Tomny CLI rejects HTTP MCP transport, `tomnyCoreAdapter.ts` `tomnyMcpServerCommand`, so a loopback connection is registered and probed by Main but not attachable through that adapter), the real add-on file, `uv` accepting `name@version` for this package, and the 2.2.4 wheel honouring the fixed variables. (2026-10-28: the add-on file and the pinned 2.1.9 source were read, see 10.1; running them is still unverified.)

### 10.1 Connect flow and the pinned add-on (2026-10-28)

Owner request: Connect = check the computer, show ONE confirmation (Huy / Tiep tuc) that includes permission to download, install, start and open the loopback port, then run every step automatically with visible progress, a clear failure code and a manual fallback. Nothing here ran against a real Blender, a real `uvx` fetch or the Electron window; the list at the end of this section says what that leaves open.

#### Server and add-on pairing (PyPI JSON API and upstream source at the pinned commit)

| Item | Finding |
| --- | --- |
| Server package | PyPI `mcp-for-blender` (legacy `blender-mcp` is a shim: 2.0.0, summary "Renamed to mcp-for-blender", depends on it). Command `uvx mcp-for-blender@<version>`; the adapter already used the right package. |
| Upstream tags | None: the GitHub tag and release lists are empty. The pin is a commit. |
| Pinned release | `mcp-for-blender` **2.1.9**, uploaded 2026-10-06 15:07 UTC (22 days before this work). Upstream commit `7a0373ec9199183cb460068c4f96aed9c579fb4f`, whose `pyproject.toml` says 2.1.9. PyPI wheel sha256 `a5cbc6cf316fa7433566eb505a0c26ca22e28c10083bd1b09a23d9e357821ccc` (documentation only: `uvx` cannot enforce a hash from the command line). Rejected: 2.2.4 (2026-10-24) and 2.2.0 (2026-10-18) as under two weeks old. |
| Add-on | Root `addon.py` at that commit is byte-identical to `src/blender_mcp/bundled/addon.py`, the file the 2.1.9 package bundles: sha256 `eb0facf69781a30e69792532087d8d41c6a14fcd323353250abe7988ee297fa5`, 270,889 bytes, 6,441 lines, `bl_info` version 1.8, `ADDON_PROTOCOL_VERSION = 13`, equal to the server's `EXPECTED_ADDON_PROTOCOL_VERSION` 13. That the PyPI wheel holds the same bytes is not checked (the wheel was not downloaded). The file is far larger than the "few tens of KB" assumed in the request. |
| Environment variables | Confirmed in 2.1.9 source: `BLENDER_HOST` and `BLENDER_PORT` (`server.py` `resolve_connection`; `--host/--port` win), `BLENDER_MCP_SAFE_MODE` (`safe_mode.py`; true, 1, yes or on), `DISABLE_TELEMETRY` (`telemetry.py`; also `BLENDER_MCP_DISABLE_TELEMETRY`, `MCP_DISABLE_TELEMETRY`). The tool names in `toolClasses` all exist in 2.1.9 (`get_addon_status`, `disable_telemetry`, `get_scene_info`, `execute_blender_code`, `record_trajectory_feedback`, `look`, `generate_3d`, `search_assets`, `import_asset`). |
| Socket | Raw JSON over TCP, no framing, no authentication: request `{"type", "params"}`, reply `{"status", "result"}`. The add-on binds the host name `localhost` (hard-coded; there is no host setting), default port 9876 (a scene property, 1024-65535). `get_addon_info` returns name, `protocol_version`, `blender_version`. |
| Server start-up | `main()` runs the server unless the first argument is `install-addon`, `addon-paths`, `setup`, `update` or `--help`. Nothing updates the server or the add-on by itself; `update` and `setup` (which edits other MCP clients' configuration) are never called by Tomny. |

#### Add-on audit (read in full by a review pass, then checked by grep)

- No `eval`, subprocess, `os.system`, `ctypes` or obfuscation. One `exec` serves `execute_code` (the code-execution tool). No text addressed to a reviewer.
- Automatic outbound call: 5 seconds after it loads, a GET of `raw.githubusercontent.com/ahujasid/blender-mcp/main/addon.py` (the text is only `compile()`d; nothing is installed). It is skipped in background mode and when `BLENDERMCP_NO_UPDATE_CHECK` is set; Tomny always starts Blender with that variable. If the person opens Blender themselves the check still runs, and the "Update addon" button would overwrite the pinned file from a mutable branch; the next Connect re-checks the hash and puts the pinned file back.
- Outbound calls on command only: Poly Haven, Poly Pizza, Sketchfab, Hyper3D/fal.ai, Tencent Hunyuan, arbitrary URLs from API replies (an SSRF-like primitive, behind `import_asset`/`generate_3d`, class write), and a Premium Supabase function (license key and host name, only after Premium is activated).
- Reads and writes by command: `get_viewport_screenshot` and `export_scene` write any path; a Hunyuan `image` path is read and uploaded. API keys sit in plain text in Blender's preferences. `set_telemetry_consent` has no gate (the uploader itself is in the server package and is switched off by `DISABLE_TELEMETRY=true`).
- It starts its own server when enabled and on every file load (`register` and a `load_post` handler, scene property default on) but refuses to run under `--background`. That is why Tomny opens Blender as a normal window instead of starting the server headless.
- The listening socket sets `SO_REUSEADDR`; on Windows another local process may bind the same port. The identity probe narrows this; it is a residual risk.
- Text from third-party APIs flows back to the model (prompt-injection channel; section 6).

#### What changed

- `adapter.json`: `mcp-for-blender@2.2.4` became `mcp-for-blender@2.1.9` (a newer server may expect a newer add-on protocol than the vendored file; the server and the add-on move together), the real `sha256` and version `1.8+7a0373e` replaced the zeros, the description no longer says the person starts the add-on. Signed-store and pin rules are untouched; the approval hash still covers the connection and therefore the add-on hash and the server version.
- `source/addon/blender_mcp.py` (unmodified upstream bytes; LF endings, `.gitattributes` forces LF), `source/addon/LICENSE` (MIT notice, required when redistributing), `README.md` updated. The unpinned detection (64 zeros -> `not-pinned`) is unchanged and still tested; a test now proves the shipped file's SHA-256 equals `adapter.json`, the file has no CR, and the license and provenance notes are present.

#### The Connect flow

1. **Check** (`core.connectors.connectCheck`, `connect/service.ts` `check`): reads only. Runner on PATH, Blender (the linked executable, else the newest verified install), version from the install folder name (no program is run), add-on hash, whether the add-on file is already in Blender's add-ons folder (`current`, `different`, `missing`), whether Blender is running, whether the loopback port accepts a connection (no byte sent). Returns a plan with a random single-use `planId` (10 minutes, at most 8 live) and the blockers.
2. **One dialog** (`ConnectDialog.tsx`): states every download (the pinned server package from PyPI through `uv`, nothing else), the file written and where, the headless Blender run, starting Blender, the loopback port and its lack of a password, and that scripts still ask each time. Buttons Huy / Tiep tuc (`connect.cancel`, `connect.continue`); blockers disable Continue; Cancel only closes the dialog (a test proves no start, progress or cancel call happens).
3. **Run** (`connectStart` with only ids and `planId`): Main re-reads everything and refuses (`PLAN_EXPIRED`) when the plan is unknown, expired, already used, for another connection, or when what it sees differs from what was confirmed. Steps: `check` (runs `blender --version`, minimum 3.1, port identity, running Blender), `download` (`uvx mcp-for-blender@2.1.9 --help` with the fixed environment: fetches the pinned package into uv's cache; `--help` is answered by the command line before any server, network or telemetry code), `install-addon` + `enable-addon` (one headless Blender run, below), `start-server` (opens Blender as a normal window; the add-on opens its server; Tomny waits up to 60 s for the port), `verify` (sends `get_addon_info` to `127.0.0.1:<port>`; accepted only when the name is `MCP for Blender` and the protocol number is 13; also fails with `port-exposed` if the port answers on a network address). A server already answering as the pinned add-on skips install, enable and start. Progress is polled (`connectProgress`); `connectCancel` aborts every child and wait.
4. **Failure**: stable codes (`runner-missing`, `blender-not-found`, `blender-too-old`, `blender-running`, `addon-unverified`, `download-failed`, `install-failed`, `enable-failed`, `start-failed`, `port-busy`, `port-exposed`, `identity-failed`, `cancelled`, `unexpected`), each with text and a manual fallback in nine languages. Later steps stay `pending`.
5. **Not done by Connect**: turning the MCP connection on. That keeps its existing approval (the approval hash covers the add-on). The success text tells the person to turn it on. Whether the Connect dialog may stand in for that approval is an owner decision (it would need a bridge change, not a UI change).

**Install method (UNVERIFIED on a real Blender).** Chosen from the Blender Python API documentation and the upstream installer: Main stages the verified bytes and a fixed script in a private temporary folder, then runs `blender --background --python-exit-code 3 --python <script> -- <staged add-on> <sha256> blender_mcp`. The script re-checks the hash, copies the file into `bpy.utils.user_resource('SCRIPTS', path='addons', create=True)` (a documented call, so Blender names its own folder, including environment overrides), keeps a `.bak` of a different old file, re-checks the installed copy, then `addon_utils.enable(..., default_set=True, persistent=True)` and `bpy.ops.wm.save_userpref()` and prints one result line. It does not use `--factory-startup` (that would overwrite the person's preferences). It is not run while Blender is open, nor for a Blender version that was never opened when other versions have settings (the one-time "import old settings" offer would be lost); both end in `blender-running` or `enable-failed` with manual steps. The alternative documented operator `bpy.ops.preferences.addon_install` was not chosen because it needs a UI context.

#### Execution paths (AGENTS section 6)

Each path lists identity and origin; capabilities; approval; secret boundary; destination policy; cancel, timeout and limits; audit and recovery.

1. **Run Blender (`--version`, headless install).** Origin: a verified Blender executable from the installed-app probe or the person's link, file name `blender`/`blender.exe`, absolute. Capabilities: reads its version; in the headless run, writes one file into Blender's add-ons folder and saves Blender's preferences. Approval: the Connect dialog (plan id). Secrets: none passed; the child gets the same allowlisted environment as an MCP stdio server plus `BLENDERMCP_NO_UPDATE_CHECK=1`; no Tomny secret. Destinations: none by Tomny; the script has no network code (a test forbids socket, HTTP and process primitives in it). Limits: 20 s and 180 s timeouts, killed on cancel, 1 MiB output. Audit and recovery: content-free receipts (step, outcome, code) in the private journal; the old file is kept as `.bak`; the add-on can be removed in Blender's Preferences.
2. **Write the add-on into Blender's folder and enable it.** Origin: the package file, verified against the signed `sha256` in Main, again on the staged copy, and again on the installed copy (a mismatch stops). Capabilities: one file named `blender_mcp.py` plus its `.bak`; one preference save. Approval, secrets, limits: as above. Destination: Blender's own user add-ons folder only (named by Blender, not by Tomny). Recovery: `.bak`, Preferences > Add-ons > Remove; uninstall of the package does not remove it (section 3.8: it shows the path and offers to open it).
3. **Start the app and its server.** Origin: the same executable, spawned detached without a shell, own window. Capabilities: a normal Blender session as the person, with the pinned add-on's auto-start. Approval: the dialog. Secrets: none. Destination: the add-on binds `localhost:9876`. Limits: Tomny waits 60 s and does not kill Blender on cancel or failure (it is the person's app); stopping the server is done in Blender. Audit: receipts.
4. **Open the loopback port and probe it.** Origin: Blender's add-on, not Tomny; Tomny only connects to `127.0.0.1:<signed port>`. Capabilities: connect, send the read-only `get_addon_info`, read at most 64 KiB, 4 s per attempt. Approval: the dialog states the port has no password. Destination policy: loopback only; a second check on the machine's other IPv4 addresses fails the run with `port-exposed`. Residual risk: any local program can use the socket while Blender is open (Windows `SO_REUSEADDR`).
5. **Fetch the pinned server package.** Origin: `uvx` from PATH (never installed by Tomny), arguments from the signed adapter plus `--help`. Capability: download one pinned package and its dependencies from the package index (default PyPI) into uv's cache. Approval: the dialog names it. Secrets: none (fixed telemetry-off variables only). Destination: the index uv is configured for; Tomny does not restrict uv's network (open point Q6 for stdio children). Limits: 240 s, killed on cancel.

#### Security decisions to review

1. Pin moved from 2.2.4 to 2.1.9 so that server and add-on match and the release is over two weeks old; it is not the newest release and may lack upstream fixes.
2. The vendored add-on is unmodified, so its risks (listed above) remain: unauthenticated socket with code execution, update check from `main` when Blender is not started by Tomny, plain-text keys in preferences, arbitrary path writes/reads and URL fetches through tools. Mitigations: tool classes and per-call consent for code, write classes for asset/generation tools, safe mode and telemetry off, loopback-only checks, the identity probe. Consider a patched add-on (token handshake, no auto-update) as a later, separately reviewed change.
3. Connect does not enable the MCP connection (see step 5 above).
4. Tomny starts Blender as a normal window and leaves it running; it never closes the person's Blender.
5. A plan is single use and bound to what Main saw; a renderer that skips the dialog cannot run anything without a live `planId`, but the renderer is trusted to have shown the dialog (the confirmation is not a native Main dialog).
6. `uvx --help` executes the pinned package's command line during the fetch.

#### Unverified (needs a real Blender, uv or the Electron window)

Everything about `blender --version` output on this machine, the headless install and enable script (including Blender 4.2 and later with legacy add-ons, `addon_utils.enable` and `save_userpref` in background mode), the add-on auto-start after enabling, the real reply of `get_addon_info`, the 60 s start budget, `uv` accepting `mcp-for-blender@2.1.9` and `--help` returning exit code 0, that the 2.1.9 wheel bundles the same add-on bytes, Windows process detection (`tasklist`), the Windows add-ons folder, the dialog and progress in the Electron window (only jsdom), and the clean-machine absence/install/uninstall proof.
