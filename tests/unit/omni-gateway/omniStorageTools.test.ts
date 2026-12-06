import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createOmniGatewayState } from '@/process/omni-gateway/omniGatewayState';
import { registerOmniStorageTools, OMNI_STORAGE_CLEANUP_TOOL } from '@/process/omni-gateway/omniStorageTools';

describe('external approved storage actions', () => {
  it('requires explicit opt-in and session; revocation disables even in-flight authorization', async () => {
        let permission: boolean | undefined;
    let authenticated = true;
    const state = createOmniGatewayState({ now: () => Date.now(), newId: () => 's-123', sessionTtlMs: 60000 });
    state.issueSession({ rootPath: 'C:/workspace', allowDangerous: true });
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    const requestCleanup = vi.fn(async (_scope, isActive: () => boolean) => {
      expect(isActive()).toBe(true);
      permission = false;
      expect(isActive()).toBe(false);
      return { state: 'cancelled' };
    });
    registerOmniStorageTools(server, { state, bridge: { requestCleanup }, authenticated: () => authenticated, getToolPermission: () => permission });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      const call = (sessionId: string) => client.callTool({ name: OMNI_STORAGE_CLEANUP_TOOL, arguments: { sessionId, scope: 'project-builds' } });
      expect((await call('s-123')).isError).toBe(true);
            permission = true;
      authenticated = false;
      expect((await call('s-123')).isError).toBe(true);
      authenticated = true;
      expect((await call('invalid')).isError).toBe(true);
      expect(requestCleanup).not.toHaveBeenCalled();
      expect((await call('s-123')).isError).not.toBe(true);
      expect((await call('s-123')).isError).toBe(true);
      expect(requestCleanup).toHaveBeenCalledTimes(1);
    } finally { await client.close(); await server.close(); }
  });
});
