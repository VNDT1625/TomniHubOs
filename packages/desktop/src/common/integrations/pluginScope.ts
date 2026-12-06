/** Ownership is distinct from the directory in which a command executes. */
const PLUGIN_ORIGINS = new Set(['claude-plugin', 'codex-plugin', 'copilot', 'agent-plugins', 'gemini-extension', 'cursor-plugin', 'antigravity-plugin']);

export type PluginOwnership = { plugin?: string; origin?: string };

export const pluginOwnerPath = (connection: PluginOwnership): string | undefined =>
  connection.plugin && PLUGIN_ORIGINS.has(connection.origin ?? '') ? connection.plugin : undefined;

export const pluginScopeOf = (packageId: string, connection: PluginOwnership): string | undefined => {
  const owner = pluginOwnerPath(connection);
  return owner ? `${packageId}:${owner}` : undefined;
};

export const readPluginScopes = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((item): item is string =>
    typeof item === 'string' && /^[a-z0-9][a-z0-9._-]*:source(?:\/[^:\\]+)*$/u.test(item) && item.length <= 512))].slice(0, 64) : [];

export const permitsPluginMember = (packageId: string, connection: PluginOwnership, scopes: readonly string[] = []): boolean => {
  const owner = pluginScopeOf(packageId, connection);
  return !owner || scopes.includes(owner);
};
