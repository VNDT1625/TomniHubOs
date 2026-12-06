import { describe, it, expect, vi } from 'vitest';
import {
  codeBuddyBrowserRegistration,
  createCodeBuddyBrowserOAuthClient,
  type CodeBuddyRegion,
} from '@process/services/security/providerExecution/codeBuddyBrowserOAuthClient';
import type {
  ProviderOAuthTokenSet,
  ProviderOAuthTransport,
} from '@process/services/security/providerExecution/providerOAuthClient';
const registration = (region: CodeBuddyRegion) => {
  const origin = region === 'cn' ? 'https://copilot.tencent.com' : 'https://www.codebuddy.ai';
  return {
    region,
    platform: 'tomny-approved',
    stateEndpoint: origin + '/v2/test/state',
    pollEndpoint: origin + '/v2/test/poll',
  };
};
const fixture = (region: CodeBuddyRegion = 'intl') => {
  const d = registration(region);
  let clock = 1800000000000,
    actor = 'actor-one',
    saved: ProviderOAuthTokenSet | undefined;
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
    if (url.pathname.endsWith('/state'))
      return Response.json({ code: 0, data: { state: 'test-state', authUrl: url.origin + '/sign-in' } });
    return Response.json({
      code: 0,
      data: { accessToken: 'example-credential', tokenType: 'Bearer', expiresIn: 3600, userId: 'user-one' },
    });
  });
  const transport: ProviderOAuthTransport = {
    openExternal: vi.fn(async () => {}),
    waitForCallback: vi.fn(async () => {
      throw new Error('unexpected callback');
    }),
    now: () => clock,
    fetch: request as typeof fetch,
  };
  const client = createCodeBuddyBrowserOAuthClient(
    'codebuddy-' + region + '-oauth:one',
    d,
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
    d,
    advance: (ms: number) => {
      clock += ms;
    },
    switchActor: () => {
      actor = 'actor-two';
    },
    saved: () => saved,
  };
};
describe('CodeBuddy provider-approved browser flow', () => {
  it('requires explicit regional configuration and rejects first-party identities and foreign endpoints', () => {
    const d = registration('intl');
    const env = {
      TOMNY_CODEBUDDY_INTL_OAUTH_APPROVED: '1',
      TOMNY_CODEBUDDY_INTL_OAUTH_PLATFORM: d.platform,
      TOMNY_CODEBUDDY_INTL_OAUTH_STATE_URL: d.stateEndpoint,
      TOMNY_CODEBUDDY_INTL_OAUTH_POLL_URL: d.pollEndpoint,
    };
    expect(codeBuddyBrowserRegistration('intl', env)).toEqual(d);
    expect(codeBuddyBrowserRegistration('cn', env)).toBeUndefined();
    for (const changed of [
      { TOMNY_CODEBUDDY_INTL_OAUTH_APPROVED: '0' },
      { TOMNY_CODEBUDDY_INTL_OAUTH_PLATFORM: 'ide' },
      { TOMNY_CODEBUDDY_INTL_OAUTH_POLL_URL: 'https://copilot.tencent.com/v2/poll' },
      { TOMNY_CODEBUDDY_INTL_OAUTH_POLL_URL: 'https://www.codebuddy.ai.example.test/v2/poll' },
    ])
      expect(codeBuddyBrowserRegistration('intl', { ...env, ...changed })).toBeUndefined();
  });
  it.each(['cn', 'intl'] as const)(
    'polls the approved %s region, keeps the provider account separate, and expires rather than inventing a refresh',
    async (region) => {
      const f = fixture(region);
      const fallback = f.request.getMockImplementation()!;
      let polls = 0;
      f.request.mockImplementation(async (url, init) =>
        String(url).includes('/poll?') && ++polls === 1 ? Response.json({ code: 11217 }) : fallback(url, init)
      );
      await f.client.beginAuthorization();
      expect(f.saved()).toMatchObject({ scope: 'codebuddy:inference' });
      expect(await f.client.getAccessToken()).toBe('example-credential');
      expect(f.request.mock.calls).toHaveLength(3);
      expect(new URL(String(f.request.mock.calls[0][0])).searchParams.get('platform')).toBe('tomny-approved');
      expect(new URL(String(f.request.mock.calls[1][0])).searchParams.get('state')).toBe('test-state');
      expect(f.request.mock.calls.every((c) => c[1]?.redirect === 'error')).toBe(true);
      f.advance(3600000);
      expect(await f.client.status()).toBe('expired');
      await expect(f.client.getAccessToken()).rejects.toThrow('PROVIDER_OAUTH_REAUTH_REQUIRED');
      await f.client.disconnect();
      expect(await f.client.status()).toBe('missing');
    }
  );
  it('rejects cancellation, foreign browser origin and account switching before persistence', async () => {
    const f = fixture();
    f.request.mockResolvedValueOnce(
      Response.json({ code: 0, data: { state: 'state', authUrl: 'https://www.codebuddy.ai.example.test/login' } })
    );
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_CALLBACK_INVALID');
    expect(f.transport.openExternal).not.toHaveBeenCalled();
    const abort = new AbortController();
    vi.mocked(f.transport.openExternal).mockImplementationOnce(async () => {
      abort.abort(new Error('PROVIDER_OAUTH_CANCELLED'));
    });
    await expect(f.client.beginAuthorization(abort.signal)).rejects.toThrow('PROVIDER_OAUTH_CANCELLED');
    vi.mocked(f.transport.openExternal).mockImplementationOnce(async () => {
      f.switchActor();
    });
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    expect(f.vault.save).not.toHaveBeenCalled();
  });
  it('requires explicit disconnect before replacing an unverified provider identity', async () => {
    const f = fixture();
    const fallback = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (url, init) =>
      String(url).includes('/poll?')
        ? Response.json({ code: 0, data: { accessToken: 'example-credential', expiresIn: 3600 } })
        : fallback(url, init)
    );
    await f.client.beginAuthorization();
    expect(f.saved()?.accountId).toBeUndefined();
    await expect(f.client.beginAuthorization()).rejects.toThrow('PROVIDER_OAUTH_DISCONNECT_REQUIRED');
    await f.client.disconnect();
    await expect(f.client.beginAuthorization()).resolves.toMatchObject({ scope: 'codebuddy:inference' });
  });
});
