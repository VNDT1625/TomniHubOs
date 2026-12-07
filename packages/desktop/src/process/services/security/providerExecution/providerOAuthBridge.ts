import {
  providerOAuthChannels,
  type ProviderOAuthClientConfigInput,
  type ProviderOAuthConfiguration,
  type ProviderOAuthStatusInfo,
  type ProviderAccountQuota,
} from '@/common/types/provider/providerOAuthChannels';
import { fetchCopilotQuota } from './githubCopilotSdk';
import {
  isOAuthProviderKind,
  matchesOAuthProviderBinding,
  isCopilotSdkAccountId,
  type OAuthProviderKind,
} from '@/common/models/providerOAuthCatalog';
import { ProviderOAuthError, type ProviderOAuthClient, type ProviderOAuthStatus } from './providerOAuthClient';
import type { IProviderStore } from '@process/services/tomnyProviderStore';
import type { AccountSessionService } from '../accountSession/accountSessionService';
import {AccountSessionError} from '../accountSession/types';
import {
  fetchCodexAccountQuota,
  fetchOpenRouterAccountQuota,
  fetchOpenCodeGoQuota,
  fetchClinePassQuota,
  fetchGlmCodingQuota,
  fetchMiniMaxPlanQuota,
  fetchGrokCliQuota,
} from './providerAccountQuota';

export type ProviderOAuthBridgeOptions = Readonly<{
  accountSession: AccountSessionService;
  providerStore: Pick<IProviderStore, 'get'>;
  clients: ReadonlyMap<string, ProviderOAuthClient>;
  configuration?: () =>
    | readonly ProviderOAuthConfiguration[]
    | Promise<readonly ProviderOAuthConfiguration[]>;
  ensureClientConfigsLoaded?: () => Promise<void>;
  saveClientConfig?: (input: ProviderOAuthClientConfigInput) => Promise<readonly ProviderOAuthConfiguration[]>;
  clearClientConfig?: (providerId: OAuthProviderKind) => Promise<readonly ProviderOAuthConfiguration[]>;
}>;

type Request = Readonly<{ providerId: string }>;
const validRequest = (value: unknown): value is Request => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).length === 1 &&
    typeof record.providerId === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(record.providerId)
  );
};
const errorResult = (error: unknown): { ok: false; error: string } => ({
  ok: false,
  error:
    error instanceof ProviderOAuthError || error instanceof AccountSessionError
      ? error.code
      : error instanceof Error && /^[A-Z0-9_]{3,120}$/u.test(error.message)
        ? error.message
        : 'PROVIDER_OAUTH_UNAVAILABLE',
});
const statusResult = <T extends ProviderOAuthStatus>(providerId: string, status: T) => ({
  ok: true as const,
  data: { providerId, status },
});

/** Main-only OAuth controls. Token values are intentionally never returned to the renderer. */
export const registerProviderOAuthBridge = (options: ProviderOAuthBridgeOptions): (() => void) => {
  const attempts = new Map<string, { actor: string; controller: AbortController; committed: boolean }>();
  const currentActor = () => {
    const actor = options.accountSession.requireOnlineSession()?.accountId;
    if (!actor) throw new Error('ACCOUNT_SESSION_ONLINE_REQUIRED');
    return actor;
  };
  const assertActor = (expected: string) => {
    if (currentActor() !== expected) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const validSaveClientConfig = (value: unknown): value is ProviderOAuthClientConfigInput => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const r = value as Record<string, unknown>;
    const bounded = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && !/\p{Cc}/u.test(v);
    return (
      isOAuthProviderKind(r.providerId) &&
      !('kind' in r) &&
      typeof r.clientId === 'string' &&
      r.clientId.trim().length > 0 &&
      bounded(r.clientId, 512) &&
      (r.clientSecret === undefined || bounded(r.clientSecret, 4096)) &&
      (r.quotaProject === undefined || bounded(r.quotaProject, 128)) &&
      (r.scope === undefined || bounded(r.scope, 512))
    );
  };
  const validClearClientConfig = (value: unknown): value is { providerId: OAuthProviderKind } => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const r = value as Record<string, unknown>;
    return Object.keys(r).length === 1 && isOAuthProviderKind(r.providerId);
  };
  const requireProvider = async (request: Request, expected = currentActor()): Promise<ProviderOAuthClient> => {
    assertActor(expected);
    const provider = await options.providerStore.get(request.providerId);
    assertActor(expected);
    if (!provider || !matchesOAuthProviderBinding(provider)) throw new Error('PROVIDER_OAUTH_UNAVAILABLE');
    await options.ensureClientConfigsLoaded?.();
    assertActor(expected);
    const client = options.clients.get(request.providerId);
    if (!client) throw new Error('PROVIDER_OAUTH_CLIENT_NOT_CONFIGURED');
    return client;
  };
  providerOAuthChannels.configuration.provider(async () => {
    try {
      options.accountSession.requireOnlineSession();
      return { ok: true, data: (await options.configuration?.()) ?? [] };
    } catch (error) {
      return errorResult(error);
    }
  });
  providerOAuthChannels.saveClientConfig.provider(async (raw) => {
    if (!validSaveClientConfig(raw)) return { ok: false, error: 'PROVIDER_OAUTH_REQUEST_INVALID' };
    try {
      const actor = currentActor();
      if (!options.saveClientConfig) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_UNSUPPORTED');
      const data = await options.saveClientConfig(raw);
      assertActor(actor);
      return { ok: true, data };
    } catch (error) {
      return errorResult(error);
    }
  });
  providerOAuthChannels.clearClientConfig.provider(async (raw) => {
    if (!validClearClientConfig(raw)) return { ok: false, error: 'PROVIDER_OAUTH_REQUEST_INVALID' };
    try {
      const actor = currentActor();
      if (!options.clearClientConfig) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_UNSUPPORTED');
      const data = await options.clearClientConfig(raw.providerId);
      assertActor(actor);
      return { ok: true, data };
    } catch (error) {
      return errorResult(error);
    }
  });
  providerOAuthChannels.begin.provider(
    async (raw: Request): Promise<ProviderOAuthBridgeResult<{ providerId: string; status: ProviderOAuthStatus }>> => {
      if (!validRequest(raw)) return { ok: false, error: 'PROVIDER_OAUTH_REQUEST_INVALID' };
      try {
        const actor = options.accountSession.requireOnlineSession()?.accountId;
        if (!actor) throw new Error('ACCOUNT_SESSION_ONLINE_REQUIRED');
        if (attempts.has(raw.providerId)) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
        const controller = new AbortController();
        const attempt = { actor, controller, committed: false };
        attempts.set(raw.providerId, attempt);
        try {
          const client = await requireProvider(raw, actor);
          controller.signal.throwIfAborted();
          assertActor(actor);
          await client.beginAuthorization(controller.signal);
          // The persisted credential is the commit point; late cancellation cannot undo it.
          attempt.committed = true;
          assertActor(actor);
          const status = await client.status();
          assertActor(actor);
          if (status === 'missing') throw new Error('PROVIDER_OAUTH_SESSION_NOT_SAVED');
          return statusResult(raw.providerId, status);
        } catch (error) {
          if (!attempt.committed && controller.signal.aborted) throw new Error('PROVIDER_OAUTH_CANCELLED');
          throw error;
        } finally {
          attempts.delete(raw.providerId);
        }
      } catch (error) {
        return errorResult(error);
      }
    }
  );
  providerOAuthChannels.cancel.provider(async (raw) => {
    if (!validRequest(raw)) return { ok: false, error: 'PROVIDER_OAUTH_REQUEST_INVALID' };
    try {
      const actor = options.accountSession.requireOnlineSession().accountId;
      const attempt = attempts.get(raw.providerId);
      if (attempt && attempt.actor !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      if (!attempt || attempt.committed) return { ok: true, data: { cancelled: false } };
      attempt.controller.abort(new Error('PROVIDER_OAUTH_CANCELLED'));
      return { ok: true, data: { cancelled: true } };
    } catch (error) {
      return errorResult(error);
    }
  });
  providerOAuthChannels.status.provider(
    async (raw: Request): Promise<ProviderOAuthBridgeResult<ProviderOAuthStatusInfo>> => {
      if (!validRequest(raw)) return { ok: false, error: 'PROVIDER_OAUTH_REQUEST_INVALID' };
      try {
        const actor = currentActor();
        const client = await requireProvider(raw, actor);
        const status = await client.status();
        assertActor(actor);
        const expiry = status === 'active' || status === 'expired' ? await client.storedExpiry?.() : undefined;
        assertActor(actor);
        const identity =
          status === 'active' || status === 'expired' || status === 'permission_required'
            ? await client.storedIdentity?.()
            : undefined;
        assertActor(actor);
        const expiresAt =
          typeof expiry === 'number' && Number.isSafeInteger(expiry) && expiry > 0 && expiry < 8.64e15
            ? expiry
            : undefined;
        return {
          ok: true,
          data: {
            providerId: raw.providerId,
            status,
            ...(expiresAt !== undefined ? { expiresAt } : {}),
            ...(identity ? { identity } : {}),
          },
        };
      } catch (error) {
        return errorResult(error);
      }
    }
  );
  providerOAuthChannels.disconnect.provider(
    async (raw: Request): Promise<ProviderOAuthBridgeResult<{ providerId: string; remoteRevoked: boolean }>> => {
      if (!validRequest(raw)) return { ok: false, error: 'PROVIDER_OAUTH_REQUEST_INVALID' };
      try {
        const actor = currentActor();
        const client = await requireProvider(raw, actor);
        const result = await client.disconnect();
        assertActor(actor);
        return { ok: true, data: { providerId: raw.providerId, remoteRevoked: result.remoteRevoked } };
      } catch (error) {
        return errorResult(error);
      }
    }
  );
  providerOAuthChannels.quota.provider(async (raw) => {
    if (!validRequest(raw)) return { ok: false, error: 'PROVIDER_OAUTH_REQUEST_INVALID' };
    try {
      const actor = currentActor();
      const saved = await options.providerStore.get(raw.providerId);
      assertActor(actor);
      if (!saved || saved.enabled === false) throw new Error('PROVIDER_OAUTH_UNAVAILABLE');
      const readOAuthAccess = async () => {
        const client = await requireProvider(raw, actor);
        assertActor(actor);
        const access = await client.getAccessToken();
        assertActor(actor);
        return access;
      };
      // Do not return a quota observation to a different signed-in Tomny account.
      const result = await (async (): Promise<ProviderOAuthBridgeResult<ProviderAccountQuota>> => {
        const base = saved.base_url?.replace(/\/+$/u, '');
        if (
          saved.auth_type !== 'oauth' &&
          !saved.is_full_url &&
          ['https://opencode.ai/inference/go/openai/v1', 'https://opencode.ai/zen/go/v1'].includes(base ?? '')
        ) {
          const access = saved.api_key
            ?.split(/[,\n]/u)
            .map((k) => k.trim())
            .find(Boolean);
          return {
            ok: true,
            data: access
              ? await fetchOpenCodeGoQuota(access)
              : { status: 'unknown', observedAt: Date.now(), windows: [] },
          };
        }
        if (
          base === 'https://openrouter.ai/api/v1' &&
          !saved.is_full_url &&
          (saved.auth_type !== 'oauth' || saved.platform === 'openrouter')
        ) {
          if (saved.auth_type === 'oauth' && !/^openrouter-oauth:[a-zA-Z0-9-]{1,64}$/u.test(raw.providerId))
            throw new Error('PROVIDER_OAUTH_UNAVAILABLE');
          const access =
            saved.auth_type === 'oauth'
              ? await readOAuthAccess()
              : saved.api_key
                  ?.split(/[,\n]/u)
                  .map((k) => k.trim())
                  .find(Boolean);
          if (!access) return { ok: true, data: { status: 'unknown', observedAt: Date.now(), windows: [] } };
          return { ok: true, data: await fetchOpenRouterAccountQuota(access) };
        }
        if (base === 'https://api.cline.bot/api/v1' && !saved.is_full_url && saved.platform === 'cline-pass') {
          const access =
            saved.auth_type === 'oauth'
              ? await readOAuthAccess()
              : saved.api_key
                  ?.split(/[,\n]/u)
                  .map((k) => k.trim())
                  .find(Boolean);
          return {
            ok: true,
            data: access
              ? await fetchClinePassQuota(access)
              : { status: 'unknown', observedAt: Date.now(), windows: [] },
          };
        }
        if (
          saved.auth_type !== 'oauth' &&
          !saved.is_full_url &&
          ['https://api.z.ai/api/coding/paas/v4', 'https://open.bigmodel.cn/api/coding/paas/v4'].includes(base ?? '')
        ) {
          const access = saved.api_key
            ?.split(/[,\n]/u)
            .map((k) => k.trim())
            .find(Boolean);
          return {
            ok: true,
            data: access
              ? await fetchGlmCodingQuota(
                  access,
                  base === 'https://open.bigmodel.cn/api/coding/paas/v4' ? 'china' : 'international'
                )
              : { status: 'unknown', observedAt: Date.now(), windows: [] },
          };
        }
        if (
          saved.auth_type !== 'oauth' &&
          !saved.is_full_url &&
          ['https://api.minimaxi.com/v1', 'https://api.minimax.io/v1'].includes(base ?? '')
        ) {
          const access = saved.api_key
            ?.split(/[,\n]/u)
            .map((k) => k.trim())
            .find(Boolean);
          return {
            ok: true,
            data: access
              ? await fetchMiniMaxPlanQuota(access, base === 'https://api.minimaxi.com/v1' ? 'china' : 'international')
              : { status: 'unknown', observedAt: Date.now(), windows: [] },
          };
        }
        if (saved.auth_type !== 'oauth')
          return { ok: true, data: { status: 'unsupported', observedAt: Date.now(), windows: [] } };
        await requireProvider(raw, actor);
        assertActor(actor);
        if (saved.platform === 'glm-coding')
          return { ok: true, data: await fetchGlmCodingQuota(await readOAuthAccess(), 'international') };
        if (saved.platform === 'grok-cli') return { ok: true, data: await fetchGrokCliQuota(await readOAuthAccess()) };
        if (saved.platform === 'github-copilot') {
          if (isCopilotSdkAccountId(saved.id)) {
            const client = await requireProvider(raw, actor);
            const binding = await client.storedSdkBinding?.();
            assertActor(actor);
            return {
              ok: true,
              data: binding
                ? await fetchCopilotQuota(binding)
                : { status: 'unknown', observedAt: Date.now(), windows: [] },
            };
          }
          return { ok: true, data: await fetchCopilotQuota(await readOAuthAccess()) };
        }
        if (
          saved.platform !== 'codex' ||
          saved.base_url?.replace(/\/+$/u, '') !== 'https://chatgpt.com/backend-api/codex/responses' ||
          !/^openai-oauth(?::[a-zA-Z0-9-]{1,64})?$/u.test(raw.providerId) ||
          process.env.TOMNY_OPENAI_QUOTA_ENABLED !== '1'
        ) {
          return { ok: true, data: { status: 'unsupported', observedAt: Date.now(), windows: [] } };
        }
        return { ok: true, data: await fetchCodexAccountQuota(await readOAuthAccess()) };
      })();
      assertActor(actor);
      return result;
    } catch (error) {
      return errorResult(error);
    }
  });
  return () => {
    for (const attempt of attempts.values()) attempt.controller.abort(new Error('PROVIDER_OAUTH_CANCELLED'));
    providerOAuthChannels.cancel.provider(undefined);
    providerOAuthChannels.configuration.provider(undefined);
    providerOAuthChannels.saveClientConfig.provider(undefined);
    providerOAuthChannels.clearClientConfig.provider(undefined);
    providerOAuthChannels.quota.provider(undefined);
    providerOAuthChannels.begin.provider(undefined);
    providerOAuthChannels.status.provider(undefined);
    providerOAuthChannels.disconnect.provider(undefined);
  };
};

type ProviderOAuthBridgeResult<T> = { ok: true; data: T } | { ok: false; error: string };
