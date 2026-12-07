# Agent Connect — product and Hub Cloud boundary

Status: desktop Quick/Custom Domain implementation in progress; managed Hub Cloud is a TARGET, not a deployed service. No domain purchase, subscription, or cloud provisioning is enabled by this document.

## Product modes
- Quick Connect (free): temporary URL, explicit start/stop/regenerate. Same-port local configuration changes must preserve a live Quick Tunnel. Gateway sessions may need to bootstrap again after a workspace, TTL or credential change. Port changes may require a new tunnel.
- Custom Domain (self-managed): saved MCP and optional WebUI base origins; current release supports manual setup. A future guided adapter can create named tunnels, ingress and DNS using user-authorized Cloudflare credentials. Domain purchase requires a separately accepted quote, never implicit in setup. Existing external DNS ownership must be verified.
- Tomny Cloud (managed recurring service): one stable device hostname assigned by the Hub Cloud backend; no user-owned domain or provider account required. Desktop is a device connector, not the domain registrar, billing authority or administrator of the provider account.

## Ownership
Hub Cloud (separate web/backend service) owns authenticated accounts, devices, entitlements, billing, reserved names, tenant/device isolation, provider operations, reconciliation and audit. It stores provider credentials server-side only and issues device-scoped connector credentials. It is not the workspace sync cloud-relay, Store API, or cloud compute provisioner.
Desktop owns local Gateway, device enrollment, user consent, local execution, MCP authentication, permissions, encrypted device credential storage and connector process supervision.
Provider: initial adapter may use Cloudflare remotely managed named tunnels, with a replaceable provider abstraction. Keep existing Quick/local/manual operation independent of Hub Cloud availability.

## Proposed versioned API contract (not deployed)
All routes below require verified account/device authorization unless explicitly public. No client-supplied user ID is authoritative.
- GET /v1/agent-connect/entitlements — enabled plans, device allowance, current usage, availability.
- POST /v1/agent-connect/devices — enroll an authenticated device using a device public key, idempotency key.
- POST /v1/agent-connect/devices/{id}/endpoint — reserve a stable hostname and provision its named tunnel; idempotent, quota checked atomically, fail closed if billing or provider is uncertain.
- GET /v1/agent-connect/devices/{id}/endpoint — stable origin, provisioning and online status, safe error; never provider account secrets.
- POST /v1/agent-connect/devices/{id}/connector-lease — device-bound authorization to run only its tunnel, short-lived exchange or provider-supported revocable credential, delivered over authenticated TLS and stored in OS vault.
- POST /v1/agent-connect/devices/{id}/heartbeat — last connected state, gateway compatibility; never transmit workspace contents or tokens.
- DELETE /v1/agent-connect/devices/{id}/endpoint — revoke connector and DNS route; reconcile partial provider failures.

State: unavailable / provisioning / offline / online / failed / revoked. Saved origin and verified reachability are distinct. Stable URL survives device offline periods; service is reachable only while the connector and gateway run.
No Auth must not be admitted for managed public endpoints; enforce at backend and desktop, not merely in the UI. Use authenticated MCP, tenant-specific routing and narrowly scoped tool permissions. Device A cannot retrieve or mutate device B's endpoint or credentials. Do not distribute provider account API keys to Desktop. Limit exposed paths to the intended service; never publish arbitrary local ports.

## Custom Domain automation gate
First release: manual URL input and clear DNS/reverse proxy guidance. Next release: provider adapter, account authorization, verified zone, quote and explicit purchase approval if needed, named tunnel and DNS provisioning, encrypted connector credential, HTTPS/MCP probe, rollback and retry. Do not present a stored domain as connected until the probe passes. No charges or real DNS modifications without authorization.

## External capability gateway
Authenticated MCP clients can bootstrap a workspace session, then call `omni_capability_groups`, `omni_capability_tools` (group, sessionId) and `omni_capability_call` (group, tool, input, sessionId). The tool schema is obtained from the live Main-owned service, not duplicated in the gateway. Existing IDE, Workflow, Blender and dedicated storage tools are unchanged.

The Electron adapter offers desktop/system, browser, office, agents, automation, music, knowledge, notifications, public search, workspace, package CLI, selector and secret-context groups. Package-dependent services must already be installed and active. The rescue sidecar does not expose the new Main-only capability tools. No Auth external connections cannot use them. Execution requires local confirmation for each action (except stopping an existing desktop session); original native consent, scope, and package governance remain in force. The selector exposes discovery only, and desktop storage cleanup continues through its dedicated external tool. Child-agent scope is workspace-write, not unrestricted access. Connections are cleaned up on idle, gateway stop and reconfiguration. Refresh the external client's tool list after restarting an updated desktop build.

## Commercial guardrails
Free Quick and self-managed Custom Domain remain independent of managed billing. Managed Cloud requires validated entitlement; plans/prices are configuration owned by Hub Cloud, not hard-coded into desktop. Cap active devices and provider resource allocation, compute unit economics before setting prices, reconcile failed creates/deletes, and enforce spend limits. Avoid allocating paid resources before accepted terms and entitlement. Initial rollout is gated until authenticated end-to-end tenant isolation, revocation, offline/reconnect, quota, provisioning and billing tests pass.
