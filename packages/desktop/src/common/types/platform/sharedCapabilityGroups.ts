import { STORAGE_CLEANUP_TOOL } from './storageCleanupTool';

/** Public capability grouping for the existing internal hosts, not a new executor. */
export const SHARED_CAPABILITY_GROUPS = {
  desktop: { description: 'Tomny Desktop: background, direct and full desktop control; system management', server: 'tomny-desktop-control', scoped: true },
  browser: { description: 'Tomny Browser Control and browser testing', server: 'tomny-browser-control', scoped: false },
  office: { description: 'Office document and spreadsheet editing', server: 'tomny-office-editor', scoped: false },
  agents: { description: 'Scoped child-agent orchestration', server: 'tomny-agent-orchestrator', scoped: true },
  automation: { description: 'Installed Automation package workflows', server: 'tomny-automation', scoped: false },
  music: { description: 'Installed Music package project tools', server: 'tomny-music', scoped: false },
  knowledge: { description: 'Realtime Knowledge', server: 'tomny-realtime-knowledge', scoped: false },
  notifications: { description: 'Notification Hub', server: 'tomny-notification-hub', scoped: false },
  search: { description: 'Public web and media search', server: 'tomny-public-search', scoped: false },
  workspace: { description: 'Workspace Wiki and Library', server: 'tomny-core-workspace', scoped: false },
  packages: { description: 'Governed installed package CLI', server: 'tomny-core-workspace', scoped: false },
  selector: { description: 'Tool and skill discovery', server: 'tomny-tool-selector', scoped: false },
  secrets: { description: 'Scoped Secret Context (opaque handles only)', server: 'tomny-secret-context', scoped: true },
} as const;
export type SharedCapabilityGroup = keyof typeof SHARED_CAPABILITY_GROUPS;

export const capabilityGroupPermission = (group: SharedCapabilityGroup) => 'capability:' + group;
export const CAPABILITY_GATEWAY_ACTIONS = ['omni_capability_groups', 'omni_capability_tools', 'omni_capability_call'] as const;

/** Legacy operations must not reach cleanup through a generic facade. */
const LEGACY_CLEANUP_OPERATIONS = new Set(['cleanup_project_builds', 'cleanup_managed', 'storage_clean_temp']);
export const isDedicatedCleanupTool = (tool: string) =>
  tool === STORAGE_CLEANUP_TOOL.name || tool === STORAGE_CLEANUP_TOOL.legacyExternalName;

export function requiresDedicatedCleanup(group: SharedCapabilityGroup, tool: string, input: Record<string, unknown> = {}): boolean {
  return isDedicatedCleanupTool(tool) ||
    (group === 'desktop' && tool === 'system_manager' && typeof input.operation === 'string' && LEGACY_CLEANUP_OPERATIONS.has(input.operation));
}

/** Workspace and package CLI share a host, not a permission group. */
export function capabilityToolBelongsToGroup(group: SharedCapabilityGroup, tool: string): boolean {
  if (requiresDedicatedCleanup(group, tool)) return false;
  if (tool === 'tomny_package_cli') return group === 'packages';
  if (group === 'packages') return false;
  if (group === 'selector') return ['tools_search', 'tools_guide', 'tools_recall'].includes(tool);
  return true;
}

/** Project a live schema, hiding only legacy cleanup operations reserved for the canonical tool. */
export function projectCapabilityToolSchema<T extends { name: string; inputSchema: { properties?: Record<string, unknown> } }>(group: SharedCapabilityGroup, tool: T): T {
  if (group !== 'desktop' || tool.name !== 'system_manager') return tool;
  const operation = tool.inputSchema.properties?.operation;
  if (!operation || typeof operation !== 'object' || !('enum' in operation) || !Array.isArray(operation.enum)) return tool;
  return {
    ...tool,
    inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties,
      operation: { ...operation, enum: operation.enum.filter(value => typeof value !== 'string' || !LEGACY_CLEANUP_OPERATIONS.has(value)) },
    } },
  };
}
