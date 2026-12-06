import { describe, it, expect, vi } from 'vitest';
import {
  createGlmProjectOAuthClient,
  chooseGlmPersonalProject,
  validGlmProjectRegistration,
} from '@process/services/security/providerExecution/glmProjectOAuthClient';
import type {
  ProviderOAuthTokenSet,
  ProviderOAuthTransport,
} from '@process/services/security/providerExecution/providerOAuthClient';
const config = { clientType: 'tomny-approved', clientVersion: '1.0.0', keyName: 'tomny-project' };
const data = (value: unknown) => new Response(JSON.stringify({ code: 0, data: value }));
const personal = {
  organizations: [
    {
      organizationId: 'org',
      organizationName: 'default',
      projects: [{ projectId: 'project', projectName: 'default', projectType: 1 }],
    },
  ],
};
const fixture = () => {
  let clock = 1800000000000,
    actor = 'actor-one',
    saved: ProviderOAuthTokenSet | undefined,
    calls = 0;
  const vault = {
    load: vi.fn(async () => saved),
    save: vi.fn(async (v: ProviderOAuthTokenSet) => {
      saved = v;
    }),
    remove: vi.fn(async () => {
      saved = undefined;
    }),
  };
  const request = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/init'))
      return data({
        flow_id: 'flow',
        authorize_url: 'https://zcode.z.ai/sign-in',
        expires_at: clock / 1000 + 300,
        server_time: clock / 1000,
        poll_interval_sec: 2,
      });
    if (url.pathname.endsWith('/poll/flow'))
      return data({
        status: 'ready',
        zai: { access_token: 'login-test', expires_in: 3600 },
        user: { user_id: 'account' },
      });
    if (url.pathname === '/api/auth/z/login') return data({ access_token: 'business-test' });
    if (url.pathname.endsWith('/getCustomerInfo')) return data(personal);
    if (url.pathname.endsWith('/api_keys')) return data([{ name: 'tomny-project', apiKey: 'dedicated-id' }]);
    if (url.pathname.endsWith('/access_tokens')) return data({ token: 'project-token-' + ++calls, expires_in: 300 });
    throw new Error('unexpected path');
  });
  const transport: ProviderOAuthTransport = {
    openExternal: vi.fn(async () => {}),
    waitForCallback: vi.fn(async () => {
      throw new Error('unexpected callback');
    }),
    fetch: request,
    now: () => clock,
  };
  const client = createGlmProjectOAuthClient(
    'glm-oauth:one',
    config,
    vault,
    transport,
    () => actor,
    async (ms) => {
      clock += ms;
    }
  );
  return {
    client,
    vault,
    request,
    transport,
    saved: () => saved,
    advance: (ms: number) => {
      clock += ms;
    },
    changeActor: () => {
      actor = 'actor-two';
    },
  };
};
describe('GLM approved project-token integration', () => {
  it('uses browser polling and an existing dedicated project key ID without copying a secret', async () => {
    const f = fixture();
    await f.client.beginAuthorization();
    expect(await f.client.getAccessToken()).toBe('project-token-1');
    expect(f.saved()?.accessToken).toBe('login-test');
    expect(JSON.stringify(f.saved())).not.toContain('project-token-1');
    const paths = f.request.mock.calls.map(([url]) => new URL(String(url)).pathname);
    expect(paths).toContain('/api/biz/v1/organization/org/projects/project/api_keys/dedicated-id/access_tokens');
    expect(paths.some((p) => p.includes('/copy/'))).toBe(false);
    expect(
      f.request.mock.calls.filter(([url, init]) => String(url).endsWith('/api_keys') && init?.method === 'POST')
    ).toHaveLength(0);
    const issue = f.request.mock.calls.find(([url]) => String(url).endsWith('/access_tokens'))!;
    expect(JSON.parse(String(issue[1]?.body))).toEqual({ clientType: 'tomny-approved', clientVersion: '1.0.0' });
    f.advance(190000);
    expect(await Promise.all([f.client.getAccessToken(), f.client.getAccessToken()])).toEqual([
      'project-token-2',
      'project-token-2',
    ]);
    expect(f.vault.save).toHaveBeenCalledOnce();
    await f.client.disconnect();
    expect(await f.client.status()).toBe('missing');
  });
  it('fails closed for missing key, unknown project, or first-party identity', async () => {
    expect(validGlmProjectRegistration({ ...config, clientType: 'zcode' })).toBe(false);
    expect(validGlmProjectRegistration({ ...config, keyName: 'zcode-api-key' })).toBe(false);
    expect(() => chooseGlmPersonalProject({ organizations: [] })).toThrow('GLM_PROJECT_SELECTION_REQUIRED');
    expect(() =>
      chooseGlmPersonalProject({ organizations: [{ organizationId: '..', projects: [{ projectId: 'project' }] }] })
    ).toThrow('GLM_PROJECT_SELECTION_REQUIRED');
    const f = fixture();
    const fallback = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (url, init) =>
      String(url).endsWith('/api_keys') ? data([]) : fallback(url, init)
    );
    await expect(f.client.beginAuthorization()).rejects.toThrow('GLM_PROJECT_KEY_REQUIRED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
  it('rejects cancellation, foreign browser origins and account switching', async () => {
    const f = fixture(),
      abort = new AbortController();
    vi.mocked(f.transport.openExternal).mockImplementationOnce(async () => {
      abort.abort(new Error('PROVIDER_OAUTH_CANCELLED'));
    });
    await expect(f.client.beginAuthorization(abort.signal)).rejects.toThrow('PROVIDER_OAUTH_CANCELLED');
    expect(f.vault.save).not.toHaveBeenCalled();
    f.request.mockResolvedValueOnce(
      data({ flow_id: 'flow', authorize_url: 'https://zcode.z.ai.example.test/login', expires_at: 1800000300 })
    );
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_INVALID');
    vi.mocked(f.transport.openExternal).mockImplementationOnce(async () => {
      f.changeActor();
    });
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
});
