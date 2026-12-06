import { setTimeout as sleep } from 'node:timers/promises';
import { createHash, randomBytes } from 'node:crypto';
import type { ProviderOAuthClient, ProviderOAuthTokenSet, ProviderOAuthVault } from './providerOAuthClient';

export type DeviceOAuthDescriptor = Readonly<{
  providerId: string;
  clientId: string;
  scope: string;
  requiredScopes?: readonly string[];
  deviceEndpoint: string;
  tokenEndpoint: string;
  verificationOrigin: string;
  inferenceKeyEndpoint?: string;
  /** Mint a distinct model key only on user-authorized login. */
  mintAtLogin?: Readonly<{ endpoint: string; body: Readonly<Record<string, boolean | string | number>> }>;
  apiVersion?: string;
  fallbackVerificationUri?: string;
  /** Provider-approved OAuth variant, not a client identity override. */
  variant?: 'standard' | 'minimax';
  audience?: string;
  verificationOrigins?: readonly string[];
  /** Only used where the provider explicitly defines a default lifetime. */
  defaultTokenLifetimeSeconds?: number;
  /** Only for providers that explicitly issue non-expiring OAuth credentials. */
  allowNonExpiring?: boolean;
  /** Main-owned provider identity validation before a credential is persisted. */
  validateIdentity?: (access: string, signal?: AbortSignal) => Promise<string>;
}>;
export type DeviceOAuthInteraction = Readonly<{
  present(input: { url: string; code: string }): Promise<void>;
  actorId(): string;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
}>;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown, max = 16384): string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && !/\p{Cc}/u.test(v) ? v : '';
const integer = (v: unknown, fallback: number, max: number) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? Math.min(v, max) : fallback;

/** Device-code flow for provider-approved applications. No IDE credential imports. */
export const createProviderDeviceOAuthClient = (
  d: DeviceOAuthDescriptor,
  vault: ProviderOAuthVault,
  interaction: DeviceOAuthInteraction
): ProviderOAuthClient => {
  const now = interaction.now ?? Date.now;
  const request = interaction.fetch ?? fetch;
  const pause = interaction.sleep ?? sleep;
  const verificationOrigin = new URL(d.verificationOrigin);
  const allowedVerificationOrigins = [verificationOrigin.origin, ...(d.verificationOrigins ?? [])].map((v) => {
    const url = new URL(v);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.pathname !== '/' || url.search)
      throw new Error('PROVIDER_OAUTH_INVALID_DESCRIPTOR');
    return url.origin;
  });
  const endpoints = [d.deviceEndpoint, d.tokenEndpoint, ...(d.inferenceKeyEndpoint ? [d.inferenceKeyEndpoint] : [])];
  if (d.mintAtLogin) {
    const mint = new URL(d.mintAtLogin.endpoint);
    if (mint.protocol !== 'https:' || mint.username || mint.password || mint.hash || mint.search)
      throw new Error('PROVIDER_OAUTH_INVALID_DESCRIPTOR');
  }
  if (
    !str(d.clientId, 512) ||
    verificationOrigin.protocol !== 'https:' ||
    endpoints.some((v) => {
      const u = new URL(v);
      return u.protocol !== 'https:' || u.username || u.password || u.hash || u.origin !== verificationOrigin.origin;
    })
  )
    throw new Error('PROVIDER_OAUTH_INVALID_DESCRIPTOR');
  let busy = false;
  let refreshInFlight: { actor: string; promise: Promise<ProviderOAuthTokenSet> } | undefined;
  const ensureActor = (actor: string) => {
    if (!actor || interaction.actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const post = async (
    endpoint: string,
    values: Readonly<Record<string, string | number | boolean>>,
    bearer?: string,
    signal?: AbortSignal
  ) => {
    const response = await request(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        ...(d.apiVersion ? { 'x-api-version': d.apiVersion } : {}),
        'Content-Type': bearer ? 'application/json' : 'application/x-www-form-urlencoded',
        ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
      },
      body: bearer
        ? JSON.stringify(values)
        : new URLSearchParams(Object.entries(values).map(([k, v]) => [k, String(v)])),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    });
    const body = await response.text();
    if (body.length > 131072) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    let data: Record<string, unknown>;
    try {
      data = obj(JSON.parse(body));
    } catch {
      throw new Error('PROVIDER_OAUTH_NETWORK_FAILED');
    }
    return { ok: response.ok, status: response.status, data };
  };
  const parse = (data: Record<string, unknown>, prior?: ProviderOAuthTokenSet): ProviderOAuthTokenSet => {
    const access = str(data.access_token);
    const expiry = integer(data.expires_in, d.defaultTokenLifetimeSeconds ?? 0, 30 * 86400);
    if (!access || (!expiry && !(d.allowNonExpiring && data.expires_in === undefined)))
      throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    const scope = str(data.scope, 2048) || prior?.scope || (d.requiredScopes?.length ? '' : d.scope);
    if (d.requiredScopes?.some((required) => !scope.split(/\s+/u).includes(required)))
      throw new Error('PROVIDER_OAUTH_PERMISSION_REQUIRED');
    const refresh = str(data.refresh_token) || prior?.refreshToken;
    return {
      providerId: d.providerId,
      accessToken: access,
      expiresAt: expiry ? now() + expiry * 1000 : Number.MAX_SAFE_INTEGER,
      scope,
      ...(prior?.accountId ? { accountId: prior.accountId } : {}),
      ...(refresh ? { refreshToken: refresh } : {}),
    };
  };
  const getLive = async (): Promise<ProviderOAuthTokenSet> => {
    const actor = interaction.actorId();
    const current = await vault.load(d.providerId);
    ensureActor(actor);
    if (!current) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    if (d.requiredScopes?.some((required) => !current.scope.split(/\s+/u).includes(required)))
      throw new Error('PROVIDER_OAUTH_PERMISSION_REQUIRED');
    if (current.expiresAt > now() + 30000) return current;
    if (!current.refreshToken) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    if (refreshInFlight) {
      if (refreshInFlight.actor !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      return refreshInFlight.promise;
    }
    const promise = (async () => {
      const result = await post(d.tokenEndpoint, {
        grant_type: 'refresh_token',
        client_id: d.clientId,
        refresh_token: current.refreshToken!,
      });
      ensureActor(actor);
      if (!result.ok) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
      let next = parse(result.data, current);
      if (d.validateIdentity) {
        const accountId = await d.validateIdentity(next.accessToken);
        ensureActor(actor);
        if (current.accountId && current.accountId !== accountId) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        next = { ...next, accountId };
      }
      await vault.save(next);
      ensureActor(actor);
      return next;
    })();
    refreshInFlight = { actor, promise };
    try {
      return await promise;
    } finally {
      if (refreshInFlight?.promise === promise) refreshInFlight = undefined;
    }
  };
  return {
    async beginAuthorization(signal?: AbortSignal) {
      signal?.throwIfAborted();
      if (busy || refreshInFlight) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      try {
        const actor = interaction.actorId();
        const previous = await vault.load(d.providerId);
        ensureActor(actor);
        signal?.throwIfAborted();
        const verifier = d.variant === 'minimax' ? randomBytes(48).toString('base64url') : undefined;
        const initiated = await post(
          d.deviceEndpoint,
          {
            client_id: d.clientId,
            ...(d.scope ? { scope: d.scope } : {}),
            ...(d.audience ? { audience: d.audience } : {}),
            ...(verifier
              ? {
                  code_challenge: createHash('sha256').update(verifier).digest('base64url'),
                  code_challenge_method: 'S256',
                }
              : {}),
          },
          undefined,
          signal
        );
        signal?.throwIfAborted();
        const deviceCode = str(initiated.data.device_code, 4096),
          userCode = str(initiated.data.user_code, 128);
        const pollByUser = d.variant === 'minimax' && !deviceCode;
        const code = pollByUser ? userCode : deviceCode;
        const uri =
          str(initiated.data.verification_uri_complete, 4096) ||
          str(initiated.data.verification_uri, 4096) ||
          (d.variant === 'minimax' ? str(initiated.data.verification_url, 4096) : '') ||
          d.fallbackVerificationUri ||
          '';
        if (!initiated.ok || !code || !userCode || !uri) throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        const url = new URL(uri);
        if (!allowedVerificationOrigins.includes(url.origin) || url.username || url.password || url.hash)
          throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        const rawInterval = initiated.data.interval;
        let interval =
          integer(
            pollByUser && typeof rawInterval === 'number' && rawInterval >= 60
              ? Math.ceil(rawInterval / 1000)
              : rawInterval,
            5,
            60
          ) * 1000;
        const alternateExpiry =
          d.variant === 'minimax' && typeof initiated.data.expired_in === 'number'
            ? initiated.data.expired_in
            : undefined;
        const expiry =
          alternateExpiry !== undefined && alternateExpiry >= 1e12
            ? Math.floor((alternateExpiry - now()) / 1000)
            : alternateExpiry;
        const lifetime = initiated.data.expires_in ?? expiry;
        if (typeof lifetime === 'number' && lifetime <= 0) throw new Error('PROVIDER_OAUTH_TIMEOUT');
        const deadline = now() + integer(lifetime, d.variant === 'minimax' ? 600 : 300, 900) * 1000;
        ensureActor(actor);
        signal?.throwIfAborted();
        await interaction.present({ url: url.href, code: userCode });
        signal?.throwIfAborted();
        while (now() < deadline) {
          await (signal && !interaction.sleep ? sleep(interval, undefined, { signal }) : pause(interval));
          signal?.throwIfAborted();
          ensureActor(actor);
          if (now() >= deadline) break;
          const result = await post(
            d.tokenEndpoint,
            {
              client_id: d.clientId,
              [pollByUser ? 'user_code' : 'device_code']: code,
              grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
              ...(verifier ? { code_verifier: verifier } : {}),
            },
            undefined,
            signal
          );
          signal?.throwIfAborted();
          ensureActor(actor);
          const providerState = d.variant === 'minimax' ? result.data.status : undefined;
          if (result.data.error === 'authorization_pending' || providerState === 'pending') continue;
          if (result.data.error === 'slow_down' || providerState === 'slow_down' || result.status === 429) {
            interval = Math.min(60000, interval + 5000);
            continue;
          }
          if (
            !result.ok ||
            result.data.error ||
            (providerState && !['approved', 'success', 'authorized'].includes(String(providerState)))
          )
            throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
          let tokens: ProviderOAuthTokenSet;
          if (d.mintAtLogin) {
            const access = str(result.data.access_token);
            if (!access) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
            const minted = await post(d.mintAtLogin.endpoint, d.mintAtLogin.body, access, signal);
            ensureActor(actor);
            if (!minted.ok || minted.data.is_subs_active === false || minted.data.require_payment)
              throw new Error('PROVIDER_OAUTH_SUBSCRIPTION_REQUIRED');
            const key = str(minted.data.api_key);
            if (!key) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
            tokens = {
              providerId: d.providerId,
              accessToken: key,
              expiresAt: Number.MAX_SAFE_INTEGER,
              scope: 'inference:key',
            };
          } else tokens = parse(result.data);
          if (d.validateIdentity) {
            const accountId = await d.validateIdentity(tokens.accessToken, signal);
            if (previous?.accountId && previous.accountId !== accountId)
              throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
            tokens = { ...tokens, accountId };
          }
          ensureActor(actor);
          signal?.throwIfAborted();
          await vault.save(tokens);
          ensureActor(actor);
          return tokens;
        }
        throw new Error('PROVIDER_OAUTH_TIMEOUT');
      } finally {
        busy = false;
      }
    },
    async getAccessToken() {
      const actor = interaction.actorId();
      const tokens = await getLive();
      ensureActor(actor);
      if (!d.inferenceKeyEndpoint) return tokens.accessToken;
      // The inference credential is minted on demand, never substituted with an account token.
      const result = await post(d.inferenceKeyEndpoint, { min_ttl_seconds: 7200 }, tokens.accessToken);
      ensureActor(actor);
      const key = str(result.data.api_key);
      if (!result.ok || !key) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
      return key;
    },
    async status() {
      const actor = interaction.actorId();
      const current = await vault.load(d.providerId);
      ensureActor(actor);
      if (!current) return 'missing';
      if (d.requiredScopes?.some((required) => !current.scope.split(/\s+/u).includes(required)))
        return 'permission_required';
      if (current.expiresAt > now()) return 'active';
      if (!current.refreshToken) return 'expired';
      try {
        await getLive();
        ensureActor(actor);
        return 'active';
      } catch {
        return 'expired';
      }
    },
    async disconnect() {
      if (busy || refreshInFlight) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      const actor = interaction.actorId();
      ensureActor(actor);
      await vault.remove(d.providerId);
      ensureActor(actor);
      return { remoteRevoked: false };
    },
  };
};
