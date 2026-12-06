import { describe, it, expect, vi } from 'vitest';
import {
  copilotIsolatedEnvironment,
  probeCopilotSdkAccount,
  parseCopilotQuota,
  validateCopilotModelRequest,
  listCopilotModels,
  fetchCopilotQuota,
  executeCopilotChat,
} from '@process/services/security/providerExecution/githubCopilotSdk';
import { createGithubCopilotOAuthClient } from '@process/services/security/providerExecution/githubCopilotOAuthClient';
import type { ProviderOAuthTokenSet } from '@process/services/security/providerExecution/providerOAuthClient';

const credential = 'gho_testaccount123';
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const request = (
  model = 'test-model',
  url = 'https://api.githubcopilot.com/chat/completions',
  extra: Record<string, unknown> = {}
) =>
  new Request(url, {
    method: 'POST',
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hello' }], ...extra }),
    headers: { 'content-type': 'application/json' },
  });
const fixture = (auth: import('@github/copilot-sdk').GetAuthStatusResponse = { isAuthenticated: true }) => {
  let options: Record<string, unknown> = {};
  let sessionOptions: Record<string, unknown> = {};
  let usageListener: ((event: { data: { inputTokens: number; outputTokens: number } }) => void) | undefined;
  const forceStop = vi.fn(async () => {});
  const session = {
    on: vi.fn((_event: string, listener: typeof usageListener) => {
      usageListener = listener;
      return () => {};
    }),
    sendAndWait: vi.fn(async () => {
      const handler = options.requestHandler as {
        sendRequest(r: Request, ctx: { signal: AbortSignal }): Promise<Response>;
      };
      await handler.sendRequest(request(), { signal: new AbortController().signal });
      usageListener?.({ data: { inputTokens: 10, outputTokens: 5 } });
      return { data: { content: 'hello\nworld' } };
    }),
    disconnect: vi.fn(async () => {}),
  };
  class Handler {}
  class Client {
    constructor(input: Record<string, unknown>) {
      options = input;
    }
    start = vi.fn(async () => {});
    getAuthStatus = vi.fn(async () => auth);
    listModels = vi.fn(async () => [
      { id: 'test-model', policy: { state: 'enabled' } },
      { id: 'auto' },
      { id: 'blocked-model', policy: { state: 'disabled' } },
    ]);
    rpc = {
      account: {
        getQuota: vi.fn(async () => ({ quotaSnapshots: { chat: { entitlementRequests: 100, usedRequests: 20 } } })),
      },
    };
    createSession = vi.fn(async (input: Record<string, unknown>) => {
      sessionOptions = input;
      return session;
    });
    forceStop = forceStop;
  }
  const sdk = async () => ({ CopilotClient: Client, CopilotRequestHandler: Handler }) as never;
  return { sdk, forceStop, session, options: () => options, sessionOptions: () => sessionOptions };
};

describe('GitHub Copilot OAuth and SDK', () => {
  it('links only SDK-reported signed-in account identity; no token is exported or passed', async () => {
    const f = fixture({ isAuthenticated: true, authType: 'user', host: 'https://github.com', login: 'Alice' });
    const binding = await probeCopilotSdkAccount(undefined, f.sdk);
    expect(binding).toEqual({ provider: 'github-copilot', host: 'github.com', login: 'alice' });
    expect(f.options()).toMatchObject({ useLoggedInUser: true, mode: 'empty' });
    expect(f.options()).not.toHaveProperty('gitHubToken');
    expect(f.options().env).not.toHaveProperty('GITHUB_TOKEN');
    expect(f.options().env).not.toHaveProperty('GH_TOKEN');
    expect(f.options().env).not.toHaveProperty('COPILOT_GITHUB_TOKEN');
    expect(f.session.sendAndWait).not.toHaveBeenCalled();
    await expect(listCopilotModels(binding, undefined, f.sdk)).resolves.toEqual(['test-model']);
    const changed = fixture({ isAuthenticated: true, authType: 'user', host: 'https://github.com', login: 'Bob' });
    await expect(listCopilotModels(binding, undefined, changed.sdk)).rejects.toThrow('PROVIDER_SDK_ACCOUNT_CHANGED');
  });
  it.each(['env', 'token', 'api-key', 'hmac'] as const)(
    'rejects unexpected SDK authentication source %s',
    async (authType) => {
      const f = fixture({ isAuthenticated: true, authType, host: 'https://github.com', login: 'Alice' });
      await expect(probeCopilotSdkAccount(undefined, f.sdk)).rejects.toThrow('PROVIDER_SDK_ACCOUNT_UNAVAILABLE');
    }
  );
  it('imports the installed official SDK', async () => {
    const sdk = await import('@github/copilot-sdk');
    expect(typeof sdk.CopilotClient).toBe('function');
    expect(typeof sdk.CopilotRequestHandler).toBe('function');
  }, 20000);
  it('validates account identity and handles non-expiring GitHub OAuth tokens', async () => {
    let saved: ProviderOAuthTokenSet | undefined;
    let now = 1000;
    const vault = {
      load: vi.fn(async () => saved),
      save: vi.fn(async (v: ProviderOAuthTokenSet) => {
        saved = v;
      }),
      remove: vi.fn(async () => {
        saved = undefined;
      }),
    };
    const replies = [
      response({
        device_code: 'device',
        user_code: 'ABCD',
        verification_uri: 'https://github.com/login/device',
        expires_in: 120,
      }),
      response({ access_token: credential, token_type: 'bearer' }),
    ];
    const fetch = vi.fn(async () => replies.shift()!);
    const validateIdentity = vi.fn(async () => '12345');
    const client = createGithubCopilotOAuthClient(
      'github-copilot-oauth:one',
      'app-client',
      vault,
      {
        actorId: () => 'actor',
        present: async () => {},
        now: () => now,
        sleep: async (ms) => {
          now += ms;
        },
        fetch,
      },
      validateIdentity
    );
    await client.beginAuthorization();
    expect(saved?.accountId).toBe('12345');
    expect(await client.getAccessToken()).toBe(credential);
    expect(await client.status()).toBe('active');
    await client.disconnect();
    expect(await client.status()).toBe('missing');
  });
  it('rejects unapproved destinations, model substitution and tool-bearing requests', async () => {
    await expect(validateCopilotModelRequest(request(), 'test-model')).resolves.toContain('hello');
    await expect(validateCopilotModelRequest(request('other'), 'test-model')).rejects.toThrow();
    await expect(
      validateCopilotModelRequest(request('test-model', 'https://example.test/responses'), 'test-model')
    ).rejects.toThrow();
    await expect(
      validateCopilotModelRequest(request('test-model', undefined, { tools: [{ type: 'function' }] }), 'test-model')
    ).rejects.toThrow();
  });
  it('normalizes only finite reported quota windows and preserves reset information', () => {
    const q = parseCopilotQuota(
      {
        quotaSnapshots: {
          chat: { entitlementRequests: 100, usedRequests: 40, resetDate: '2027-01-01' },
          premium: { remainingPercentage: 20 },
          unlimited: { entitlementRequests: -1, remainingPercentage: 100 },
          missing: { remainingPercentage: null },
        },
      },
      123
    );
    expect(q.windows.map((w) => [w.id, w.remaining, w.limit])).toEqual([
      ['chat', 60, 100],
      ['premium', 20, 100],
    ]);
    expect(q.observedAt).toBe(123);
    expect(parseCopilotQuota({ quotaSnapshots: { missing: {} } }).status).toBe('unknown');
  });
  it('isolates SDK account sessions, discovers models and reads quota', async () => {
    const f = fixture();
    expect(await listCopilotModels(credential, undefined, f.sdk)).toEqual(['test-model']);
    expect(f.options()).toMatchObject({ mode: 'empty', useLoggedInUser: false, gitHubToken: credential });
    expect(f.forceStop).toHaveBeenCalledOnce();
    expect((await fetchCopilotQuota(credential, undefined, f.sdk)).windows[0].remaining).toBe(80);
    expect(f.forceStop).toHaveBeenCalledTimes(2);
    expect(copilotIsolatedEnvironment('isolated').HOME).toBe('isolated');
    expect(copilotIsolatedEnvironment('isolated')).not.toHaveProperty('GITHUB_TOKEN');
  });
  it('sends one intercepted model request, disables tools and returns reported usage', async () => {
    const f = fixture();
    const dispatch = vi.fn(async () => response({ choices: [{ message: { content: 'hello' } }] }));
    const result = await executeCopilotChat(
      { access: credential, model: 'test-model', messages: [{ role: 'user', content: 'hello' }], dispatch },
      f.sdk
    );
    expect(dispatch).toHaveBeenCalledOnce();
    expect(result).toEqual({
      content: 'hello\nworld',
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });
    expect(f.sessionOptions()).toMatchObject({
      availableTools: [],
      tools: [],
      mcpServers: {},
      customAgents: [],
      memory: { enabled: false },
      allowedModels: ['test-model'],
    });
    expect(f.forceStop).toHaveBeenCalledOnce();
  });
});
