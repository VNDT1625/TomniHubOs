import { readPluginScopes } from '@/common/integrations/pluginScope';

/** Auto selections are ephemeral: never persist model choices or treat them as grants. */
const autoScopes = new Map<string, readonly string[]>();

export const clearAutoPluginScopes = (conversationId: string): void => {
  autoScopes.delete(conversationId);
};

export const setAutoPluginScopes = (conversationId: string, scopes: readonly string[]): void => {
  autoScopes.delete(conversationId);
  const safe = readPluginScopes(scopes);
  if (safe.length) autoScopes.set(conversationId, safe);
  if (autoScopes.size > 256) autoScopes.delete(autoScopes.keys().next().value!);
};

export const effectivePluginScopes = (conversationId: string | undefined, extra: Record<string, unknown>): string[] => {
  const manual = readPluginScopes(extra.applied_plugin_scopes);
  return [...new Set([...manual, ...(conversationId && extra.capabilityMode === 'auto' ? autoScopes.get(conversationId) ?? [] : [])])];
};
