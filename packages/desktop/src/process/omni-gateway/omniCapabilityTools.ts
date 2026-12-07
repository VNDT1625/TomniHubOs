/** Gateway-facing, session-scoped access to trusted Main-owned MCP capabilities. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { OmniGatewayState, OmniSession } from './omniGatewayState';
import { previewOmniToolOutput } from './omniToolPreview';
import { PACKAGE_TOOL_CATALOG, PACKAGE_TOOL_CALL } from '@/common/types/platform/packageToolExposure';

import { SHARED_CAPABILITY_GROUPS, capabilityGroupPermission, requiresDedicatedCleanup, projectCapabilityToolSchema, capabilityToolBelongsToGroup, type SharedCapabilityGroup } from '@/common/types/platform/sharedCapabilityGroups';

import { PACKAGE_CAPABILITY_OWNERS, packageCapabilityReady, packageCapabilityError, type PackageCapabilityAvailability } from './packageCapabilityAvailability';

export type OmniCapabilityGroup = SharedCapabilityGroup;
export const OMNI_CAPABILITY_GROUPS = Object.fromEntries(
  Object.entries(SHARED_CAPABILITY_GROUPS).map(([id, group]) => [id, group.description])
) as Record<OmniCapabilityGroup, string>;
export type FullDesktopDecision = 'once' | 'always' | 'deny';
export type DesktopGroupAccess = { configured: () => boolean | undefined; toolConfigured?: () => boolean | undefined; oauthClientId?: string; requestFullDesktopConsent?: () => Promise<FullDesktopDecision> };
export type OmniCapabilityBridge = {
  callPackageTool?: (session: OmniSession, registryId: string, tool: string, input: Record<string, unknown>,
    active: () => boolean, signal: AbortSignal, permission: (name: string) => boolean | undefined,
    operation?: 'describe' | 'call') => Promise<CallToolResult>;
  listPackageCatalog?: (session: OmniSession, active: () => boolean, permission: (name: string) => boolean | undefined) => Promise<unknown>;
    availability?: (group: OmniCapabilityGroup) => Promise<PackageCapabilityAvailability>;
  list: (session: OmniSession, group: OmniCapabilityGroup, active: () => boolean) => Promise<Tool[]>;
  call: (session: OmniSession, group: OmniCapabilityGroup, tool: string, input: Record<string, unknown>,
    active: () => boolean, signal: AbortSignal, desktopAccess?: DesktopGroupAccess) => Promise<CallToolResult>;
  close: () => Promise<void>;
};
type Registration = {
  state: OmniGatewayState;
  bridge?: OmniCapabilityBridge;
    authenticated: () => boolean;
  oauthClientId?: string;
  getToolPermission: (name: string) => boolean | undefined;
};
const names = Object.keys(OMNI_CAPABILITY_GROUPS) as [OmniCapabilityGroup, ...OmniCapabilityGroup[]];
const groupSchema = z.enum(names);
const sid = z.string().min(1).max(128);
const result = (value: unknown, failed = false): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }], ...(failed ? { isError: true } : {}),
});
const invalid = () => result({ error: 'CAPABILITY_ACCESS_DENIED' }, true);
// Expose only fixed, non-sensitive error codes; never forward arbitrary exceptions.
const safeCapabilityFailures = new Set(['CAPABILITY_APPROVAL_UNAVAILABLE', 'CAPABILITY_ACCESS_DENIED', 'CAPABILITY_ACTOR_CHANGED', 'CAPABILITY_BUSY', 'CAPABILITY_TRUST_UNAVAILABLE', 'CAPABILITY_CONNECTION_LIMIT', 'CAPABILITY_UNAVAILABLE']);
const safeCapabilityFailure = (cause: unknown): string =>
  cause instanceof Error && safeCapabilityFailures.has(cause.message) ? cause.message : 'CAPABILITY_CALL_FAILED';

export function registerOmniCapabilityTools(server: McpServer, deps: Registration): void {
  if (!deps.bridge) return; // Node-only rescue must not impersonate the Electron Main process.
    const bridge = deps.bridge;
  const availability = async (group: OmniCapabilityGroup): Promise<PackageCapabilityAvailability> => {
    const packageId = PACKAGE_CAPABILITY_OWNERS[group];
    if (!packageId) return { state: 'system' };
    try { return await bridge.availability?.(group) ?? { state: 'unavailable', packageId }; }
    catch { return { state: 'unavailable', packageId }; }
  };
  const allowed = (sessionId: string, action: string, group?: OmniCapabilityGroup, tool?: string) => {
    if (!deps.authenticated() || deps.getToolPermission(action) === false ||
        (group && deps.getToolPermission(capabilityGroupPermission(group)) === false) ||
        (tool && deps.getToolPermission(tool) === false)) return undefined;
    return deps.state.getSession(sessionId);
  };
    if (bridge.listPackageCatalog) {
    const list = bridge.listPackageCatalog;
    server.tool(PACKAGE_TOOL_CATALOG,
      'Discover explicitly published enabled package Tool metadata from the shared registry. No connector is launched. Catalog access does not authorize execution.',
      { sessionId: sid }, async ({ sessionId }, extra) => {
        const active = () => !extra.signal.aborted && Boolean(allowed(sessionId, PACKAGE_TOOL_CATALOG, 'packages'));
        const session = allowed(sessionId, PACKAGE_TOOL_CATALOG, 'packages');
        if (!session || !active()) return invalid();
        try {
          const entries = await list(session, active, deps.getToolPermission);
          if (!active()) return invalid();
          deps.state.touch(sessionId);
          return result(entries);
        } catch { return result({ error: 'PACKAGE_CATALOG_UNAVAILABLE' }, true); }
      });
  }
    if (bridge.callPackageTool) {
    const call = bridge.callPackageTool;
    server.tool(PACKAGE_TOOL_CALL,
      'Call an explicitly enabled signed package connector read tool. Requires separate version-specific execution permission and local approval. Currently supports local stdio only. No code execution, writes or deletion. Use registryId and bareTool from package catalog. First use operation=describe to fetch the live input schema, then operation=call to execute. Both require local approval. Do not retry denied requests.',
      { sessionId: sid, registryId: z.string().regex(/^pkgconn:[a-zA-Z0-9_.:-]{1,200}$/u), tool: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/u), operation: z.enum(['describe', 'call']).default('call'), input: z.record(z.string(), z.unknown()).default({}) },
      async ({ sessionId, registryId, tool, input, operation }, extra) => {
        const active = () => !extra.signal.aborted && Boolean(allowed(sessionId, PACKAGE_TOOL_CALL, 'packages'));
        const session = allowed(sessionId, PACKAGE_TOOL_CALL, 'packages');
        if (!session || !active() || JSON.stringify(input).length > 7000) return invalid();
        const done = deps.state.beginTool(sessionId, PACKAGE_TOOL_CALL, { preview: JSON.stringify({ registryId, tool }), truncated: false });
        let output: CallToolResult | undefined;
        let failed = true;
        try {
          output = await call(session, registryId, tool, input, active, extra.signal, deps.getToolPermission, operation);
          if (!active()) { output = undefined; return invalid(); }
          failed = output.isError === true;
          return output;
        } catch { return result({ error: 'PACKAGE_TOOL_DENIED_OR_UNAVAILABLE' }, true); }
        finally { if (failed) deps.state.failTool(sessionId); done?.(failed, output ? previewOmniToolOutput(output) : undefined); }
      });
  }
  server.tool('omni_capability_groups',
    'Discover Main-owned capability groups. Authenticated session required; discovery is not permission to execute.', { sessionId: sid },
    async ({ sessionId }) => {
      if (!allowed(sessionId, 'omni_capability_groups')) return invalid();
      deps.state.touch(sessionId);
            const groups = await Promise.all(Object.entries(OMNI_CAPABILITY_GROUPS).map(async ([id, description]) => {
        const status = await availability(id as OmniCapabilityGroup);
        const permission = deps.getToolPermission(capabilityGroupPermission(id as OmniCapabilityGroup));
        const ready = packageCapabilityReady(status);
        return { id, description, ...status, enabled: ready && permission !== false,
          approvalRequired: permission !== true, configured: ready ? permission ?? null : false,
          ...(!ready ? { guidance: packageCapabilityError(status).message } : {}) };
      }));
      if (!allowed(sessionId, 'omni_capability_groups')) return invalid();
      return result(groups);
    });
  server.tool('omni_capability_tools',
    'List live tool names and exact input schemas for one capability group. Some groups require an installed, active package.',
    { sessionId: sid, group: groupSchema },
    async ({ sessionId, group }, extra) => {
      const active = () => !extra.signal.aborted && Boolean(allowed(sessionId, 'omni_capability_tools', group));
      const session = allowed(sessionId, 'omni_capability_tools', group);
      if (!session || !active()) return invalid();
      try {
                if (!packageCapabilityReady(await availability(group))) return result([]);
        const tools = await bridge.list(session, group, active);
        if (!packageCapabilityReady(await availability(group))) return result([]);
        if (!active()) return invalid();
        deps.state.touch(sessionId);
        return result(tools.filter(tool => capabilityToolBelongsToGroup(group, tool.name) && deps.getToolPermission(tool.name) !== false)
          .map(tool => projectCapabilityToolSchema(group, tool)));
      } catch { return result({ error: 'CAPABILITY_UNAVAILABLE', group }, true); }
    });
  server.tool('omni_capability_call',
    'Execute a live capability tool using its exact schema. Permissions are configured in Tomny Settings; no repeated Gateway dialogs. Sensitive or unreviewed operations require explicit tool permission. Native safety, file selection and scope checks still apply. Do not retry denied actions without new user instruction.',
    { sessionId: sid, group: groupSchema, tool: z.string().regex(/^[a-z][a-z0-9_.-]{0,127}$/u),
      input: z.record(z.string(), z.unknown()) },
    async ({ sessionId, group, tool, input }, extra) => {
            if (requiresDedicatedCleanup(group, tool, input)) return result({ error: 'USE_CANONICAL_STORAGE_CLEANUP_TOOL' }, true);
            if (!capabilityToolBelongsToGroup(group, tool)) return invalid();
      const session = allowed(sessionId, 'omni_capability_call', group, tool);
      const active = () => !extra.signal.aborted && Boolean(allowed(sessionId, 'omni_capability_call', group, tool));
      if (!session || !active()) return invalid();
      if (JSON.stringify(input).length > 250000) return result({ error: 'CAPABILITY_INPUT_TOO_LARGE' }, true);
      const done = deps.state.beginTool(sessionId, tool, { preview: JSON.stringify({ group, tool }), truncated: false });
      let failed = true;
      let output: CallToolResult | undefined;
      try {
                const status = await availability(group);
        if (!packageCapabilityReady(status)) return result(packageCapabilityError(status), true);
        if (!active()) return invalid();
        output = await bridge.call(session, group, tool, input, active, extra.signal, {
          configured: () => deps.getToolPermission(capabilityGroupPermission(group)),
           toolConfigured: () => deps.getToolPermission(tool),
          oauthClientId: deps.oauthClientId,
           requestFullDesktopConsent: async () => {
             if (!active() || !server.server.getClientCapabilities()?.elicitation) throw new Error('DESKTOP_CHAT_APPROVAL_UNAVAILABLE');
             const choices = deps.oauthClientId ? ['once', 'always', 'deny'] : ['once', 'deny'];
             const response = await server.server.elicitInput({ mode: 'form',
               message: 'Tomny Desktop: allow exclusive full Desktop control? The agent can select normal application windows, use the physical mouse and keyboard, and capture the visible Desktop. Always Allow saves this scope for the authenticated client until revoked.',
               requestedSchema: { type: 'object', properties: { decision: { type: 'string', title: 'Permission', enum: choices, enumNames: deps.oauthClientId ? ['Allow once','Always Allow','Deny'] : ['Allow once','Deny'] } }, required: ['decision'] },
             }, { signal: extra.signal, timeout: 60000 });
             if (!active() || response.action !== 'accept') return 'deny';
             const choice = response.content?.decision;
             return choice === 'once' ? 'once' : choice === 'always' && deps.oauthClientId ? 'always' : 'deny';
           },
        });
                if (!active()) { output = undefined; return invalid(); }
        failed = output.isError === true;
        return output;
                        } catch (cause) {
        const status = await availability(group);
        if (!packageCapabilityReady(status)) return result(packageCapabilityError(status), true);
        return result({ error: safeCapabilityFailure(cause), group, tool }, true);
      }
      finally {
        if (failed) deps.state.failTool(sessionId);
        done?.(failed, output ? previewOmniToolOutput(output) : undefined);
      }
    });
}
