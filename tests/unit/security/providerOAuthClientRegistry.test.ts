import { describe, it, expect, vi } from 'vitest';
import { createProviderOAuthClientRegistry } from '@process/services/security/providerExecution/providerOAuthClientRegistry';
import type { ProviderOAuthClient } from '@process/services/security/providerExecution/providerOAuthClient';
const make = (id: string): ProviderOAuthClient => ({
  async beginAuthorization() {
    throw new Error('cancelled');
  },
  async getAccessToken() {
    return id;
  },
  async status() {
    return 'missing';
  },
  async disconnect() {
    return { remoteRevoked: false };
  },
});
describe('provider OAuth client registry', () => {
  it('does not permanently exhaust the cache after failed or abandoned logins', async () => {
    const create = vi.fn(make);
    const registry = createProviderOAuthClientRegistry(create, 4);
    const first = registry.get('first')!;
    for (let i = 0; i < 100; i++)
      await expect(registry.get('account-' + i)!.beginAuthorization()).rejects.toThrow('cancelled');
    expect(registry.size).toBeLessThanOrEqual(4);
    expect(await first.getAccessToken()).toBe('first');
    expect(await registry.get('new')!.getAccessToken()).toBe('new');
  });
  it('pins active instances and routes stale handles to the same live client', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const create = vi.fn((id: string) => ({
      ...make(id),
      getAccessToken: vi.fn(async () => {
        if (id === 'a') await gate;
        return id;
      }),
    }));
    const registry = createProviderOAuthClientRegistry(create, 2);
    const a = registry.get('a')!;
    const active = a.getAccessToken();
    registry.get('b');
    registry.get('c');
    expect(registry.get('a')).toBe(a);
    expect(create.mock.calls.filter(([id]) => id === 'a')).toHaveLength(1);
    const again = a.getAccessToken();
    finish();
    await expect(Promise.all([active, again])).resolves.toEqual(['a', 'a']);
    registry.get('d');
    registry.get('e');
    const revived = registry.get('a')!;
    await expect(a.getAccessToken()).resolves.toBe('a');
    await expect(revived.getAccessToken()).resolves.toBe('a');
    expect(create.mock.calls.filter(([id]) => id === 'a')).toHaveLength(2);
  });
  it('never reuses a client or retained handle across Tomny accounts', async () => {
    let actor = 'actor-a';
    const create = vi.fn((id: string) => make(actor + ':' + id));
    const registry = createProviderOAuthClientRegistry(create, 2, undefined, undefined, () => actor);
    const first = registry.get('shared')!;
    await expect(first.getAccessToken()).resolves.toBe('actor-a:shared');
    actor = 'actor-b';
    const second = registry.get('shared')!;
    expect(second).not.toBe(first);
    await expect(first.getAccessToken()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    await expect(second.getAccessToken()).resolves.toBe('actor-b:shared');
    expect(create).toHaveBeenCalledTimes(2);
  });
  it('rejects results of a pending operation after its registration is replaced', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const create = vi.fn((id: string) => ({
      ...make(id),
      status: async () => { await gate; return 'active' as const; },
    }));
    const registry = createProviderOAuthClientRegistry(create, 2);
    const first = registry.get('shared')!;
    const pending = first.status();
    expect((registry as Map<string, ProviderOAuthClient>).delete('shared')).toBe(false);
    expect(registry.get('shared')).toBeUndefined();
    finish();
    await expect(pending).rejects.toThrow('PROVIDER_OAUTH_CLIENT_CONFIGURATION_CHANGED');
    expect(registry.get('shared')).not.toBe(first);
    expect(create).toHaveBeenCalledTimes(2);
  });
  it('does not evict active operations even when all slots are occupied', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const registry = createProviderOAuthClientRegistry(
      (id) => ({
        ...make(id),
        getAccessToken: async () => {
          await gate;
          return id;
        },
      }),
      1
    );
    const active = registry.get('a')!.getAccessToken();
    expect(registry.get('b')).toBeUndefined();
    finish();
    await active;
    expect(await registry.get('b')!.getAccessToken()).toBe('b');
  });
});
