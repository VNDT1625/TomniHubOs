import { describe, it, expect, vi } from 'vitest';
import { createCopilotSdkAccountClient } from '@process/services/security/providerExecution/copilotSdkAccountClient';
import type { ProviderOAuthTokenSet } from '@process/services/security/providerExecution/providerOAuthClient';
const fixture = () => {
  let value: ProviderOAuthTokenSet | undefined;
  let actor = 'tomny-a';
  const binding = { provider: 'github-copilot', host: 'github.com', login: 'alice' } as const;
  const vault = {
    load: vi.fn(async () => value),
    save: vi.fn(async (v: ProviderOAuthTokenSet) => {
      value = v;
    }),
    remove: vi.fn(async () => {
      value = undefined;
    }),
  };
  const confirm = vi.fn(async () => true),
    probe = vi.fn(
      async () => binding as typeof binding | { provider: 'github-copilot'; host: 'github.com'; login: string }
    );
  const client = createCopilotSdkAccountClient('github-copilot-oauth:sdk-test', vault, () => actor, confirm, probe);
  return {
    client,
    confirm,
    probe,
    binding,
    vault,
    value: () => value,
    switchActor: () => {
      actor = 'tomny-b';
    },
  };
};
describe('consented SDK account link', () => {
  it('stores identity only, checks the current SDK account, and removes the link without revoking CLI access', async () => {
    const f = fixture();
    expect(await f.client.status()).toBe('missing');
    await f.client.beginAuthorization();
    expect(f.value()).toEqual({
      providerId: 'github-copilot-oauth:sdk-test',
      accessToken: '',
      expiresAt: Number.MAX_SAFE_INTEGER,
      scope: 'sdk:local-account',
      sdkBinding: f.binding,
    });
    expect(await f.client.storedSdkBinding?.()).toEqual(f.binding);
    expect(await f.client.status()).toBe('active');
    await expect(f.client.getAccessToken()).rejects.toThrow('PROVIDER_SDK_NO_EXPORTED_CREDENTIAL');
    f.probe.mockResolvedValue({ ...f.binding, login: 'bob' });
    expect(await f.client.status()).toBe('expired');
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_SDK_ACCOUNT_CHANGED');
    expect(f.value()?.sdkBinding).toEqual(f.binding);
    expect(await f.client.disconnect()).toEqual({ remoteRevoked: false });
    expect(await f.client.status()).toBe('missing');
  });
  it('never probes or persists without confirmation', async () => {
    const f = fixture();
    f.confirm.mockResolvedValue(false);
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CANCELLED');
    expect(f.probe).not.toHaveBeenCalled();
    expect(f.vault.save).not.toHaveBeenCalled();
  });
  it('rejects a changed Tomny owner during SDK discovery', async () => {
    const f = fixture();
    f.probe.mockImplementationOnce(async () => {
      f.switchActor();
      return f.binding;
    });
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
});
