import { describe, expect, test } from 'vitest';
import {
  createClaudeLinkedBillingService,
  type ClaudeBillingAttempt,
  type ClaudeBillingConnection,
  type ClaudeBillingStore,
} from '../src/claudeLinkedBilling.js';
import { createHash } from 'node:crypto';
const fixture = () => {
  let clock = 1800000000000;
  const attempts = new Map<string, ClaudeBillingAttempt>();
  const connections = new Map<string, ClaudeBillingConnection>();
  let lock = Promise.resolve();
  const store: ClaudeBillingStore = {
    async putAttempt(attempt) {
      attempts.set(attempt.state, attempt);
    },
    async consumeAttempt(owner, state) {
      const a = attempts.get(state);
      if (a?.owner !== owner) return undefined;
      attempts.delete(state);
      return a;
    },
    withConnection(owner, profileId, operation) {
      const key = owner + ':' + profileId;
      const result = lock.then(() =>
        operation({
          current: connections.get(key),
          save: async (v) => {
            connections.set(key, v);
          },
          remove: async () => {
            connections.delete(key);
          },
        })
      );
      lock = result.then(
        () => {},
        () => {}
      );
      return result;
    },
  };
  const calls: { url: string; body: Record<string, string>; redirect?: RequestRedirect }[] = [];
  let failRefresh = false,
    refreshes = 0,
    assertions = 0;
  const send = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input),
      body = JSON.parse(String(init?.body)) as Record<string, string>;
    calls.push({ url, body, redirect: init?.redirect });
    if (url.endsWith('/par'))
      return Response.json(
        { request_uri: 'urn:ietf:params:oauth:request_uri:example', expires_in: 600 },
        { status: 201 }
      );
    if (url.endsWith('/revoke')) return Response.json({ revoked_connection_ids: ['ocon_test'] });
    if (body.grant_type === 'refresh_token') {
      refreshes++;
      if (failRefresh) return Response.json({ error: 'server_error' }, { status: 503 });
    }
    return Response.json({
      connection_id: 'ocon_test',
      access_token: 'access-' + refreshes,
      refresh_token: 'refresh-' + refreshes,
      token_type: 'Bearer',
      scope: 'workspace:inference',
      expires_in: 3600,
      refresh_token_expires_in: 86400,
    });
  };
  const service = createClaudeLinkedBillingService({
    clientId: 'clid_test',
    redirectUri: 'https://tomny.example/claude/callback',
    assertion: async () => {
      assertions++;
      return 'test.payload.signature';
    },
    resolveProfile: async (owner) => (owner === 'alice' ? 'uprof_alice' : 'uprof_bob'),
    store,
    now: () => clock,
    fetchImpl: send as typeof fetch,
  });
  const begin = async () => {
    const result = await service.begin('alice');
    const attempt = [...attempts.values()][0];
    const callback = new URL('https://tomny.example/claude/callback');
    callback.search = new URLSearchParams({
      state: attempt.state,
      code: 'example-code',
      iss: 'https://identity.anthropic.com/users',
    }).toString();
    return { result, attempt, callback };
  };
  return {
    service,
    begin,
    connections,
    calls,
    advance: (ms: number) => {
      clock += ms;
    },
    fail: () => {
      failRefresh = true;
    },
    refreshes: () => refreshes,
    assertions: () => assertions,
  };
};
describe('Claude Platform linked billing server protocol', () => {
  test('pushes approval parameters, consumes the callback once and rotates credentials under lock', async () => {
    const f = fixture();
    const { result, attempt, callback } = await f.begin();
    const url = new URL(result.authorizationUrl);
    expect(url.origin).toBe('https://auth.claude.com');
    expect([...url.searchParams.keys()].sort()).toEqual(['client_id', 'request_uri']);
    expect(f.calls[0].body.code_challenge).toBe(createHash('sha256').update(attempt.verifier).digest('base64url'));
    expect(f.calls[0].body.scope).toBe('billing:attribution offline_access');
    expect(f.calls[0].body.user_profile_id).toBe('uprof_alice');
    await expect(f.service.complete('bob', callback.href)).rejects.toThrow('CLAUDE_BILLING_CALLBACK_INVALID');
    expect(await f.service.complete('alice', callback.href)).toEqual({ linked: true, connectionId: 'ocon_test' });
    await expect(f.service.complete('alice', callback.href)).rejects.toThrow('CLAUDE_BILLING_CALLBACK_INVALID');
    await expect(f.service.getAccessToken('alice')).resolves.toBe('access-0');
    f.advance(3600000);
    expect(await Promise.all([f.service.getAccessToken('alice'), f.service.getAccessToken('alice')])).toEqual([
      'access-1',
      'access-1',
    ]);
    expect(f.refreshes()).toBe(1);
    expect(f.calls[2].body).not.toHaveProperty('scope');
    expect(await f.service.disconnect('alice')).toEqual({ remoteRevoked: true });
    expect(f.connections.size).toBe(0);
    expect(f.assertions()).toBe(4);
    expect(f.calls.every((c) => c.redirect === 'error')).toBe(true);
  });
  test('rejects a callback with the wrong issuer and an expired attempt', async () => {
    const f = fixture();
    const { callback } = await f.begin();
    callback.searchParams.set('iss', 'https://example.test');
    await expect(f.service.complete('alice', callback.href)).rejects.toThrow('CLAUDE_BILLING_CALLBACK_INVALID');
    callback.searchParams.set('iss', 'https://identity.anthropic.com/users');
    f.advance(600001);
    await expect(f.service.complete('alice', callback.href)).rejects.toThrow('CLAUDE_BILLING_CALLBACK_INVALID');
    expect(f.calls).toHaveLength(1);
  });
  test('does not replace an existing remote billing connection or expose tokens in status', async () => {
    const f = fixture();
    expect(await f.service.status('alice')).toEqual({ status: 'missing' });
    const { callback } = await f.begin();
    await f.service.complete('alice', callback.href);
    expect(await f.service.status('alice')).toEqual({ status: 'active' });
    await expect(f.service.begin('alice')).rejects.toThrow('CLAUDE_BILLING_DISCONNECT_REQUIRED');
    expect(f.calls).toHaveLength(2);
    f.advance(3600000);
    expect(await f.service.status('alice')).toEqual({ status: 'refreshable' });
    await f.service.disconnect('alice');
    expect(await f.service.status('alice')).toEqual({ status: 'missing' });
    await expect(f.service.begin('alice')).resolves.toHaveProperty('authorizationUrl');
  });
  test('never replays an uncertain rotating refresh token after failure', async () => {
    const f = fixture();
    const { callback } = await f.begin();
    await f.service.complete('alice', callback.href);
    f.advance(3600000);
    f.fail();
    await expect(f.service.getAccessToken('alice')).rejects.toThrow('CLAUDE_BILLING_PROVIDER_FAILED');
    await expect(f.service.getAccessToken('alice')).rejects.toThrow('CLAUDE_BILLING_REAUTH_REQUIRED');
    expect(f.refreshes()).toBe(1);
    expect(await f.service.status('alice')).toEqual({ status: 'reauth_required' });
    expect(f.connections.get('alice:uprof_alice')?.refreshToken).toBeUndefined();
  });
});
