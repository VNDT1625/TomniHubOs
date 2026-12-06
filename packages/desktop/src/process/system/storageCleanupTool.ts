import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { STORAGE_CLEANUP_TOOL, type StorageCleanupScope } from '@/common/types/platform/storageCleanupTool';

export type StorageCleanupExecutor = (scope: StorageCleanupScope, isActive: () => boolean) => Promise<unknown>;



/** Shared schema and invocation. Each transport supplies its own live authorization. */
export function registerStorageCleanupTool(server: McpServer, options: {
  name?: string;
  external: boolean;
  execute: StorageCleanupExecutor;
  isAuthorized: (sessionId: string | undefined) => boolean;
  approve?: () => Promise<boolean>;
  touch?: (sessionId: string) => void;
}): void {
  const schema = {
    scope: z.enum(STORAGE_CLEANUP_TOOL.scopes),
    ...(options.external ? { sessionId: z.string().min(1).max(128) } : { sessionId: z.string().optional() }),
  };
  const result = (value: unknown, error = false) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    ...(error ? { isError: true } : {}),
  });
  let pending = false;
  server.tool(options.name ?? STORAGE_CLEANUP_TOOL.name, STORAGE_CLEANUP_TOOL.description, schema,
    async ({ scope, sessionId }, extra) => {
      const isActive = () => !extra?.signal?.aborted && options.isAuthorized(sessionId);
      if (!isActive()) return result({ error: 'STORAGE_CLEANUP_PERMISSION_REQUIRED' }, true);
      if (pending) return result({ error: 'STORAGE_CLEANUP_BUSY' }, true);
      pending = true;
      try {
        if (sessionId) options.touch?.(sessionId);
        if (options.approve && !(await options.approve())) return result({ state: 'cancelled' });
        if (!isActive()) return result({ state: 'cancelled' });
        return result(await options.execute(scope, isActive));
      } catch {
        return result({ error: 'STORAGE_CLEANUP_FAILED' }, true);
      } finally { pending = false; }
    });
}
