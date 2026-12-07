import { describe, expect, test, vi } from 'vitest';
import { createClaudeBillingGcpAssertion, createClaudeBillingRuntime } from '../src/claudeBillingRuntime.js';
const now = 1800000000000;
const payload = {
  iss: 'https://accounts.google.com',
  sub: '12345',
  aud: 'registered-tomny-app',
  iat: now / 1000,
  exp: now / 1000 + 3600,
};
const token = (overrides: Record<string, unknown> = {}, header = { alg: 'RS256', kid: 'fixture' }) =>
  [
    Buffer.from(JSON.stringify(header)).toString('base64url'),
    Buffer.from(JSON.stringify({ ...payload, ...overrides })).toString('base64url'),
    'fixture',
  ].join('.');
const fixture = () => {
  const fetchImpl = vi.fn(
    async (_url: RequestInfo | URL, _init?: RequestInit) =>
      new Response(token(), { headers: { 'Metadata-Flavor': 'Google' } })
  );
  return {
    fetchImpl,
    assertion: createClaudeBillingGcpAssertion({
      audience: payload.aud,
      subject: payload.sub,
      now: () => now,
      fetchImpl: fetchImpl as typeof fetch,
    }),
  };
};
describe('Claude linked billing runtime', () => {
  test('stays disabled unless explicitly enabled and rejects missing or transaction-mode configuration', () => {
    expect(createClaudeBillingRuntime({})).toBeUndefined();
    expect(createClaudeBillingRuntime({ TOMNY_CLAUDE_LINKED_BILLING_ENABLED: '0' })).toBeUndefined();
    expect(() => createClaudeBillingRuntime({ TOMNY_CLAUDE_LINKED_BILLING_ENABLED: '1' })).toThrow(
      'CLAUDE_BILLING_CONFIG_MISSING'
    );
    expect(() =>
      createClaudeBillingRuntime({
        TOMNY_CLAUDE_LINKED_BILLING_ENABLED: '1',
        TOMNY_CLAUDE_BILLING_CLIENT_ID: 'clid_fixture',
        TOMNY_CLAUDE_BILLING_REDIRECT_URI: 'https://example.com/callback',
        TOMNY_CLAUDE_BILLING_DB_MODE: 'transaction',
      })
    ).toThrow('CLAUDE_BILLING_SESSION_POOL_REQUIRED');
  });
  test('gets a short-lived assertion only from the fixed metadata endpoint', async () => {
    const f = fixture();
    await expect(f.assertion()).resolves.toBe(token());
    const [url, init] = f.fetchImpl.mock.calls[0];
    expect(String(url)).toBe(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=registered-tomny-app&format=full'
    );
    expect(new Headers(init?.headers).get('metadata-flavor')).toBe('Google');
    expect(init?.redirect).toBe('error');
  });
  test('rejects wrong audience, subject, issuer, expired claims and untrusted metadata responses', async () => {
    const f = fixture();
    for (const overrides of [
      { sub: 'other' },
      { aud: ['registered-tomny-app'] },
      { aud: 'wrong' },
      { iss: 'other' },
      { exp: now / 1000 },
      { exp: now / 1000 + 3601 },
    ]) {
      f.fetchImpl.mockResolvedValueOnce(new Response(token(overrides), { headers: { 'Metadata-Flavor': 'Google' } }));
      await expect(f.assertion()).rejects.toThrow('CLAUDE_BILLING_ASSERTION_INVALID');
    }
    f.fetchImpl.mockResolvedValueOnce(new Response(token()));
    await expect(f.assertion()).rejects.toThrow('CLAUDE_BILLING_ASSERTION_UNAVAILABLE');
    f.fetchImpl.mockResolvedValueOnce(
      new Response(token({}, { alg: 'none', kid: 'fixture' }), { headers: { 'Metadata-Flavor': 'Google' } })
    );
    await expect(f.assertion()).rejects.toThrow('CLAUDE_BILLING_ASSERTION_INVALID');
  });
});
