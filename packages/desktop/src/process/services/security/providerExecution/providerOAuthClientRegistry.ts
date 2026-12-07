import type { ProviderOAuthClient } from './providerOAuthClient';

/**
 * A bounded LRU of OAuth clients, not of saved accounts. Entries remain pinned
 * while login, refresh, status or disconnect is running. A handle retained by
 * a caller always resolves through the registry again, so eviction cannot
 * create two simultaneous refreshers for a single provider ID.
 */
export const createProviderOAuthClientRegistry = (
  factory: (id: string) => ProviderOAuthClient | undefined,
  capacity = 128,
  storedExpiry?: (id: string) => Promise<number | undefined>,
  storedIdentity?: (
    id: string
  ) => Promise<import('@/common/types/provider/providerOAuthChannels').ProviderOAuthIdentity | undefined>,
  actorScope?: () => string | undefined
): ReadonlyMap<string, ProviderOAuthClient> => {
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('PROVIDER_OAUTH_INVALID_CAPACITY');
  type Entry = {
    client: ProviderOAuthClient;
    handle: ProviderOAuthClient;
    active: number;
    scope: string | undefined;
    invalidated: boolean;
  };
  const entries = new Map<string, Entry>();
  const touch = (id: string, entry: Entry) => {
    entries.delete(id);
    entries.set(id, entry);
  };
  const acquire = (id: string): Entry | undefined => {
    const scope = actorScope?.();
    const existing = entries.get(id);
    if (existing) {
      if (!existing.invalidated && existing.scope === scope) {
        touch(id, existing);
        return existing;
      }
      // Never reuse an adapter built from another Tomny account's client registration.
      if (existing.active > 0) return undefined;
      entries.delete(id);
      handles.delete(id);
    }
    const client = factory(id);
    if (!client) return undefined;
    if (entries.size >= capacity) {
      const idle = [...entries].find(([, value]) => value.active === 0);
      if (!idle) return undefined;
      entries.delete(idle[0]);
      handles.delete(idle[0]);
    }
    const run = async <T>(operation: (current: ProviderOAuthClient) => Promise<T>): Promise<T> => {
      if (actorScope?.() !== scope) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      const current = acquire(id);
      if (!current) throw new Error('PROVIDER_OAUTH_CLIENT_UNAVAILABLE');
      current.active++;
      try {
        const result = await operation(current.client);
        if (actorScope?.() !== scope) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        if (current.invalidated) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIGURATION_CHANGED');
        return result;
      } finally {
        current.active--;
        if (current.invalidated && current.active === 0) {
          entries.delete(id);
          handles.delete(id);
        } else {
          touch(id, current);
        }
      }
    };
    const handle: ProviderOAuthClient = {
      beginAuthorization: (signal) => run((c) => c.beginAuthorization(signal)),
      getAccessToken: () => run((c) => c.getAccessToken()),
      status: () => run((c) => c.status()),
      ...(storedExpiry ? { storedExpiry: () => run(() => storedExpiry(id)) } : {}),
      ...(client.storedSdkBinding ? { storedSdkBinding: () => run((c) => c.storedSdkBinding!()) } : {}),
      ...(storedIdentity ? { storedIdentity: () => run(() => storedIdentity(id)) } : {}),
      disconnect: () => run((c) => c.disconnect()),
    };
    const entry = { client, handle, active: 0, scope, invalidated: false };
    entries.set(id, entry);
    handles.set(id, handle);
    return entry;
  };
  class Registry extends Map<string, ProviderOAuthClient> {
    override get(id: string): ProviderOAuthClient | undefined {
      return acquire(id)?.handle;
    }
    override delete(id: string): boolean {
      const entry = entries.get(id);
      if (entry && entry.active > 0) {
        entry.invalidated = true;
        return false;
      }
      entries.delete(id);
      return super.delete(id);
    }
  }
  const handles = new Registry();
  return handles;
};
