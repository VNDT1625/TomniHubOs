import { describe, expect, it, vi } from 'vitest';
import { registerClaudeLinkedBridge } from '@process/services/security/providerExecution/claudeLinkedBridge';
import { createClaudeLinkedDesktop } from '@process/services/security/providerExecution/claudeLinkedDesktop';
import type { IProvider } from '@/common/config/storage';

const bridge = vi.hoisted(() => ({ handler: undefined as ((value: unknown) => Promise<unknown>) | undefined }));
vi.mock('@office-ai/platform', () => ({
  bridge: {
    buildProvider: (channel: string) => ({
      provider: (handler: typeof bridge.handler) => {
        if (channel === 'tomny-provider-oauth.claude-linked') bridge.handler = handler;
      },
    }),
  },
}));
const fixture = (enabled = true) => {
  let actor = 'alice';
  const accountSession = {
    requireOnlineSession: () => ({ accountId: actor, accessToken: 'fixture-session-' + actor }),
  } as never;
  const request = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ status: 'active' }));
  const client = createClaudeLinkedDesktop({
    accountSession,
    base: enabled ? 'https://store.example.test/v1/claude-billing' : undefined,
    openExternal: async () => undefined,
    fetchImpl: request as typeof fetch,
  });
  const providers = new Map<string, IProvider>();
  const create = vi.fn(async (p: IProvider) => {
    providers.set(p.id, p);
    return p;
  });
  const update = vi.fn(async (id: string, patch: Partial<IProvider>) => {
    const p = { ...providers.get(id)!, ...patch };
    providers.set(id, p);
    return p;
  });
  const store = { get: async (id: string) => providers.get(id), create, update } as never;
  registerClaudeLinkedBridge({ accountSession, client, getStore: async () => store });
  return {
    client,
    request,
    providers,
    create,
    update,
    invoke: (input: unknown) => bridge.handler!(input),
    switchActor: (next: string) => {
      actor = next;
    },
  };
};
describe('Claude linked billing IPC lifecycle', () => {
  it('defaults to disabled, rejects mutation and identity fields without contacting cloud', async () => {
    const f = fixture(false);
    await expect(f.invoke({ action: 'status' })).resolves.toEqual({ ok: true, data: { status: 'disabled' } });
    await expect(f.invoke({ action: 'begin' })).resolves.toEqual({ ok: false, error: 'CLAUDE_BILLING_NOT_CONFIGURED' });
    await expect(f.invoke({ action: 'attach', actor: 'other' })).resolves.toEqual({
      ok: false,
      error: 'CLAUDE_BILLING_REQUEST_INVALID',
    });
    expect(f.request).not.toHaveBeenCalled();
  });
  it('attaches only an explicitly linked organization, stores no token and disables the route on disconnect', async () => {
    const f = fixture(),
      provider = f.client.provider('alice');
    f.request.mockResolvedValueOnce(Response.json({ status: 'missing' }));
    await expect(f.invoke({ action: 'attach' })).resolves.toEqual({
      ok: false,
      error: 'CLAUDE_BILLING_REAUTH_REQUIRED',
    });
    expect(f.create).not.toHaveBeenCalled();
    await expect(f.invoke({ action: 'attach' })).resolves.toEqual({
      ok: true,
      data: { status: 'active', providerId: provider.id },
    });
    expect(f.create).toHaveBeenCalledWith(provider);
    expect(f.providers.get(provider.id)?.api_key).toBe('');
    f.request.mockResolvedValueOnce(Response.json({ remoteRevoked: true }));
    await expect(f.invoke({ action: 'disconnect' })).resolves.toEqual({
      ok: true,
      data: { status: 'missing', providerId: provider.id, remoteRevoked: true },
    });
    expect(f.providers.get(provider.id)?.enabled).toBe(false);
  });
  it('refuses a tampered provider record instead of enabling it', async () => {
    const f = fixture(),
      p = f.client.provider('alice');
    f.providers.set(p.id, { ...p, base_url: 'https://other.example.test' });
    await expect(f.invoke({ action: 'attach' })).resolves.toEqual({
      ok: false,
      error: 'CLAUDE_BILLING_BINDING_INVALID',
    });
    expect(f.create).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
  });
});
