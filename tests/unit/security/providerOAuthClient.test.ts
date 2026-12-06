import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createProviderOAuthClient,
  type ProviderOAuthError,
  type ProviderOAuthTokenSet,
} from '@process/services/security/providerExecution/providerOAuthClient';

import { createOpenRouterOAuthClient } from '@process/services/security/providerExecution/openRouterOAuthClient';

const descriptor = {
  providerId: 'provider-openai',
  authorizationEndpoint: 'https://provider.example/authorize',
  tokenEndpoint: 'https://provider.example/token',
  revokeEndpoint: 'https://provider.example/revoke',
  clientId: 'tomni-desktop',
  redirectUri: 'http://127.0.0.1:43129/oauth/callback',
  scopes: ['offline_access', 'model.read'],
} as const;

const createVault = (initial?: ProviderOAuthTokenSet) => {
  let current = initial;
  return {
    load: vi.fn(async () => current),
    save: vi.fn(async (tokens: ProviderOAuthTokenSet) => {
      current = tokens;
    }),
    remove: vi.fn(async () => {
      current = undefined;
    }),
  };
};

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

const challengeFor = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');

describe('provider OAuth client', () => {
  it.each(['pkce', 'openrouter'])('does not open browser when the callback port cannot be bound (%s)', async (kind) => {
    const vault = createVault();
    const openExternal = vi.fn(async () => {});
    const transport = {
      openExternal,
      waitForCallback: async () => {
        throw new Error('PROVIDER_OAUTH_PORT_IN_USE');
      },
      fetch: vi.fn(),
    };
    const client =
      kind === 'pkce'
        ? createProviderOAuthClient(descriptor, vault, transport)
        : createOpenRouterOAuthClient('openrouter-oauth:test', vault, transport, () => 'actor');
    await expect(client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_PORT_IN_USE');
    expect(openExternal).not.toHaveBeenCalled();
    expect(transport.fetch).not.toHaveBeenCalled();
    expect(vault.save).not.toHaveBeenCalled();
  });
  it.each(['pkce', 'openrouter'])('waits for the callback listener before opening the browser (%s)', async (kind) => {
    const vault = createVault();
    let ready = false;
    let finish!: (value: { code: string; state: string }) => void;
    let state = '';
    const transport = {
      openExternal: vi.fn(async () => {
        expect(ready).toBe(true);
        finish({ code: 'fixture-code', state });
      }),
      waitForCallback: (input: { state: string; onListening?: () => void }) => {
        state = input.state;
        return new Promise<{ code: string; state: string }>((resolve) => {
          finish = resolve;
          setTimeout(() => {
            ready = true;
            input.onListening?.();
          }, 10);
        });
      },
      fetch: async () =>
        kind === 'pkce' ? json({ access_token: 'fixture-access', expires_in: 3600 }) : json({ key: 'fixture-key' }),
    };
    const client =
      kind === 'pkce'
        ? createProviderOAuthClient(descriptor, vault, transport)
        : createOpenRouterOAuthClient('openrouter-oauth:test', vault, transport, () => 'actor');
    await client.beginAuthorization();
    expect(transport.openExternal).toHaveBeenCalledTimes(1);
    expect(vault.save).toHaveBeenCalledTimes(1);
  });
  it('rejects an authorization result if the active Tomny account changes during sign-in', async () => {
    const vault = createVault();
    let actor = 'first';
    const client = createProviderOAuthClient(descriptor, vault, {
      actorId: () => actor,
      openExternal: async () => {},
      waitForCallback: async ({ state }) => {
        actor = 'second';
        return { state, code: 'test-code' };
      },
      fetch: vi.fn(async () => json({ access_token: 'test-access', expires_in: 3600 })),
    });
    await expect(client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    expect(vault.save).not.toHaveBeenCalled();
  });
  it('exchanges an OpenRouter PKCE code and stores the key in the account vault', async () => {
    const vault = createVault();
    const transport = {
      openExternal: vi.fn(async (_url: string) => {}),
      waitForCallback: vi.fn(async ({ state }: { state: string }) => ({ state, code: 'authorization-code' })),
      random: (bytes: number) => Buffer.alloc(bytes, 7),
      fetch: vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        json({ key: 'test-key', user_id: 'test-account' })
      ),
    };
    const client = createOpenRouterOAuthClient('openrouter-oauth:account-1', vault, transport, () => 'actor-1');
    await client.beginAuthorization();
    const url = new URL(transport.openExternal.mock.calls[0][0]);
    const redirect = new URL(url.searchParams.get('callback_url')!);
    expect(redirect.searchParams.get('state')).toBe(transport.waitForCallback.mock.calls[0][0].state);
    expect(url.searchParams.get('code_challenge')).toBe(challengeFor(Buffer.alloc(32, 7).toString('base64url')));
    expect(transport.fetch.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/auth/keys');
    expect(await client.getAccessToken()).toBe('test-key');
    await client.disconnect();
    expect(await client.status()).toBe('missing');
  });
  it('performs state-bound PKCE authorization and stores a validated token set', async () => {
    const vault = createVault();
    const opened: string[] = [];
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const transport = {
      openExternal: vi.fn(async (url: string) => void opened.push(url)),
      waitForCallback: vi.fn(async ({ state }: { redirectUri: string; state: string }) => ({
        state,
        code: 'authorization-code',
      })),
      random: (bytes: number) => Buffer.alloc(bytes, 7),
      fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({ url: String(input), init });
        return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3_600, scope: 'model.read' });
      }),
    };
    const client = createProviderOAuthClient(descriptor, vault, transport);

    const tokens = await client.beginAuthorization();
    const authorization = new URL(opened[0]!);
    const verifier = Buffer.alloc(48, 7).toString('base64url');
    expect(authorization.searchParams.get('code_challenge')).toBe(challengeFor(verifier));
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    expect(requests[0]?.init).toMatchObject({ redirect: 'error' });
    expect(tokens).toMatchObject({
      providerId: descriptor.providerId,
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
    });
    expect(vault.save).toHaveBeenCalledWith(tokens);
  });

  it('serializes refresh and preserves a rotated refresh token when omitted by the provider', async () => {
    let now = 100_000;
    const vault = createVault({
      providerId: descriptor.providerId,
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: now + 1,
      scope: 'model.read',
      accountId: 'stable-subject',
    });
    let calls = 0;
    const client = createProviderOAuthClient(descriptor, vault, {
      openExternal: async () => undefined,
      waitForCallback: async () => ({ code: 'unused', state: 'unused' }),
      now: () => now,
      fetch: async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return json({ access_token: 'new-access', expires_in: 3_600 });
      },
    });

    const [first, second] = await Promise.all([client.getAccessToken(), client.getAccessToken()]);
    expect(first).toBe('new-access');
    expect(second).toBe('new-access');
    expect(calls).toBe(1);
    expect(vault.save).toHaveBeenCalledWith(
      expect.objectContaining({ refreshToken: 'old-refresh', scope: 'model.read', accountId: 'stable-subject' })
    );
    now += 1;
  });

  it('removes credentials on invalid_grant and reports reauthorization', async () => {
    const vault = createVault({
      providerId: descriptor.providerId,
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: 1,
      scope: 'model.read',
    });
    const client = createProviderOAuthClient(descriptor, vault, {
      openExternal: async () => undefined,
      waitForCallback: async () => ({ code: 'unused', state: 'unused' }),
      now: () => 100,
      fetch: async () => json({ error: 'invalid_grant' }, 400),
    });

    await expect(client.getAccessToken()).rejects.toMatchObject<Partial<ProviderOAuthError>>({
      code: 'PROVIDER_OAUTH_REAUTH_REQUIRED',
    });
    expect(vault.remove).toHaveBeenCalledWith(descriptor.providerId);
    await expect(client.status()).resolves.toBe('missing');
  });

  it('prevents sign-in or credential retrieval while a disconnect is in progress', async () => {
    const vault = createVault({
      providerId: descriptor.providerId,
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: 999999,
      scope: 'model.read',
    });
    let finish!: () => void, started!: () => void;
    const gate = new Promise<void>((r) => {
        finish = r;
      }),
      ready = new Promise<void>((r) => {
        started = r;
      });
    const client = createProviderOAuthClient(descriptor, vault, {
      openExternal: async () => {},
      waitForCallback: async () => ({ code: 'unused', state: 'unused' }),
      now: () => 0,
      fetch: async () => {
        started();
        await gate;
        return json({});
      },
    });
    const disconnect = client.disconnect();
    await ready;
    await expect(client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_BUSY');
    await expect(client.getAccessToken()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_BUSY');
    await expect(client.disconnect()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_BUSY');
    finish();
    await disconnect;
    expect(await client.status()).toBe('missing');
  });
  it.each([400, 401, 503])('disconnects locally without claiming remote revocation on HTTP %s', async (status) => {
    const vault = createVault({
      providerId: descriptor.providerId,
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: 999_999,
      scope: 'model.read',
    });
    const fetch = vi.fn(async () => json({}, status));
    const client = createProviderOAuthClient(descriptor, vault, {
      openExternal: async () => undefined,
      waitForCallback: async () => ({ code: 'unused', state: 'unused' }),
      fetch,
    });

    await expect(client.disconnect()).resolves.toEqual({ remoteRevoked: false });
    expect(fetch).toHaveBeenCalledOnce();
    expect(vault.remove).toHaveBeenCalledWith(descriptor.providerId);
    await expect(client.status()).resolves.toBe('missing');
  });
});
