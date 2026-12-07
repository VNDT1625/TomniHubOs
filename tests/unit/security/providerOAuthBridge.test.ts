import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerProviderOAuthBridge } from '@process/services/security/providerExecution/providerOAuthBridge';
import {AccountSessionError} from '@process/services/security/accountSession/types';

type Handler = (value: unknown) => Promise<unknown>;
const registered = new Map<string, Handler>();
const quotaMocks = vi.hoisted(() => ({ openRouter: vi.fn() }));
vi.mock('@process/services/security/providerExecution/providerAccountQuota', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@process/services/security/providerExecution/providerAccountQuota')>()),
  fetchOpenRouterAccountQuota: quotaMocks.openRouter,
}));

vi.mock('@office-ai/platform', () => ({
  bridge: {
    buildProvider: (channel: string) => ({
      provider: (handler: Handler | undefined) => {
        if (handler) registered.set(channel, handler);
        else registered.delete(channel);
      },
    }),
  },
}));

describe('provider OAuth bridge', () => {
  beforeEach(() => {
    registered.clear();
    quotaMocks.openRouter.mockReset();
  });

  it('accepts providerId for saving and clearing client configuration and rejects legacy kind', async () => {
    const saveClientConfig = vi.fn(async () => []);
    const clearClientConfig = vi.fn(async () => []);
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never,
      providerStore: { get: vi.fn() },
      clients: new Map(),
      saveClientConfig,
      clearClientConfig,
    });

    const save = registered.get('tomny-provider-oauth.save-client-config')!;
    const clear = registered.get('tomny-provider-oauth.clear-client-config')!;
    await expect(save({ providerId: 'grok-cli', clientId: 'user-client-id' })).resolves.toEqual({ ok: true, data: [] });
    expect(saveClientConfig).toHaveBeenCalledWith({ providerId: 'grok-cli', clientId: 'user-client-id' });
    await expect(save({ kind: 'grok-cli', clientId: 'legacy-client-id' })).resolves.toEqual({
      ok: false,
      error: 'PROVIDER_OAUTH_REQUEST_INVALID',
    });
    await expect(clear({ providerId: 'grok-cli' })).resolves.toEqual({ ok: true, data: [] });
    expect(clearClientConfig).toHaveBeenCalledWith('grok-cli');
    await expect(clear({ kind: 'grok-cli' })).resolves.toEqual({
      ok: false,
      error: 'PROVIDER_OAUTH_REQUEST_INVALID',
    });
  });

  it('requires an online account and validates provider metadata before starting OAuth', async () => {
    const requireOnlineSession = vi.fn(() => {
      throw new Error('ACCOUNT_SESSION_ONLINE_REQUIRED');
    });
    const beginAuthorization = vi.fn();
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession } as never,
      providerStore: { get: vi.fn() },
      clients: new Map([['openai-oauth', { beginAuthorization } as never]]),
    });

    const handler = registered.get('tomny-provider-oauth.begin');
    await expect(handler?.({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: false,
      error: 'ACCOUNT_SESSION_ONLINE_REQUIRED',
    });
    expect(beginAuthorization).not.toHaveBeenCalled();
  });

  it('keeps token values out of status and disconnect responses', async () => {
    const client = {
      beginAuthorization: vi.fn(async () => ({
        providerId: 'openai-oauth',
        accessToken: 'secret',
        expiresAt: 123,
        scope: 'openid',
      })),
      status: vi.fn(async () => 'active'),
      disconnect: vi.fn(async () => ({ remoteRevoked: true })),
    };
    const accountSession = { requireOnlineSession: vi.fn(() => ({ accountId: 'account-1' })) };
    const providerStore = {
      get: vi.fn(async () => ({
        id: 'openai-oauth',
        auth_type: 'oauth',
        platform: 'codex',
        base_url: 'https://chatgpt.com/backend-api/codex/responses',
        is_full_url: true,
      })),
    };
    registerProviderOAuthBridge({
      accountSession: accountSession as never,
      providerStore,
      clients: new Map([['openai-oauth', client as never]]),
    });

    await expect(registered.get('tomny-provider-oauth.begin')?.({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: true,
      data: { providerId: 'openai-oauth', status: 'active' },
    });
    await expect(registered.get('tomny-provider-oauth.status')?.({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: true,
      data: { providerId: 'openai-oauth', status: 'active' },
    });
    await expect(registered.get('tomny-provider-oauth.disconnect')?.({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: true,
      data: { providerId: 'openai-oauth', remoteRevoked: true },
    });
    expect(JSON.stringify([...registered])).not.toContain('secret');
  });

  it('reports only known stored expiry and rejects an account switch during lookup', async () => {
    let actor = 'one';
    const expiry = Date.now() + 60_000;
    const storedExpiry = vi.fn(async () => expiry);
    const client = { status: vi.fn(async () => 'active'), storedExpiry };
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: () => ({ accountId: actor }) } as never,
      providerStore: {
        get: vi.fn(async () => ({
          id: 'openai-oauth',
          auth_type: 'oauth',
          platform: 'codex',
          base_url: 'https://chatgpt.com/backend-api/codex/responses',
          is_full_url: true,
        })),
      } as never,
      clients: new Map([['openai-oauth', client as never]]),
    });
    const status = registered.get('tomny-provider-oauth.status')!;
    await expect(status({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: true,
      data: { providerId: 'openai-oauth', status: 'active', expiresAt: expiry },
    });
    storedExpiry.mockResolvedValueOnce(Number.MAX_SAFE_INTEGER);
    await expect(status({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: true,
      data: { providerId: 'openai-oauth', status: 'active' },
    });
    storedExpiry.mockImplementationOnce(async () => {
      actor = 'two';
      return expiry;
    });
    await expect(status({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: false,
      error: 'PROVIDER_OAUTH_ACCOUNT_CHANGED',
    });
  });
  it('does not start OAuth if the session changes while reading the saved provider', async () => {
    let actor = 'one';
    const client = { beginAuthorization: vi.fn(), status: vi.fn() };
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: () => ({ accountId: actor }) } as never,
      providerStore: {
        get: vi.fn(async () => {
          actor = 'two';
          return {
            id: 'openai-oauth',
            auth_type: 'oauth',
            platform: 'codex',
            base_url: 'https://chatgpt.com/backend-api/codex/responses',
            is_full_url: true,
          };
        }),
      } as never,
      clients: new Map([['openai-oauth', client as never]]),
    });
    await expect(registered.get('tomny-provider-oauth.begin')!({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: false,
      error: 'PROVIDER_OAUTH_ACCOUNT_CHANGED',
    });
    expect(client.beginAuthorization).not.toHaveBeenCalled();
  });
  it('does not cancel a committed authorization while its status is being read', async () => {
    let enter!: () => void, finish!: () => void;
    const entered = new Promise<void>((r) => {
      enter = r;
    });
    const gate = new Promise<void>((r) => {
      finish = r;
    });
    const client = {
      beginAuthorization: vi.fn(async () => ({})),
      status: vi.fn(async () => {
        enter();
        await gate;
        return 'active';
      }),
    };
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: () => ({ accountId: 'one' }) } as never,
      providerStore: {
        get: vi.fn(async () => ({
          id: 'openai-oauth',
          auth_type: 'oauth',
          platform: 'codex',
          base_url: 'https://chatgpt.com/backend-api/codex/responses',
          is_full_url: true,
        })),
      } as never,
      clients: new Map([['openai-oauth', client as never]]),
    });
    const input = { providerId: 'openai-oauth' };
    const pending = registered.get('tomny-provider-oauth.begin')!(input);
    await entered;
    await expect(registered.get('tomny-provider-oauth.cancel')!(input)).resolves.toEqual({
      ok: true,
      data: { cancelled: false },
    });
    finish();
    await expect(pending).resolves.toEqual({ ok: true, data: { providerId: 'openai-oauth', status: 'active' } });
  });
  it('reports the actual provider status after authorization rather than assuming active', async () => {
    const client = { beginAuthorization: vi.fn(async () => ({})), status: vi.fn(async () => 'permission_required') };
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: () => ({ accountId: 'one' }) } as never,
      providerStore: {
        get: vi.fn(async () => ({
          id: 'openai-oauth',
          auth_type: 'oauth',
          platform: 'codex',
          base_url: 'https://chatgpt.com/backend-api/codex/responses',
          is_full_url: true,
        })),
      } as never,
      clients: new Map([['openai-oauth', client as never]]),
    });
    await expect(registered.get('tomny-provider-oauth.begin')!({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: true,
      data: { providerId: 'openai-oauth', status: 'permission_required' },
    });
  });
  it('returns only provider readiness metadata to an online account', async () => {
    const configuration = vi.fn(() => [{ id: 'openrouter' as const, configured: true }]);
    const requireOnlineSession = vi.fn(() => ({ accountId: 'actor' }));
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession } as never,
      providerStore: { get: vi.fn() },
      clients: new Map(),
      configuration,
    });
    const handler = registered.get('tomny-provider-oauth.configuration');
    await expect(handler?.(undefined)).resolves.toEqual({ ok: true, data: [{ id: 'openrouter', configured: true }] });
    requireOnlineSession.mockImplementationOnce(() => {
      throw new Error('ACCOUNT_SESSION_ONLINE_REQUIRED');
    });
        await expect(handler?.(undefined)).resolves.toEqual({ ok: false, error: 'ACCOUNT_SESSION_ONLINE_REQUIRED' });
    requireOnlineSession.mockImplementationOnce(()=>{throw new AccountSessionError('ACCOUNT_SESSION_UNAUTHENTICATED','A verified account session is required.');});
    await expect(handler?.(undefined)).resolves.toEqual({ok:false,error:'ACCOUNT_SESSION_UNAUTHENTICATED'});
  });
  it('cancels an in-flight authorization and permits another login', async () => {
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const beginAuthorization = vi.fn(async (signal: AbortSignal) => {
      started();
      await new Promise<void>((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const client = { beginAuthorization, status: vi.fn(async () => 'active') };
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never,
      providerStore: {
        get: vi.fn(async () => ({
          id: 'openai-oauth',
          auth_type: 'oauth',
          platform: 'codex',
          base_url: 'https://chatgpt.com/backend-api/codex/responses',
          is_full_url: true,
        })),
      } as never,
      clients: new Map([['openai-oauth', client as never]]),
    });
    const input = { providerId: 'openai-oauth' };
    const pending = registered.get('tomny-provider-oauth.begin')!(input);
    await ready;
    await expect(registered.get('tomny-provider-oauth.cancel')!(input)).resolves.toEqual({
      ok: true,
      data: { cancelled: true },
    });
    await expect(pending).resolves.toEqual({ ok: false, error: 'PROVIDER_OAUTH_CANCELLED' });
    beginAuthorization.mockResolvedValueOnce(undefined);
    await expect(registered.get('tomny-provider-oauth.begin')!(input)).resolves.toEqual({
      ok: true,
      data: { providerId: 'openai-oauth', status: 'active' },
    });
  });
  it('does not expose quota from an account that signed out during the provider request', async () => {
    let actor = 'one';
    const id = 'openrouter-oauth:one';
    const client = { getAccessToken: vi.fn(async () => 'test-credential') };
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: () => ({ accountId: actor }) } as never,
      providerStore: {
        get: vi.fn(async () => ({
          id,
          auth_type: 'oauth',
          platform: 'openrouter',
          base_url: 'https://openrouter.ai/api/v1',
          is_full_url: false,
        })),
      } as never,
      clients: new Map([[id, client as never]]),
    });
    const quota = registered.get('tomny-provider-oauth.quota')!;
    const data = { status: 'reported', observedAt: 123, windows: [] };
    quotaMocks.openRouter.mockResolvedValueOnce(data);
    await expect(quota({ providerId: id })).resolves.toEqual({ ok: true, data });
    quotaMocks.openRouter.mockImplementationOnce(async () => {
      actor = 'two';
      return data;
    });
    await expect(quota({ providerId: id })).resolves.toEqual({ ok: false, error: 'PROVIDER_OAUTH_ACCOUNT_CHANGED' });
    actor = 'one';
    quotaMocks.openRouter.mockClear();
    client.getAccessToken.mockImplementationOnce(async () => {
      actor = 'two';
      return 'test-credential';
    });
    await expect(quota({ providerId: id })).resolves.toEqual({ ok: false, error: 'PROVIDER_OAUTH_ACCOUNT_CHANGED' });
    expect(quotaMocks.openRouter).not.toHaveBeenCalled();
  });
  it('returns a clear missing-client error without starting OAuth or making a provider request', async () => {
    const ensureClientConfigsLoaded = vi.fn(async () => undefined);
    const beginAuthorization = vi.fn();
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never,
      providerStore: {
        get: vi.fn(async () => ({
          id: 'xai-oauth:account-1',
          auth_type: 'oauth',
          platform: 'xai',
          base_url: 'https://api.x.ai/v1',
          is_full_url: false,
        })),
      } as never,
      clients: new Map(),
      ensureClientConfigsLoaded,
    });
    await expect(registered.get('tomny-provider-oauth.begin')!({ providerId: 'xai-oauth:account-1' })).resolves.toEqual({
      ok: false,
      error: 'PROVIDER_OAUTH_CLIENT_NOT_CONFIGURED',
    });
    expect(ensureClientConfigsLoaded).toHaveBeenCalledOnce();
    expect(beginAuthorization).not.toHaveBeenCalled();
  });

  it('rejects unknown providers and malformed requests without invoking a client', async () => {
    const client = { beginAuthorization: vi.fn() };
    registerProviderOAuthBridge({
      accountSession: { requireOnlineSession: vi.fn(() => ({ accountId: 'actor' })) } as never,
      providerStore: { get: vi.fn(async () => undefined) },
      clients: new Map([['openai-oauth', client as never]]),
    });

    await expect(registered.get('tomny-provider-oauth.begin')?.({ providerId: 'bad value' })).resolves.toEqual({
      ok: false,
      error: 'PROVIDER_OAUTH_REQUEST_INVALID',
    });
    await expect(registered.get('tomny-provider-oauth.begin')?.({ providerId: 'openai-oauth' })).resolves.toEqual({
      ok: false,
      error: 'PROVIDER_OAUTH_UNAVAILABLE',
    });
    expect(client.beginAuthorization).not.toHaveBeenCalled();
  });
});
