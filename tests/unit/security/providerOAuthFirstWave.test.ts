import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createProviderOAuthClient,
  type ProviderOAuthTokenSet,
} from '@process/services/security/providerExecution/providerOAuthClient';
import { createProviderDeviceOAuthClient } from '@process/services/security/providerExecution/providerDeviceOAuthClient';
import { createGithubCopilotOAuthClient } from '@process/services/security/providerExecution/githubCopilotOAuthClient';

const json = (value: unknown, status = 200): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const vault = () => {
  let saved: ProviderOAuthTokenSet | undefined;
  return {
    load: vi.fn(async () => saved),
    save: vi.fn(async (value: ProviderOAuthTokenSet) => { saved = value; }),
    remove: vi.fn(async () => { saved = undefined; }),
    saved: () => saved,
  };
};

describe('Desktop-1 first-wave OAuth provider token contracts (mock only)', () => {
  it.each([
    {
      providerId: 'gemini-api-oauth:test',
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      revokeEndpoint: 'https://oauth2.googleapis.com/revoke',
      clientId: 'tomny-google-desktop',
      clientSecret: 'fixture-google-secret',
      redirectUri: 'http://127.0.0.1:1457/auth/callback',
      scopes: ['https://www.googleapis.com/auth/generative-language.retriever', 'https://www.googleapis.com/auth/cloud-platform'],
    },
    {
      providerId: 'codex:test',
      authorizationEndpoint: 'https://auth.openai.com/oauth/authorize',
      tokenEndpoint: 'https://auth.openai.com/oauth/token',
      clientId: 'tomny-openai-public-client',
      redirectUri: 'http://127.0.0.1:1455/auth/callback',
      scopes: ['openid', 'profile', 'email', 'offline_access'],
    },
    {
      providerId: 'xai-oauth:test',
      authorizationEndpoint: 'https://auth.x.ai/oauth2/authorize',
      tokenEndpoint: 'https://auth.x.ai/oauth2/token',
      clientId: 'tomny-xai-public-client',
      redirectUri: 'http://127.0.0.1:1458/auth/callback',
      scopes: ['openid', 'profile', 'email', 'offline_access', 'api:access'],
    },
  ])('uses the registered PKCE endpoints and exchanges a one-time code for $providerId', async (descriptor) => {
    const store = vault();
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const opened: string[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      return json({
        access_token: 'fixture-access',
        refresh_token: 'fixture-refresh',
        expires_in: 3600,
        scope: descriptor.scopes.join(' '),
      });
    });
    const client = createProviderOAuthClient(descriptor, store, {
      openExternal: async (url) => { opened.push(url); },
      waitForCallback: async ({ state }) => ({ state, code: 'fixture-one-time-code' }),
      fetch,
      random: (bytes) => Buffer.alloc(bytes, 9),
      now: () => 1_800_000_000_000,
    });

    await client.beginAuthorization();

    const authorization = new URL(opened[0]);
    const verifier = Buffer.alloc(48, 9).toString('base64url');
    expect(authorization.origin + authorization.pathname).toBe(
      new URL(descriptor.authorizationEndpoint).origin + new URL(descriptor.authorizationEndpoint).pathname,
    );
    expect(authorization.searchParams.get('client_id')).toBe(descriptor.clientId);
    expect(authorization.searchParams.get('redirect_uri')).toBe(descriptor.redirectUri);
    expect(authorization.searchParams.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');

    const tokenRequest = requests[0]!;
    expect(tokenRequest.url).toBe(descriptor.tokenEndpoint);
    const form = new URLSearchParams(String(tokenRequest.init?.body));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('fixture-one-time-code');
    expect(form.get('client_id')).toBe(descriptor.clientId);
    expect(form.get('redirect_uri')).toBe(descriptor.redirectUri);
    expect(form.get('code_verifier')).toBe(verifier);
    if ('clientSecret' in descriptor) expect(form.get('client_secret')).toBe(descriptor.clientSecret);
    expect(store.saved()).toMatchObject({ providerId: descriptor.providerId, accessToken: 'fixture-access' });
  });

  it('uses GitHub device authorization and validates the user identity before saving', async () => {
    const store = vault();
    let clock = 1_800_000_000_000;
    const present = vi.fn(async () => {});
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      if (String(input).endsWith('/device/code')) {
        return json({ device_code: 'fixture-device-code', user_code: 'ABCD-EFGH', verification_uri: 'https://github.com/login/device', expires_in: 120, interval: 1 });
      }
      return json({ access_token: 'gho_fixtureToken1234', token_type: 'bearer', scope: 'read:user' });
    });
    const client = createGithubCopilotOAuthClient(
      'github-copilot-oauth:test',
      'tomny-github-app',
      store,
      { actorId: () => 'actor', present, fetch, now: () => clock, sleep: async (ms) => { clock += ms; } },
      async (access) => access.startsWith('gho_') ? 'github-user-123' : Promise.reject(new Error('invalid identity')),
    );

    await client.beginAuthorization();

    expect(present).toHaveBeenCalledWith({ url: 'https://github.com/login/device', code: 'ABCD-EFGH' });
    expect(requests[0]?.url).toBe('https://github.com/login/device/code');
    expect(requests[1]?.url).toBe('https://github.com/login/oauth/access_token');
    const tokenForm = new URLSearchParams(String(requests[1]?.init?.body));
    expect(tokenForm.get('device_code')).toBe('fixture-device-code');
    expect(tokenForm.get('client_id')).toBe('tomny-github-app');
    expect(store.saved()).toMatchObject({ accountId: 'github-user-123', accessToken: 'gho_fixtureToken1234' });
  });

  it('keeps Grok CLI device OAuth separate from xAI public API OAuth and checks the CLI scope', async () => {
    let clock = 1_800_000_000_000;
    const store = vault();
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      return requests.length === 1
        ? json({ device_code: 'grok-device', user_code: 'GROK-1234', verification_uri: 'https://auth.x.ai/activate', expires_in: 120, interval: 1 })
        : json({ access_token: 'grok-cli-access', refresh_token: 'grok-cli-refresh', expires_in: 3600, scope: 'openid profile email offline_access grok-cli:access api:access' });
    });
    const client = createProviderDeviceOAuthClient({
      providerId: 'grok-cli-oauth:test',
      clientId: 'approved-grok-cli-client',
      scope: 'openid profile email offline_access grok-cli:access api:access',
      requiredScopes: ['grok-cli:access'],
      deviceEndpoint: 'https://auth.x.ai/oauth2/device/code',
      tokenEndpoint: 'https://auth.x.ai/oauth2/token',
      verificationOrigin: 'https://auth.x.ai',
      verificationOrigins: ['https://grok.com', 'https://accounts.x.ai'],
    }, store, {
      actorId: () => 'actor',
      present: vi.fn(async () => {}),
      fetch,
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
    });

    await client.beginAuthorization();

    expect(requests.map((request) => request.url)).toEqual([
      'https://auth.x.ai/oauth2/device/code',
      'https://auth.x.ai/oauth2/token',
    ]);
    const tokenForm = new URLSearchParams(String(requests[1]?.init?.body));
    expect(tokenForm.get('device_code')).toBe('grok-device');
    expect(store.saved()).toMatchObject({ providerId: 'grok-cli-oauth:test', accessToken: 'grok-cli-access' });
  });

  it('keeps Kimi Code device authorization on the Kimi auth origin', async () => {
    let clock = 1_800_000_000_000;
    const store = vault();
    const requests: string[] = [];
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      requests.push(String(input));
      return requests.length === 1
        ? json({ device_code: 'kimi-device', user_code: 'KIMI-1234', verification_uri: 'https://auth.kimi.com/verify', expires_in: 120, interval: 1 })
        : json({ access_token: 'kimi-access', refresh_token: 'kimi-refresh', expires_in: 3600, scope: 'code:read' });
    });
    const client = createProviderDeviceOAuthClient({
      providerId: 'kimi-oauth:test',
      clientId: 'provider-approved-kimi-client',
      scope: 'code:read',
      deviceEndpoint: 'https://auth.kimi.com/api/oauth/device_authorization',
      tokenEndpoint: 'https://auth.kimi.com/api/oauth/token',
      verificationOrigin: 'https://auth.kimi.com',
      verificationOrigins: ['https://www.kimi.com'],
    }, store, {
      actorId: () => 'actor',
      present: vi.fn(async () => {}),
      fetch,
      now: () => clock,
      sleep: async (ms) => { clock += ms; },
    });

    await client.beginAuthorization();

    expect(requests).toEqual([
      'https://auth.kimi.com/api/oauth/device_authorization',
      'https://auth.kimi.com/api/oauth/token',
    ]);
    expect(store.saved()).toMatchObject({ providerId: 'kimi-oauth:test', accessToken: 'kimi-access' });
  });
});
