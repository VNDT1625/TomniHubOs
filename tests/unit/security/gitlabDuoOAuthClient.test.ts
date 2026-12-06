import { describe, it, expect, vi } from 'vitest';
import {
  mintGitLabDuoAccess,
  validateGitLabDuoIdentity,
  createGitLabDuoOAuthClient,
  isGitLabDuoModel,
} from '@process/services/security/providerExecution/gitlabDuoOAuthClient';
import type {
  ProviderOAuthTokenSet,
  ProviderOAuthTransport,
} from '@process/services/security/providerExecution/providerOAuthClient';

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const grant = {
  token: 'test-gateway-jwt',
  headers: {
    'X-Gitlab-Authentication-Type': 'oidc',
    'X-Gitlab-Unit-Primitive': 'ai_gateway_model_provider_proxy',
    'X-Gitlab-Instance-Id': 'instance',
    Host: 'foreign.example',
    'X-Api-Key': 'should-not-be-relayed',
    Cookie: 'should-not-be-relayed',
  },
};
describe('GitLab Duo authorized third-party transport', () => {
  it('exchanges the user OAuth token for a separate inference grant and allows only provider-issued auth metadata', async () => {
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => reply(grant));
    const result = await mintGitLabDuoAccess('user-login-token', undefined, request as typeof fetch);
    expect(result).toEqual({
      token: 'test-gateway-jwt',
      headers: {
        'x-gitlab-authentication-type': 'oidc',
        'x-gitlab-unit-primitive': 'ai_gateway_model_provider_proxy',
        'x-gitlab-instance-id': 'instance',
      },
    });
    expect(String(request.mock.calls[0][0])).toBe('https://gitlab.com/api/v4/ai/third_party_agents/direct_access');
    expect(request.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: '{}',
      headers: { Authorization: 'Bearer user-login-token' },
    });
    expect(JSON.stringify(result)).not.toContain('user-login-token');
    expect(isGitLabDuoModel('claude-sonnet-4-6')).toBe(true);
    for (const id of ['auto', 'claude-auto', 'gpt-5', 'claude-../../other']) expect(isGitLabDuoModel(id)).toBe(false);
  });
  it('rejects quota or entitlement denial, invalid grants and injected authentication metadata', async () => {
    const request = vi.fn(async () => reply(grant));
    request.mockResolvedValueOnce(reply({}, 402));
    await expect(mintGitLabDuoAccess('login', undefined, request as typeof fetch)).rejects.toThrow(
      'PROVIDER_OAUTH_QUOTA_REQUIRED'
    );
    request.mockResolvedValueOnce(reply({}, 403));
    await expect(mintGitLabDuoAccess('login', undefined, request as typeof fetch)).rejects.toThrow(
      'PROVIDER_OAUTH_PERMISSION_REQUIRED'
    );
    request.mockResolvedValueOnce(reply({ token: 'login', headers: grant.headers }));
    await expect(mintGitLabDuoAccess('login', undefined, request as typeof fetch)).rejects.toThrow(
      'PROVIDER_OAUTH_TOKEN_INVALID'
    );
    request.mockResolvedValueOnce(
      reply({ ...grant, headers: { ...grant.headers, 'X-Gitlab-Instance-Id': 'bad\r\nvalue' } })
    );
    await expect(mintGitLabDuoAccess('login', undefined, request as typeof fetch)).rejects.toThrow(
      'PROVIDER_OAUTH_TOKEN_INVALID'
    );
    request.mockResolvedValueOnce(reply({ token: 'gateway-token', headers: {} }));
    await expect(mintGitLabDuoAccess('login', undefined, request as typeof fetch)).rejects.toThrow(
      'PROVIDER_OAUTH_TOKEN_INVALID'
    );
  });
  it('verifies identity at the GitLab user endpoint', async () => {
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => reply({ id: 12345 }));
    expect(await validateGitLabDuoIdentity('login', request as typeof fetch)).toBe('12345');
    expect(String(request.mock.calls[0][0])).toBe('https://gitlab.com/api/v4/user');
    request.mockResolvedValueOnce(reply({ id: 'bad' }));
    await expect(validateGitLabDuoIdentity('login', request as typeof fetch)).rejects.toThrow(
      'PROVIDER_OAUTH_TOKEN_INVALID'
    );
  });
  it('uses an application-owned PKCE flow with limited scopes and binds re-login to the same GitLab account', async () => {
    let saved: ProviderOAuthTokenSet | undefined;
    const vault = {
      load: vi.fn(async () => saved),
      save: vi.fn(async (v: ProviderOAuthTokenSet) => {
        saved = v;
      }),
      remove: vi.fn(async () => {
        saved = undefined;
      }),
    };
    const request = vi.fn(async () =>
      reply({
        access_token: 'test-login',
        refresh_token: 'test-refresh',
        expires_in: 7200,
        token_type: 'Bearer',
        scope: 'ai_features read_user',
      })
    );
    const transport: ProviderOAuthTransport = {
      actorId: () => 'actor',
      now: () => 1000,
      fetch: request as typeof fetch,
      waitForCallback: async (input) => ({ state: input.state, code: 'code' }),
      openExternal: vi.fn(async () => {}),
    };
    const identity = vi.fn(async () => 'account-1');
    const client = createGitLabDuoOAuthClient('gitlab-duo-oauth:one', 'tomny-client', vault, transport, identity);
    await client.beginAuthorization();
    expect(saved?.accountId).toBe('account-1');
    const url = new URL(vi.mocked(transport.openExternal).mock.calls[0][0]);
    expect(url.origin).toBe('https://gitlab.com');
    expect(url.searchParams.get('scope')).toBe('ai_features read_user');
    expect(url.searchParams.get('client_id')).toBe('tomny-client');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(await client.getAccessToken()).toBe('test-login');
    identity.mockResolvedValueOnce('other-account');
    await expect(client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    expect(vault.save).toHaveBeenCalledOnce();
  });
});
