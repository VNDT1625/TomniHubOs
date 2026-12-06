import { describe, expect, it, vi } from 'vitest';
import {
  createKimchiBrowserOAuthClient,
  verifyKimchiCredential,
} from '@process/services/security/providerExecution/kimchiBrowserOAuthClient';
import type {
  ProviderOAuthTokenSet,
  ProviderOAuthTransport,
} from '@process/services/security/providerExecution/providerOAuthClient';

const fixture = (invalidState = false) => {
  let saved: ProviderOAuthTokenSet | undefined;
  const vault = {
    load: vi.fn(async () => saved),
    save: vi.fn(async (value: ProviderOAuthTokenSet) => {
      saved = value;
    }),
    remove: vi.fn(async () => {
      saved = undefined;
    }),
  };
  const transport: ProviderOAuthTransport = {
    openExternal: vi.fn(async () => {}),
    waitForCallback: vi.fn(async (input) => {
      input.onListening?.();
      expect(input.credentialParameter).toBe('token');
      return { state: invalidState ? 'wrong' : input.state, code: 'test-credential' };
    }),
  };
  const verify = vi.fn(async () => {});
  return {
    vault,
    transport,
    verify,
    client: createKimchiBrowserOAuthClient('kimchi-oauth:one', vault, transport, () => 'actor', verify),
  };
};

describe('Kimchi browser credential connection', () => {
  it('validates the browser credential before saving and disconnects locally', async () => {
    const f = fixture();
    await f.client.beginAuthorization();
    const url = new URL(vi.mocked(f.transport.openExternal).mock.calls[0][0]);
    expect(url.origin).toBe('https://app.kimchi.dev');
    expect(url.pathname).toBe('/cli-auth');
    expect(url.searchParams.get('callback')).toBe('http://127.0.0.1:1461/auth/callback');
    expect(url.searchParams.get('state')).toBeTruthy();
    expect(f.verify).toHaveBeenCalledOnce();
    expect(await f.client.getAccessToken()).toBe('test-credential');
    expect(await f.client.status()).toBe('active');
    expect(await f.client.disconnect()).toEqual({ remoteRevoked: false });
    expect(await f.client.status()).toBe('missing');
  });
  it('never saves an invalid or rejected callback', async () => {
    const bad = fixture(true);
    await expect(bad.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_INVALID');
    expect(bad.vault.save).not.toHaveBeenCalled();
    const rejected = fixture();
    rejected.verify.mockRejectedValueOnce(new Error('PROVIDER_OAUTH_REAUTH_REQUIRED'));
    await expect(rejected.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_REAUTH_REQUIRED');
    expect(rejected.vault.save).not.toHaveBeenCalled();
  });
  it('validates only at the pinned inference origin and rejects an unauthorized key', async () => {
    const request = vi.fn(
      async (_url: URL, _init?: RequestInit) => new Response(JSON.stringify({ data: [] }), { status: 200 })
    );
    await verifyKimchiCredential('test-credential', undefined, request);
    expect(request.mock.calls[0][0].href).toBe('https://llm.kimchi.dev/openai/v1/models');
    request.mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(verifyKimchiCredential('test-credential', undefined, request)).rejects.toThrow(
      'PROVIDER_OAUTH_REAUTH_REQUIRED'
    );
  });
});
