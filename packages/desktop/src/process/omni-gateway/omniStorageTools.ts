import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { OmniGatewayState } from './omniGatewayState';
import { STORAGE_CLEANUP_TOOL, storageCleanupExternalAllowed, type StorageCleanupScope } from '@/common/types/platform/storageCleanupTool';
import { registerStorageCleanupTool } from '../system/storageCleanupTool';

export const OMNI_STORAGE_CLEANUP_TOOL = STORAGE_CLEANUP_TOOL.legacyExternalName;
export type { StorageCleanupScope };
export type OmniStorageBridge = {
  requestCleanup: (scope: StorageCleanupScope, isActive: () => boolean) => Promise<unknown>;
};

export function registerOmniStorageTools(server: McpServer, deps: {
  state: OmniGatewayState;
    bridge?: OmniStorageBridge;
  authenticated?: () => boolean;
  getToolPermission: (name: string) => boolean | undefined;
}): void {
  if (!deps.bridge) return;
  const bridge = deps.bridge;
    const options = {
    external: true,
    execute: bridge.requestCleanup,
    isAuthorized: (sessionId: string | undefined) => deps.authenticated?.() !== false && Boolean(sessionId && deps.state.getSession(sessionId)) &&
      storageCleanupExternalAllowed(deps.getToolPermission),
    touch: (sessionId: string) => { deps.state.touch(sessionId); },
  };
  registerStorageCleanupTool(server, options);
  registerStorageCleanupTool(server, { ...options, name: OMNI_STORAGE_CLEANUP_TOOL });
}
