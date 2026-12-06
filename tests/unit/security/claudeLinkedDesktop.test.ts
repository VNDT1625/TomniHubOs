import { describe, expect, it, vi } from 'vitest';
import {
  claudeLinkedBase,
  createClaudeLinkedDesktop,
  claudeLinkedProviderId,
  matchesClaudeLinkedBinding,
} from '@process/services/security/providerExecution/claudeLinkedDesktop';
const base = 'https://store.example.test/v1/claude-billing';
const fixture = () => {
  let actor = 'alice';
  const accountSession = {
    requireOnlineSession: () => ({ accountId: actor, accessToken: 'fixture-' + actor }),
  } as never;
  const request = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ status: 'active' }));
  const openExternal = vi.fn(async (_url: string) => undefined);
  const client = createClaudeLinkedDesktop({ accountSession, base, openExternal, fetchImpl: request as typeof fetch });
  return {
    client,
    request,
    openExternal,
    switchActor: (next: string) => {
      actor = next;
    },
  };
};
describe('Claude linked billing Desktop route', () => {
  it('requires explicit deployment opt-in and a fixed HTTPS Store origin', () => {
    expect(claudeLinkedBase({ TOMNI_STORE_API_URL: 'https://store.example.test' })).toBeUndefined();
    for (const url of [
      'http://localhost',
      'https://x.test/path',
      'https://x.test?x=1',
      'https://u:p@x.test',
      'https://x.test:8443',
      'https://x.test/#frag',
    ])
      expect(
        claudeLinkedBase({ TOMNY_CLAUDE_LINKED_BILLING_DESKTOP_ENABLED: '1', TOMNI_STORE_API_URL: url })
      ).toBeUndefined();
    expect(
      claudeLinkedBase({
        TOMNY_CLAUDE_LINKED_BILLING_DESKTOP_ENABLED: '1',
        TOMNI_STORE_API_URL: 'https://store.example.test/',
      })
    ).toBe(base);
  });
  it('does not persist any session secret and binds its credential to the signed-in account and exact endpoint', () => {
    const f = fixture(),
      p = f.client.provider('alice');
    expect(p.id).toBe(claudeLinkedProviderId('alice'));
    expect(p.api_key).toBe('');
    expect(p.models).toEqual([]);
    expect(f.client.credential(p)).toBe('fixture-alice');
    expect(f.client.credential({ ...p, id: 'custom', platform: 'custom' })).toBeUndefined();
    for (const bad of [
      { ...p, base_url: 'https://other.test/v1' },
      { ...p, id: 'fake' },
      { ...p, platform: 'custom' },
      { ...p, auth_type: 'api-key' as const },
      { ...p, is_full_url: true },
    ])
      expect(() => f.client.credential(bad)).toThrow('CLAUDE_BILLING_BINDING_INVALID');
    f.switchActor('bob');
    expect(matchesClaudeLinkedBinding(p, 'bob', base)).toBe(false);
    expect(() => f.client.credential(p)).toThrow('CLAUDE_BILLING_BINDING_INVALID');
  });
  it('opens only the expected provider authorization URL and sends callback through the authenticated Store API', async () => {
    const f = fixture();
    const callback = 'https://store.example.test/v1/claude-billing/callback?code=fixture&state=fixture';
    await expect(f.client.complete('alice', callback)).rejects.toThrow('CLAUDE_BILLING_CALLBACK_INVALID');
    f.request.mockResolvedValueOnce(
      Response.json({ authorizationUrl: 'https://evil.example.test/oauth/authorize?client_id=x&request_uri=x' })
    );
    await expect(f.client.begin('alice')).rejects.toThrow('CLAUDE_BILLING_RESPONSE_INVALID');
    expect(f.openExternal).not.toHaveBeenCalled();
    const auth = 'https://auth.claude.com/oauth/authorize?client_id=clid_fixture&request_uri=fixture';
    f.request.mockResolvedValueOnce(Response.json({ authorizationUrl: auth }));
    await f.client.begin('alice');
    expect(f.openExternal).toHaveBeenCalledWith(auth);
    f.request.mockResolvedValueOnce(Response.json({ linked: true }));
    await f.client.complete('alice', callback);
    const [url, init] = f.request.mock.calls.at(-1)!;
    expect(String(url)).toBe(base + '/complete');
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-alice');
    expect(JSON.parse(String(init?.body))).toEqual({ callback });
    await expect(f.client.complete('alice', callback)).rejects.toThrow('CLAUDE_BILLING_CALLBACK_INVALID');
  });
  it('rejects results after an account change and never exposes raw upstream errors', async () => {
    const f = fixture();
    f.request.mockImplementationOnce(async () => {
      f.switchActor('bob');
      return Response.json({ status: 'active' });
    });
    await expect(f.client.status('alice')).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    f.request.mockResolvedValueOnce(Response.json({ error: 'sensitive' }, { status: 403 }));
    await expect(f.client.status('bob')).rejects.toThrow('CLAUDE_BILLING_PROFILE_REQUIRED');
  });
});
