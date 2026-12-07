/**
 * External MCP surface for the OPTIONAL Blender package. No Blender implementation lives here:
 * the Main adapter supplies a signed, enabled connector and its permission gate.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { OmniGatewayState } from './omniGatewayState';
import type { OmniToolPermissions } from './auth/authTypes';

import { packageCapabilityReady,packageCapabilityError,type PackageCapabilityAvailability } from './packageCapabilityAvailability';

export type OmniBlenderBridge = {
  availability?:()=>Promise<PackageCapabilityAvailability>;
  status: () => Promise<unknown>;
  tools: () => Promise<unknown>;
  call: (sessionId: string, tool: string, input: Record<string, unknown>) => Promise<unknown>;
};

type ToolContext = {
  state: OmniGatewayState;
  bridge?: OmniBlenderBridge;
    permissions?: OmniToolPermissions;
  /** Read latest settings on every call, so revoking access affects existing MCP sessions. */
  getToolPermission?: (tool: string) => boolean | undefined;
};

const result = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value) }],
});
const failed = (reason: string) => ({
  content: [{ type: 'text' as const, text: reason }],
  isError: true,
});

export const registerOmniBlenderTools = (server: McpServer, deps: ToolContext): void => {
    const availability=async()=>deps.bridge?.availability?.();
  const unavailable=async()=>{
    const state=await availability();
    return state&&!packageCapabilityReady(state)?packageCapabilityError(state):undefined;
  };
  const sessionCheck = (sessionId: string, name: string): string | undefined => {
    if (!deps.state.getSession(sessionId)) return 'Unknown or expired sessionId. Run omni_bootstrap_session first.';
        const permitted = deps.getToolPermission ? deps.getToolPermission(name) : deps.permissions?.[name];
    if (permitted === false) return 'This tool is disabled in External MCP Gateway Settings.';
    if (!deps.bridge) return 'BLENDER_GATEWAY_UNAVAILABLE: use the TomniHubOS desktop gateway, not the IDE rescue sidecar.';
    deps.state.touch(sessionId);
    return undefined;
  };

  server.tool(
    'omni_blender_status',
    'Check whether the signed Tomny Blender Support package is connected to the TomniHubOS desktop gateway. Does not start Blender or install packages.',
    { sessionId: z.string().describe('Session ID from omni_bootstrap_session.') },
    async ({ sessionId }) => {
      const error = sessionCheck(sessionId, 'omni_blender_status');
      if (error) return failed(error);
            try { const blocked=await unavailable();if(blocked)return result({...blocked,enabled:false});return result(await deps.bridge!.status()); }
      catch { return failed('BLENDER_STATUS_UNAVAILABLE'); }
    }
  );
  server.tool(
    'omni_blender_tools',
    'List the tools declared by the enabled signed Blender connector with their risk classes. Tool discovery does not grant permission to execute.',
    { sessionId: z.string().describe('Session ID from omni_bootstrap_session.') },
    async ({ sessionId }) => {
      const error = sessionCheck(sessionId, 'omni_blender_tools');
      if (error) return failed(error);
            try { const blocked=await unavailable();if(blocked)return result({...blocked,tools:[],count:0});return result(await deps.bridge!.tools()); }
      catch { return failed('BLENDER_TOOLS_UNAVAILABLE'); }
    }
  );
  server.tool(
    'omni_blender_call',
    'Call a tool of the installed Tomny Blender Support MCP connection. Main enforces signed tool classes, per-argument policy, and connector consent. Operations that need local approval are REFUSED, not silently approved. No arbitrary Python execution.',
    {
      sessionId: z.string().describe('Session ID from omni_bootstrap_session.'),
      tool: z.string().min(1).max(80).regex(/^[a-z][a-z0-9_]*$/).describe('Exact Blender tool name from omni_blender_tools.'),
      input: z.record(z.string(), z.unknown()).default({}).describe('Structured Blender tool arguments, at most 64 KiB.'),
    },
    async ({ sessionId, tool, input }) => {
      const error = sessionCheck(sessionId, 'omni_blender_call');
      if (error) return failed(error);
      if (Buffer.byteLength(JSON.stringify(input), 'utf8') > 65536) return failed('BLENDER_INPUT_TOO_LARGE');
      try {
                const blocked=await unavailable();if(blocked)return failed(JSON.stringify(blocked));
        const answer = await deps.bridge!.call(sessionId, tool, input);
        // Forward MCP image blocks without hiding them inside JSON.
        if (answer && typeof answer === 'object' && 'content' in answer && Array.isArray(answer.content))
          return answer as { content: Array<{ type: 'text'; text: string }> };
        return result(answer);
      } catch (failure) {
                const blocked=await unavailable().catch((): undefined => undefined);if(blocked)return failed(JSON.stringify(blocked));
        const reason = failure instanceof Error ? failure.message : 'BLENDER_CALL_FAILED';
        // Error messages from a child process or Blender may contain paths/secrets; only send known codes.
        return failed(/^(?:BLENDER_[A-Z_]+|APPROVAL_REQUIRED|CONNECTOR_[A-Z_]+)$/.test(reason) ? reason : 'BLENDER_CALL_FAILED');
      }
    }
  );
};
