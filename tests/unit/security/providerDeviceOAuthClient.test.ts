import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { createProviderDeviceOAuthClient } from '@process/services/security/providerExecution/providerDeviceOAuthClient';
import type { ProviderOAuthTokenSet } from '@process/services/security/providerExecution/providerOAuthClient';

const d = {
  providerId: 'nous-oauth:one',
  clientId: 'test-client',
  scope: 'inference:invoke inference:mint_agent_key',
  deviceEndpoint: 'https://example.test/device',
  tokenEndpoint: 'https://example.test/token',
  verificationOrigin: 'https://example.test',
  inferenceKeyEndpoint: 'https://example.test/key',
};
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
const fixture = () => {
  let record: ProviderOAuthTokenSet | undefined;
  let now = 0;
  const vault = {
    load: vi.fn(async () => record),
    save: vi.fn(async (v: ProviderOAuthTokenSet) => {
      record = v;
    }),
    remove: vi.fn(async () => {
      record = undefined;
    }),
  };
  const present = vi.fn(async (_v: { url: string; code: string }) => {});
  const pause = vi.fn(async (ms: number) => {
    now += ms;
  });
  return { vault, present, pause, now: () => now };
};
describe('device OAuth', () => {
  it('respects provider polling intervals, handles slow_down, saves account tokens and separately mints inference key', async () => {
    const f = fixture();
    const responses = [
      json({
        device_code: 'device',
        user_code: 'ABCD',
        verification_uri: 'https://example.test/verify',
        expires_in: 120,
        interval: 5,
      }),
      json({ error: 'authorization_pending' }, 400),
      json({ error: 'slow_down' }, 400),
      json({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600 }),
      json({ api_key: 'test-inference' }),
    ];
    const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => responses.shift()!);
    const client = createProviderDeviceOAuthClient(d, f.vault, {
      actorId: () => 'actor',
      present: f.present,
      now: f.now,
      sleep: f.pause,
      fetch,
    });
    await client.beginAuthorization();
    expect(f.present).toHaveBeenCalledWith({ url: 'https://example.test/verify', code: 'ABCD' });
    expect(f.pause.mock.calls).toEqual([[5000], [5000], [10000]]);
    expect(await client.getAccessToken()).toBe('test-inference');
    expect(f.vault.save).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[4][0]).toBe(d.inferenceKeyEndpoint);
    await client.disconnect();
    expect(await client.status()).toBe('missing');
  });
  it('rejects an authorization that omits an explicitly required subscription scope', async () => {
    const f = fixture();
    const replies = [
      json({
        device_code: 'device',
        user_code: 'ABCD',
        verification_uri: 'https://example.test/verify',
        expires_in: 120,
      }),
      json({ access_token: 'test-access', expires_in: 3600, scope: 'api:access' }),
    ];
    const fetch = vi.fn(async () => replies.shift()!);
    const client = createProviderDeviceOAuthClient(
      { ...d, inferenceKeyEndpoint: undefined, requiredScopes: ['grok-cli:access'] },
      f.vault,
      { actorId: () => 'actor', present: f.present, now: f.now, sleep: f.pause, fetch }
    );
    await expect(client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_PERMISSION_REQUIRED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
  it('supports MiniMax PKCE and user-code polling without mixing regions', async () => {
    const f = fixture();
    const descriptor = {
      ...d,
      variant: 'minimax' as const,
      audience: 'agent-backend',
      verificationOrigins: ['https://agent.example.test'],
      inferenceKeyEndpoint: undefined,
    };
    const replies = [
      json({
        user_code: 'ABCD',
        verification_url: 'https://agent.example.test/verify',
        expired_in: 120,
        interval: 3000,
      }),
      json({ status: 'pending' }),
      json({ access_token: 'approved-test', refresh_token: 'refresh-test', expires_in: 3600 }),
    ];
    const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => replies.shift()!);
    const client = createProviderDeviceOAuthClient(descriptor, f.vault, {
      actorId: () => 'actor',
      present: f.present,
      now: f.now,
      sleep: f.pause,
      fetch,
    });
    await client.beginAuthorization();
    const init = new URLSearchParams(String(fetch.mock.calls[0][1]?.body));
    const poll = new URLSearchParams(String(fetch.mock.calls[1][1]?.body));
    expect(poll.get('user_code')).toBe('ABCD');
    expect(poll.has('device_code')).toBe(false);
    expect(init.get('audience')).toBe('agent-backend');
    expect(init.get('code_challenge')).toBe(
      createHash('sha256').update(poll.get('code_verifier')!).digest('base64url')
    );
    expect(f.pause.mock.calls).toEqual([[3000], [3000]]);
    expect(await client.getAccessToken()).toBe('approved-test');
  });
  it('uses only the minted model key for a separately authorized Muse inference connection', async () => {
    const f = fixture();
    const responses = [
      json({
        device_code: 'device',
        user_code: 'ABCD',
        verification_uri: 'https://example.test/verify',
        expires_in: 120,
      }),
      json({ access_token: 'test-account-access' }),
      json({ api_key: 'test-model-key', is_subs_active: true }),
    ];
    const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => responses.shift()!);
    const client = createProviderDeviceOAuthClient(
      {
        ...d,
        inferenceKeyEndpoint: undefined,
        mintAtLogin: { endpoint: 'https://inference.example.test/key', body: { onboard: false } },
        apiVersion: '1.0.0',
      },
      f.vault,
      { actorId: () => 'actor', present: f.present, now: f.now, sleep: f.pause, fetch }
    );
    await client.beginAuthorization();
    expect(fetch.mock.calls[2][0]).toBe('https://inference.example.test/key');
    expect(fetch.mock.calls[2][1]?.body).toBe(JSON.stringify({ onboard: false }));
    expect(await client.getAccessToken()).toBe('test-model-key');
    expect(JSON.stringify(f.vault.save.mock.calls)).not.toContain('test-account-access');
  });
  it('rejects an inactive subscription without storing a model key', async () => {
    const f = fixture();
    const replies = [
      json({
        device_code: 'device',
        user_code: 'ABCD',
        verification_uri: 'https://example.test/verify',
        expires_in: 120,
      }),
      json({ access_token: 'test-account-access' }),
      json({ is_subs_active: false, api_key: 'test-key' }),
    ];
    const fetch = vi.fn(async () => replies.shift()!);
    const c = createProviderDeviceOAuthClient(
      {
        ...d,
        inferenceKeyEndpoint: undefined,
        mintAtLogin: { endpoint: 'https://inference.example.test/key', body: { onboard: false } },
      },
      f.vault,
      { actorId: () => 'actor', present: f.present, now: f.now, sleep: f.pause, fetch }
    );
    await expect(c.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_SUBSCRIPTION_REQUIRED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
  it('rejects verification URLs on unrelated hosts', async () => {
    const f = fixture();
    const fetch = vi.fn(async () =>
      json({ device_code: 'device', user_code: 'ABCD', verification_uri: 'https://unrelated.test/verify' })
    );
    const client = createProviderDeviceOAuthClient(d, f.vault, {
      actorId: () => 'actor',
      present: f.present,
      now: f.now,
      sleep: f.pause,
      fetch,
    });
    await expect(client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_INVALID');
    expect(f.present).not.toHaveBeenCalled();
    expect(f.vault.save).not.toHaveBeenCalled();
  });
});
