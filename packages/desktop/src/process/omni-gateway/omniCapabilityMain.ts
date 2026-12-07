/** Electron-only adapter. Reuses the live capability hosts; no new desktop/browser engines. */
import { requestInAppPermission } from '../system/desktopAgent/appPermissionPrompt';
import { liveExternalPackageEntries, projectExternalPackageCatalog } from './omniPackageCatalog';
import { createMainPackageToolExecutor } from './omniPackageExecution';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolResultSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { createElectronSurfaceCapabilityHosts } from '../experimentalCore/electronSurfaceCapabilityHosts';
import type { OmniSession } from './omniGatewayState';
import type { OmniCapabilityBridge, OmniCapabilityGroup, DesktopGroupAccess, FullDesktopDecision } from './omniCapabilityTools';
import { getCapabilityConsentStore } from './auth/omniGatewaySecurityStore';
import { usesCapabilityGroupConsent } from './omniCapabilityConsentPolicy';
import { SHARED_CAPABILITY_GROUPS, requiresDedicatedCleanup, projectCapabilityToolSchema, capabilityToolBelongsToGroup } from '@/common/types/platform/sharedCapabilityGroups';

import { capabilityAvailability, packageCapabilityReady, packageCapabilityError, type ReadPackageStatus } from './packageCapabilityAvailability';

type Host = { url: string; headers?: Array<{ name: string; value: string }>; close?: () => Promise<void> };
type Connection = { client: Client; close: () => Promise<void>; lastUsed: number };

const error = (code: string): CallToolResult => ({ content: [{ type: 'text', text: code }], isError: true });
const scopedGroup = (group: OmniCapabilityGroup) => SHARED_CAPABILITY_GROUPS[group].scoped;
const IDLE_MS = 5 * 60_000;
const MAX_CONNECTIONS = 48;
// These exact operations are authorized by the desktop host itself. The native
// window lease is checked for every input/capture, and start/launch have their
// own local consent dialogs. Do not duplicate those prompts at the gateway.
// Group consent is reusable only for explicitly reviewed operations.
const DESKTOP_PERMISSION_TOOL = 'desktop_request_permission';
const DESKTOP_PERMISSION_SCHEMA: Tool = {
  name: DESKTOP_PERMISSION_TOOL,
  description: 'Check Desktop permission from Tomny Settings. Returns success or denied without opening a Gateway permission dialog. Do not retry if denied.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};
type TransportTrust = Pick<import('../foundation/runKernel').FoundationTrustRuntime, 'actorId' | 'isActorActive' | 'allowsToolTransport'>;
const resolveTrust = async (): Promise<TransportTrust | undefined> =>
  (await import('../bridge/foundationBridge')).getConfiguredFoundationTrustRuntime();

export const createOmniCapabilityMainBridge = (getTrust: () => Promise<TransportTrust | undefined> = resolveTrust, readPackage?: ReadPackageStatus): OmniCapabilityBridge => {
  const availability = (group: OmniCapabilityGroup) => capabilityAvailability(group, readPackage);
  const assertAvailable = async (group: OmniCapabilityGroup) => {
    const status = await availability(group);
    if (!packageCapabilityReady(status)) throw new Error(packageCapabilityError(status).error);
  };
    const registry = createElectronSurfaceCapabilityHosts();
  const executePackageTool = createMainPackageToolExecutor();
  const connections = new Map<string, Promise<Connection>>();
  const busy = new Set<string>();
  let closed = false;
    let approvalPending = false;
  // Never share remembered grants across external sessions (including no-auth clients).
  const sessionGroupGrants = new WeakMap<OmniSession, Map<OmniCapabilityGroup, number>>();
  // Only live, group-authorized launch calls may skip the duplicate native prompt.
  const desktopLaunchGrants = new WeakMap<OmniSession, () => boolean>();
  const desktopReadGrants = new WeakMap<OmniSession, () => boolean>();
  const desktopControlGrants = new WeakMap<OmniSession, { clientId?: string; active: () => boolean; appAllowed: () => boolean; requestFullDesktopConsent?: () => Promise<FullDesktopDecision> }>();


  const approve = async (session: OmniSession, tool: string, detail: string, active: () => boolean, desktopAccess?: DesktopGroupAccess, consentGroup?: OmniCapabilityGroup): Promise<boolean> => {
        if (!active() || closed) return false;
    const group = consentGroup ?? (tool === 'capability:desktop' ? 'desktop' : undefined);
    const configured = desktopAccess?.configured();
    if (group && configured === false) return false;
    if (group && configured === true) return true;
    const clientId = group ? desktopAccess?.oauthClientId : undefined;
    const store = group ? getCapabilityConsentStore(group) : undefined;
    const revision = store?.revision();
    if (group && (sessionGroupGrants.get(session)?.get(group) === revision || (clientId && store?.has(clientId)))) return true;
    const generation = clientId ? store?.generation(clientId) : undefined;
    if (approvalPending) return false;
    approvalPending = true;
        try {
      const options = {
        type: 'warning' as const, title: 'Tomny — External MCP permission',
        message: group ? 'Allow this external agent to use ' + group + ' tools?' : 'Allow this external agent action?',
        detail: 'Client: ' + (session.clientName ?? 'Unknown') + '\nChat: ' + (session.chatName ?? '') +
          '\nWorkspace: ' + session.rootPath + '\nTool: ' + tool + '\n\n' + detail,
                buttons: group && clientId ? ['Allow this session', 'Always allow this client', 'Deny'] : group ? ['Allow this session', 'Deny'] : ['Allow once', 'Deny'],
        defaultId: group && clientId ? 2 : 1, cancelId: group && clientId ? 2 : 1, noLink: true,
            };
            let response: {response:number};
      try {
        if (!active() || closed) return false;
        response = await requestInAppPermission(options);
      } catch {
        // Fail closed; never retry an uncertain approval or silently grant access.
        throw new Error('CAPABILITY_APPROVAL_UNAVAILABLE');
            }
      if (!active() || closed) return false;
      if (group && store) {
        if (desktopAccess?.configured() === false || store.revision() !== revision || (clientId && store.generation(clientId) !== generation)) return false;
        if (clientId && response.response === 1) { store.grant(clientId); return true; }
        if (response.response === 0) {
          let grants = sessionGroupGrants.get(session);
          if (!grants) { grants = new Map(); sessionGroupGrants.set(session, grants); }
          grants.set(group, store.revision());
          return true;
        }
        return false;
      }
      return response.response === 0;
    } finally { approvalPending = false; }
  };
  const connectHost = async (host: Host, ownHost: boolean): Promise<Connection> => {
    const client = new Client({ name: 'tomny-external-capability', version: '1.0.0' });
    const url = new URL(host.url);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
      if (ownHost) await host.close?.();
      throw new Error('CAPABILITY_HOST_NOT_LOOPBACK');
    }
    const headers = Object.fromEntries((host.headers ?? []).map(({ name, value }) => [name, value]));
    const close = async () => {
      await client.close().catch((): undefined => undefined);
      if (ownHost) await host.close?.().catch((): undefined => undefined);
    };
    try {
      await client.connect(new SSEClientTransport(url, {
        requestInit: { headers },
        eventSourceInit: { fetch: (input, init) => {
          const merged = new Headers(init?.headers);
          for (const [name, value] of Object.entries(headers)) merged.set(name, value);
          return fetch(input, { ...init, headers: merged });
        } },
      }), { timeout: 15000 });
      return { client, close, lastUsed: Date.now() };
    } catch (cause) { await close(); throw cause; }
  };
  const open = async (session: OmniSession, group: OmniCapabilityGroup, active: () => boolean): Promise<Connection> => {
    if (!active() || closed) throw new Error('CAPABILITY_ACCESS_DENIED');
    if (group === 'desktop') {
      const { startDesktopControlMcpHost } = await import('../system/desktopAgent/desktopMcpHost');
      return connectHost(await startDesktopControlMcpHost('external:' + session.sessionId, session.rootPath, {
        agentName: session.clientName ?? 'External Agent', purpose: session.chatName ?? 'Desktop control',
      }, undefined, () => !closed && (desktopLaunchGrants.get(session)?.() ?? false),
      () => closed ? false : desktopReadGrants.get(session)?.(),
      () => closed ? undefined : desktopControlGrants.get(session)), true);
    }
    if (group === 'agents') {
      const { startAgentOrchestratorMcpHost } = await import('../agentRuntime/agentMesh/mcp/host');
      return connectHost(await startAgentOrchestratorMcpHost({ scope: {
        id: 'external:' + session.sessionId,
        executionClaims: { workspace: session.rootPath, surface: 'chat', permissionMode: 'workspace-write' },
        requestPermission: request => approve(session, request.tool, request.detail ?? '', active),
      } }), true);
    }
    if (group === 'secrets') {
      const { startSecretContextMcpHost } = await import('../agentRuntime/agentMesh/mcp/secret-context/host');
      return connectHost(await startSecretContextMcpHost({ scope: {
        id: 'external:' + session.sessionId, surface: 'chat', sessionId: session.sessionId,
      } }), true);
    }
    if (group === 'automation') {
      const { getAutomationMcpHost } = await import('../automation/automationMcpHost');
      const { requireAutomationExecution } = await import('../automation/automationBridge');
      requireAutomationExecution();
      const host = getAutomationMcpHost();
      if (!host) throw new Error('AUTOMATION_PACKAGE_NOT_ACTIVE');
      return connectHost(host, false);
    }
    if (group === 'music') {
      const { getMusicMcpHost } = await import('../music/musicMcpHost');
      const host = getMusicMcpHost();
      if (!host) throw new Error('MUSIC_PACKAGE_NOT_ACTIVE');
      return connectHost(host, false);
    }
    if (group === 'knowledge') {
      const { startRealtimeKnowledge } = await import('../knowledge/realtimeKnowledgeMcpWiring');
      return connectHost(await startRealtimeKnowledge(), false);
    }
    if (group === 'packages') {
      const { createCoreWorkspaceServer } = await import('../agentRuntime/agentMesh/mcp/coreWorkspaceServer');
      const server = createCoreWorkspaceServer({ workspace: session.rootPath, conversationId: () => session.sessionId });
      const client = new Client({ name: 'tomny-external-package', version: '1.0.0' });
      const [ct, st] = InMemoryTransport.createLinkedPair();
      const close = async () => { await client.close().catch((): undefined => undefined); await server.close().catch((): undefined => undefined); };
      try {
        await Promise.all([client.connect(ct), server.connect(st)]);
        return { client, close, lastUsed: Date.now() };
      } catch (cause) { await close(); throw cause; }
    }
    const name = SHARED_CAPABILITY_GROUPS[group]?.server;
    if (!name) throw new Error('CAPABILITY_GROUP_UNKNOWN');
    const [host] = await registry.resolve([name], [], {
      sessionId: session.sessionId, workspace: session.rootPath, surface: 'chat', permissionMode: 'read-only',
      ...(group === 'selector' ? { toolPatterns: ['desktop_*', 'system_manager', 'browser_*', 'office_*', 'agent_*', 'tomny_*', 'notifications_*', 'web_search', 'image_search', 'video_search', 'article_read'] } : {}),
    });
    if (!host || !('url' in host)) throw new Error('CAPABILITY_UNAVAILABLE');
    return connectHost(host, false);
  };
    const keyFor = (session: OmniSession, group: OmniCapabilityGroup) => session.sessionId + ':' + group;
  const owners = new WeakMap<OmniSession, { runtime: TransportTrust; actorId: string }>();
  const drop = async (key: string) => {
    const conn = connections.get(key);
        connections.delete(key);
                sessionChecks.delete(key);
    if (conn) await conn.then(c => c.close()).catch((): undefined => undefined);
  };
  const sweep = async () => {
    for (const [key, pending] of connections) {
      if (busy.has(key)) continue;
      const conn = await pending.catch((): undefined => undefined);
      if (!conn || Date.now() - conn.lastUsed > IDLE_MS) await drop(key);
    }
  };
  const get = async (session: OmniSession, group: OmniCapabilityGroup, active: () => boolean) => {
    if (!active() || closed) throw new Error('CAPABILITY_ACCESS_DENIED');
    const key = keyFor(session, group);
    await sweep();
    if (!active() || closed) throw new Error('CAPABILITY_ACCESS_DENIED');
    let pending = connections.get(key);
    if (!pending) {
      if (connections.size >= MAX_CONNECTIONS) throw new Error('CAPABILITY_CONNECTION_LIMIT');
      pending = open(session, group, active);
      connections.set(key, pending);
    }
    try { const connection = await pending; connection.lastUsed = Date.now(); connection.client.onclose = () => { if (connections.get(key) === pending) { connections.delete(key); sessionChecks.delete(key); } }; return connection; }
        catch (cause) { if (connections.get(key) === pending) { connections.delete(key); sessionChecks.delete(key); } throw cause; }
  };
    const permittedTool = capabilityToolBelongsToGroup;
  const enumerate = async (connection: Connection, group: OmniCapabilityGroup): Promise<Tool[]> => {
    const tools: Tool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const response = await connection.client.listTools(cursor ? { cursor } : undefined);
      tools.push(...response.tools.filter(tool => permittedTool(group, tool.name)).map(tool => projectCapabilityToolSchema(group, tool)));
      cursor = response.nextCursor;
      if (!cursor) return group === 'desktop' ? [DESKTOP_PERMISSION_SCHEMA, ...tools] : tools;
    }
    throw new Error('CAPABILITY_CATALOG_LIMIT');
  };
  // Scoped child-agent permissions must survive the discovery request but not its abort signal.
  const sessionChecks = new Map<string, () => boolean>();
  const connectionActive = (session: OmniSession, group: OmniCapabilityGroup, active: () => boolean) => {
    const key = keyFor(session, group);
    sessionChecks.set(key, active);
    return () => !closed && sessionChecks.get(key)?.() === true;
  };
    const authorizeTransport = async (session: OmniSession, group: OmniCapabilityGroup, active: () => boolean) => {
    const key = keyFor(session, group);
      if (!active() || closed) throw new Error('CAPABILITY_ACCESS_DENIED');
      const runtime = await getTrust();
      const actorId = runtime?.actorId;
      if (!runtime || !actorId) throw new Error('CAPABILITY_TRUST_UNAVAILABLE');
      const owner = owners.get(session);
      if (owner && (owner.runtime !== runtime || owner.actorId !== actorId)) {
        await drop(key);
        throw new Error('CAPABILITY_ACTOR_CHANGED');
      }
      const trusted = () => !closed && active() && runtime.isActorActive(actorId);
      if (!trusted() || !(await runtime.allowsToolTransport({
        actorId, runId: session.sessionId, targetId: 'capability:' + group,
        workspaceScope: session.rootPath, origin: 'tomny://external-mcp-capability',
      })) || !trusted()) throw new Error('CAPABILITY_ACCESS_DENIED');
            owners.set(session, { runtime, actorId });
      return trusted;
  };
  const run = async <T>(session: OmniSession, group: OmniCapabilityGroup, active: () => boolean,
    fn: (connection: Connection, trusted: () => boolean) => Promise<T>): Promise<T> => {
    const key = keyFor(session, group);
    if (busy.has(key)) throw new Error('CAPABILITY_BUSY');
    busy.add(key);
    try {
      const trusted = await authorizeTransport(session, group, active);
            await assertAvailable(group);
      const connection = await get(session, group, connectionActive(session, group, trusted));
      await assertAvailable(group);
      if (!trusted()) throw new Error('CAPABILITY_ACCESS_DENIED');
      const output = await fn(connection, trusted);
      if (!trusted()) throw new Error('CAPABILITY_ACCESS_DENIED');
      return output;
    } finally {
      busy.delete(key);
      // Shared capability servers remain running; keep the connection only when a tool session needs continuity.
      if (!scopedGroup(group)) await drop(key);
    }
  };
  const timer = setInterval(() => { void sweep().catch((): undefined => undefined); }, 30000);
  timer.unref();
    return {
    availability,
            callPackageTool: async (session, registryId, tool, input, active, signal, permission, operation) => {
      const trusted = await authorizeTransport(session, 'packages', active);
      return executePackageTool({ registryId, tool, input, operation, sessionId: session.sessionId, active: trusted, signal, permission,
        approve: (label, detail, stillActive) => approve(session, label, detail, stillActive) });
    },
    listPackageCatalog: async (session, active, permission) => {
      const trusted = await authorizeTransport(session, 'packages', active);
      const { getMcpRegistry } = await import('../resources/mcpRegistry/mcpRegistryBridge');
      const entries = await getMcpRegistry().list();
      if (!trusted()) throw new Error('CAPABILITY_ACCESS_DENIED');
            const live=await liveExternalPackageEntries(entries,readPackage);
      if (!trusted()) throw new Error('CAPABILITY_ACCESS_DENIED');
      return projectExternalPackageCatalog(live, permission);
    },
        list: async (session, group, active) => {
      if (!packageCapabilityReady(await availability(group))) return [];
      return run(session, group, active, connection => enumerate(connection, group));
    },
    call: (session, group, tool, input, active, signal, desktopAccess) => run(session, group, active, async (connection, trusted) => {
            if (requiresDedicatedCleanup(group, tool, input)) return error('USE_CANONICAL_STORAGE_CLEANUP_TOOL');
      if (!permittedTool(group, tool) || !(await enumerate(connection, group)).some(item => item.name === tool))
        return error('CAPABILITY_TOOL_NOT_FOUND');
            const configured = desktopAccess?.configured();
      const explicitTool = desktopAccess?.toolConfigured?.();
      const clientId = desktopAccess?.oauthClientId;
      const ordinary = group === 'desktop' || usesCapabilityGroupConsent(group, tool);
      // The settings grant is checked for each call. Existing authenticated
      // group consent remains valid for its original ordinary scope only.
      const remembered = !!clientId && ordinary && getCapabilityConsentStore(group).has(clientId);
      const groupGranted = () => desktopAccess?.configured() === true || (desktopAccess?.configured() !== false && !!clientId && ordinary && getCapabilityConsentStore(group).has(clientId));
            if (configured === false || explicitTool === false) return error('CAPABILITY_PERMISSION_DENIED');
      const safeStatus = group === 'desktop' && (tool === 'desktop_session_stop' || tool === 'desktop_session_status');
      if (!safeStatus && !(ordinary ? (configured === true || remembered || explicitTool === true) : explicitTool === true)) return error('CAPABILITY_PERMISSION_DENIED');
      if (group === 'desktop') {
        if (tool === DESKTOP_PERMISSION_TOOL) {
          if (Object.keys(input).length !== 0) return error('CAPABILITY_INVALID_INPUT');
          return { content: [{ type: 'text', text: JSON.stringify({ granted: true, group: 'desktop' }) }] };
        }
      }
            if (!trusted()) return error('CAPABILITY_ACCESS_DENIED');
      const launching = group === 'desktop' && (tool === 'desktop_launch_app' || tool === 'desktop_open_and_control');
      const reading = group === 'desktop' && tool === 'system_manager' &&
        ['status', 'processes', 'storage', 'cleanup_preview'].includes(String(input.operation));
      const stillGranted = () => trusted() && !signal.aborted && desktopAccess?.configured() !== false && desktopAccess?.toolConfigured?.() !== false && (safeStatus || desktopAccess?.toolConfigured?.() === true || (ordinary && groupGranted()));
      if (launching) desktopLaunchGrants.set(session, stillGranted);
      if (reading) desktopReadGrants.set(session, stillGranted);
      if (group === 'desktop') desktopControlGrants.set(session, { clientId: desktopAccess?.oauthClientId, active: stillGranted, appAllowed: () => !!desktopAccess?.oauthClientId && desktopAccess.configured() === true, requestFullDesktopConsent: desktopAccess?.requestFullDesktopConsent });
      try {
                await assertAvailable(group);
        if (!stillGranted()) return error('CAPABILITY_PERMISSION_DENIED');
        const output = await connection.client.callTool({ name: tool, arguments: input }, CallToolResultSchema,
          { signal, timeout: 120000 });
        return CallToolResultSchema.parse(output);
      } finally {
        if (launching) desktopLaunchGrants.delete(session);
        if (reading) desktopReadGrants.delete(session);
        if (group === 'desktop') desktopControlGrants.delete(session);
      }
    }),
    close: async () => {
      closed = true;
      clearInterval(timer);
            sessionChecks.clear();
      await Promise.all([...connections.keys()].map(drop));
    },
  };
};
