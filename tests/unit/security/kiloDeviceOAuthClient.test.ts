import { describe, it, expect, vi } from 'vitest';
import { createKiloDeviceOAuthClient } from '@process/services/security/providerExecution/kiloDeviceOAuthClient';
import type { ProviderOAuthTokenSet } from '@process/services/security/providerExecution/providerOAuthClient';

const fixture = () => {
  let current: ProviderOAuthTokenSet | undefined;
  let clock = 1000;
  const vault = {
    load: vi.fn(async () => current),
    save: vi.fn(async (v: ProviderOAuthTokenSet) => {
      current = v;
    }),
    remove: vi.fn(async () => {
      current = undefined;
    }),
  };
  const present = vi.fn(async (_input: { url: string; code: string }) => {});
  const sleep = vi.fn(async (ms: number) => {
    clock += ms;
  });
  return { vault, present, sleep, now: () => clock, actorId: () => 'actor' };
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
describe('Kilo device authorization', () => {
  it('polls the fixed endpoint, keeps credentials in the account vault, and supports local disconnect', async () => {
    const f = fixture();
    const replies = [
      json({ code: 'ABCD', verificationUrl: 'https://app.kilo.ai/device', expiresIn: 60 }),
      json({}, 202),
      json({ status: 'approved', token: 'test-key' }),
    ];
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => replies.shift()!);
    const c = createKiloDeviceOAuthClient('kilocode-oauth:one', f.vault, { ...f, fetch });
    await c.beginAuthorization();
    expect(f.present).toHaveBeenCalledWith({ url: 'https://app.kilo.ai/device', code: 'ABCD' });
    expect(fetch.mock.calls[1][0]).toBe('https://api.kilo.ai/api/device-auth/codes/ABCD');
    expect(await c.getAccessToken()).toBe('test-key');
    await c.disconnect();
    expect(await c.status()).toBe('missing');
  });
  it('rejects untrusted verification origins and malformed device codes', async () => {
    for (const data of [
      { code: 'ABCD', verificationUrl: 'https://example.test/device' },
      { code: '../other', verificationUrl: 'https://app.kilo.ai/device' },
    ]) {
      const f = fixture();
      const c = createKiloDeviceOAuthClient('kilocode-oauth:one', f.vault, {
        ...f,
        fetch: vi.fn(async () => json(data)),
      });
      await expect(c.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_INVALID');
      expect(f.present).not.toHaveBeenCalled();
      expect(f.vault.save).not.toHaveBeenCalled();
    }
  });
});
