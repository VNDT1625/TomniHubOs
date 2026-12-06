import { describe, it, expect, vi } from 'vitest';
import { createClineOAuthClient } from '@process/services/security/providerExecution/clineOAuthClient';
import type { ProviderOAuthTokenSet } from '@process/services/security/providerExecution/providerOAuthClient';

const fixture = (url = 'https://app.cline.bot/device',id='cline-oauth:one') => {
  let saved: ProviderOAuthTokenSet | undefined;
  let clock = 1000;
  let actor = 'actor-one';
  const vault = {
    load: vi.fn(async () => saved),
    save: vi.fn(async (v: ProviderOAuthTokenSet) => {
      saved = v;
    }),
    remove: vi.fn(async () => {
      saved = undefined;
    }),
  };
  const sdk = {
    startClineDeviceAuth: vi.fn(async (_options: unknown) => ({
      deviceCode: 'device-code',
      userCode: 'ABCD',
      verificationUri: url,
      expiresInSeconds: 120,
      pollIntervalSeconds: 5,
    })),
    completeClineDeviceAuth: vi.fn(async (_options: unknown) => ({
      access: 'test-access',
      refresh: 'test-refresh',
      expires: clock + 3600000,
      accountId: 'test-account',
    })),
    getValidClineCredentials: vi.fn(async (_credentials: unknown, _options: unknown, _refresh: unknown) => ({
      access: 'renewed-access',
      refresh: 'renewed-refresh',
      expires: clock + 3600000,
      accountId: 'test-account',
    })),
    formatProviderOAuthApiKey: vi.fn(
      (_provider: string, credentials: { access: string }) => 'workos:' + credentials.access
    ),
  };
  const present = vi.fn(async (_info: { url: string; code: string }) => {});
  const client = createClineOAuthClient(
        id,
    vault,
    { actorId: () => actor, present, now: () => clock },
    async () => sdk
  );
  return {
    client,
    vault,
    sdk,
    present,
    advance: () => {
      clock += 3600000;
    },
    switchAccount: () => {
      actor = 'actor-two';
    },
  };
};
describe('Cline official SDK OAuth', () => {
  it('loads the installed SDK authentication exports', async () => {
    const sdk = await import('@cline/core');
    expect(typeof sdk.startClineDeviceAuth).toBe('function');
    expect(typeof sdk.completeClineDeviceAuth).toBe('function');
    expect(typeof sdk.getValidClineCredentials).toBe('function');
        expect(typeof sdk.formatProviderOAuthApiKey).toBe('function');
    expect(sdk.formatProviderOAuthApiKey('cline-pass',{access:'test-access'})).toBe('workos:test-access');
  }, 20000);
  it('signs in with device authentication, formats the SDK credential, refreshes and disconnects', async () => {
    const f = fixture();
    expect(await f.client.status()).toBe('missing');
    await f.client.beginAuthorization();
    expect(f.present).toHaveBeenCalledWith({ url: 'https://app.cline.bot/device', code: 'ABCD' });
    expect(f.sdk.completeClineDeviceAuth).toHaveBeenCalledWith(
      expect.objectContaining({ apiBaseUrl: 'https://api.cline.bot', deviceCode: 'device-code' })
    );
    expect(await f.client.getAccessToken()).toBe('workos:test-access');
    f.advance();
    expect(await f.client.getAccessToken()).toBe('workos:renewed-access');
    expect(f.sdk.getValidClineCredentials).toHaveBeenCalledTimes(1);
    expect(await f.client.disconnect()).toEqual({ remoteRevoked: false });
    expect(await f.client.status()).toBe('missing');
  });
    it('uses the SDK ClinePass credential format in a distinct vault slot',async()=>{
    const f=fixture(undefined,'clinepass-oauth:one');
    const tokens=await f.client.beginAuthorization();
    expect(tokens.providerId).toBe('clinepass-oauth:one');
    expect(tokens.scope).toBe('cline-pass:inference');
    expect(await f.client.getAccessToken()).toBe('workos:test-access');
    expect(f.sdk.formatProviderOAuthApiKey).toHaveBeenCalledWith('cline-pass',{access:'test-access'});
  });
  it('rejects an unrelated verification URL before displaying it', async () => {
    const f = fixture('https://cline.bot.example.test/device');
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_INVALID');
    expect(f.present).not.toHaveBeenCalled();
    expect(f.vault.save).not.toHaveBeenCalled();
  });
  it('does not persist a cancelled login or bind credentials to a different Tomny account', async () => {
    const f = fixture();
    const abort = new AbortController();
    f.present.mockImplementationOnce(async () => {
      abort.abort(new Error('PROVIDER_OAUTH_CANCELLED'));
    });
    await expect(f.client.beginAuthorization(abort.signal)).rejects.toThrow('PROVIDER_OAUTH_CANCELLED');
    expect(f.vault.save).not.toHaveBeenCalled();
    f.present.mockImplementationOnce(async () => {
      f.switchAccount();
    });
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
});
