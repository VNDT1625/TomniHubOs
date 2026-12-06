import { STORAGE_CLEANUP_TOOL } from './storageCleanupTool';

/**
 * Shared capability declarations projected into the existing Tool Catalog and
 * Gateway settings. This is metadata only, not another runtime or permission grant.
 * Main-owned handlers remain responsible for authorization and execution.
 */
export type SharedToolDefinition = Readonly<{
  id: string;
  name: string;
  server: string;
  legacyExternalName?: string;
  description: string;
  keywords: readonly string[];
  risk: 'read' | 'mutation' | 'destructive';
  requiresNativeApproval: boolean;
  access: Readonly<{
    chat: 'surface-grant' | 'unavailable';
    externalMcp: 'explicit-opt-in' | 'unavailable';
    workflow: 'interactive-only' | 'unavailable';
  }>;
}>;

export const SHARED_TOOL_DEFINITIONS: readonly SharedToolDefinition[] = [STORAGE_CLEANUP_TOOL];

export function findSharedToolDefinition(name: string): SharedToolDefinition | undefined {
  return SHARED_TOOL_DEFINITIONS.find(tool => tool.name === name || tool.legacyExternalName === name);
}

/** A workflow cannot substitute a previous grant for interactive native consent. */
export function sharedToolRequiresInteractiveApproval(name: string, input?: Record<string, unknown>): boolean {
  const tool = findSharedToolDefinition(name);
  if (tool && (tool.requiresNativeApproval || tool.access.workflow !== 'interactive-only')) return true;
  // The legacy multiplexer includes both safe reads and destructive operations.
  // Only known non-interactive reads can be delegated automatically.
  if (name === 'system_manager' && input !== undefined) {
    return !['status', 'processes', 'storage', 'cleanup_preview'].includes(String(input.operation ?? ''));
  }
  return false;
}
