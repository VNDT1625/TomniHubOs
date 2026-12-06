import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { STORAGE_CLEANUP_TOOL } from '@/common/types/platform/storageCleanupTool';
import { registerStorageCleanupTool } from '@/process/system/storageCleanupTool';

describe('shared storage tool internal transport', () => {
  it('uses the same scope contract but requires independent local session and read approval', async () => {
    let active = true;
    let approved = false;
    const execute = vi.fn(async (scope, isActive: () => boolean) => {
      expect(isActive()).toBe(true);
      return { scope, state: 'cancelled' };
    });
    const server = new McpServer({ name: 'internal-test', version: '1.0.0' });
    registerStorageCleanupTool(server, {
      external: false, execute, isAuthorized: () => active, approve: async () => approved,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      expect((await client.listTools()).tools.map(t => t.name)).toEqual([STORAGE_CLEANUP_TOOL.name]);
      const call = () => client.callTool({ name: STORAGE_CLEANUP_TOOL.name, arguments: { scope: 'managed-cache' } });
      expect(JSON.stringify(await call())).toContain('cancelled');
      expect(execute).not.toHaveBeenCalled();
      approved = true;
      expect(JSON.stringify(await call())).toContain('managed-cache');
      expect(execute).toHaveBeenCalledTimes(1);
      active = false;
      expect((await call()).isError).toBe(true);
      expect(execute).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
