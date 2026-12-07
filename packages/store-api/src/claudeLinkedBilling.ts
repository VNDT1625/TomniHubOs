/**
 * Server-only Claude Platform linked-billing protocol (beta).
 * Not a Claude Pro/Max or Claude Code subscription proxy.
 * The host must supply a registered app, workload identity, authorized
 * profile mapping and durable storage. Never ship this service or its
 * workload assertion to the desktop renderer.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const ISSUER = 'https://identity.anthropic.com/users';
const AUTH = 'https://auth.claude.com';
const MAX_BYTES = 128 * 1024;
const bounded = (v: unknown, n = 16384): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= n && !/\p{Cc}/u.test(v);
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const equal = (a: string, b: string) => {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
export type ClaudeBillingAttempt = Readonly<{
  owner: string;
  profileId: string;
  state: string;
  verifier: string;
  expiresAt: number;
}>;
export type ClaudeBillingConnection = Readonly<{
  profileId: string;
  connectionId: string;
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
  refreshExpiresAt?: number;
}>;
type LockedConnection = Readonly<{
  current: ClaudeBillingConnection | undefined;
  /** Commit durably before resolving, even if a later step fails; do not roll back the consumed-token marker. */
  save(value: ClaudeBillingConnection): Promise<void>;
  remove(): Promise<void>;
}>;
export type ClaudeBillingStore = Readonly<{
  putAttempt(attempt: ClaudeBillingAttempt): Promise<void>;
  /** Atomically consume once, only for the authenticated owner. */
  consumeAttempt(owner: string, state: string): Promise<ClaudeBillingAttempt | undefined>;
  /** Cross-replica lock keyed by customer/profile, including refresh and persistence. */
  withConnection<T>(owner: string, profileId: string, operation: (slot: LockedConnection) => Promise<T>): Promise<T>;
}>;
export type ClaudeBillingConfig = Readonly<{
  clientId: string;
  redirectUri: string;
  /** Obtain a fresh assertion from the server workload's registered IdP. */
  assertion: () => Promise<string>;
  /** Resolve a profile that the authenticated caller is allowed to link/bill. */
  resolveProfile: (owner: string) => Promise<string>;
  store: ClaudeBillingStore;
  now?: () => number;
  fetchImpl?: typeof fetch;
}>;
export const createClaudeLinkedBillingService = (config: ClaudeBillingConfig) => {
  const redirect = new URL(config.redirectUri);
  if (
    !/^clid_[A-Za-z0-9]+$/u.test(config.clientId) ||
    redirect.protocol !== 'https:' ||
    redirect.username ||
    redirect.password ||
    redirect.hash ||
    redirect.search
  )
    throw new Error('CLAUDE_BILLING_CONFIG_INVALID');
  const now = config.now ?? Date.now,
    request = config.fetchImpl ?? fetch;
  const profile = async (owner: string) => {
    if (!bounded(owner, 200)) throw new Error('CLAUDE_BILLING_OWNER_REQUIRED');
    const value = await config.resolveProfile(owner);
    if (!/^uprof_[A-Za-z0-9]+$/u.test(value)) throw new Error('CLAUDE_BILLING_PROFILE_REQUIRED');
    return value;
  };
  const post = async (path: '/v1/oauth/par' | '/v1/oauth/token' | '/v1/oauth/revoke', body: Record<string, string>) => {
    const assertion = await config.assertion();
    if (!bounded(assertion, 32768) || assertion.split('.').length !== 3)
      throw new Error('CLAUDE_BILLING_ASSERTION_INVALID');
    let response: Response;
    try {
      response = await request(AUTH + path, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...body,
          client_id: config.clientId,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: assertion,
        }),
      });
    } catch {
      throw new Error('CLAUDE_BILLING_NETWORK_FAILED');
    }
    if (!response.ok)
      throw new Error(
        response.status === 400 || response.status === 401 || response.status === 403
          ? 'CLAUDE_BILLING_REAUTH_REQUIRED'
          : 'CLAUDE_BILLING_PROVIDER_FAILED'
      );
    const reader = response.body?.getReader();
    if (!reader) throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > MAX_BYTES) {
          await reader.cancel();
          throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
        }
        chunks.push(part.value);
      }
    } finally {
      reader.releaseLock();
    }
    try {
      return record(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch {
      throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
    }
  };
  const parse = (
    raw: Record<string, unknown>,
    profileId: string,
    prior?: ClaudeBillingConnection
  ): ClaudeBillingConnection => {
    const connectionId = raw.connection_id ?? prior?.connectionId;
    if (
      !bounded(connectionId, 200) ||
      !/^ocon_[A-Za-z0-9]+$/u.test(connectionId) ||
      (prior && connectionId !== prior.connectionId) ||
      !bounded(raw.access_token) ||
      String(raw.token_type).toLowerCase() !== 'bearer' ||
      raw.scope !== 'workspace:inference' ||
      typeof raw.expires_in !== 'number' ||
      !Number.isSafeInteger(raw.expires_in) ||
      raw.expires_in <= 0 ||
      raw.expires_in > 3600
    )
      throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
    const refresh = raw.refresh_token,
      lifetime = raw.refresh_token_expires_in;
    if (
      !bounded(refresh) ||
      typeof lifetime !== 'number' ||
      !Number.isSafeInteger(lifetime) ||
      lifetime <= 0 ||
      lifetime > 366 * 86400
    )
      throw new Error('CLAUDE_BILLING_REFRESH_REQUIRED');
    if (prior?.refreshToken === refresh) throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
    const time = now();
    return {
      profileId,
      connectionId,
      accessToken: raw.access_token,
      expiresAt: time + raw.expires_in * 1000,
      refreshToken: refresh,
      refreshExpiresAt: Math.min(time + lifetime * 1000, prior?.refreshExpiresAt ?? Infinity),
    };
  };
  return {
    async begin(owner: string) {
      const profileId = await profile(owner);
      await config.store.withConnection(owner, profileId, async (slot) => {
        if (slot.current) throw new Error('CLAUDE_BILLING_DISCONNECT_REQUIRED');
      });
      const state = randomBytes(32).toString('base64url'),
        verifier = randomBytes(48).toString('base64url');
      const pushed = await post('/v1/oauth/par', {
        response_type: 'code',
        redirect_uri: redirect.href,
        scope: 'billing:attribution offline_access',
        connection_type: 'organization_shared',
        connection_auth_target: 'platform',
        user_profile_id: profileId,
        state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      });
      if (
        !bounded(pushed.request_uri, 2048) ||
        typeof pushed.expires_in !== 'number' ||
        !Number.isSafeInteger(pushed.expires_in) ||
        pushed.expires_in <= 0 ||
        pushed.expires_in > 600
      )
        throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
      await config.store.putAttempt({ owner, profileId, state, verifier, expiresAt: now() + pushed.expires_in * 1000 });
      const url = new URL('/oauth/authorize', AUTH);
      url.search = new URLSearchParams({ client_id: config.clientId, request_uri: pushed.request_uri }).toString();
      return { authorizationUrl: url.href };
    },
    async complete(owner: string, callback: string) {
      const expectedProfile = await profile(owner),
        url = new URL(callback);
      if (
        url.origin !== redirect.origin ||
        url.pathname !== redirect.pathname ||
        url.hash ||
        url.username ||
        url.password
      )
        throw new Error('CLAUDE_BILLING_CALLBACK_INVALID');
      for (const name of ['state', 'iss', 'code', 'error'])
        if (url.searchParams.getAll(name).length > 1) throw new Error('CLAUDE_BILLING_CALLBACK_INVALID');
      const state = url.searchParams.get('state'),
        code = url.searchParams.get('code');
      if (!bounded(state, 128) || url.searchParams.get('iss') !== ISSUER)
        throw new Error('CLAUDE_BILLING_CALLBACK_INVALID');
      const attempt = await config.store.consumeAttempt(owner, state);
      if (
        !attempt ||
        attempt.owner !== owner ||
        attempt.profileId !== expectedProfile ||
        !equal(attempt.state, state) ||
        attempt.expiresAt <= now()
      )
        throw new Error('CLAUDE_BILLING_CALLBACK_INVALID');
      if (url.searchParams.has('error') || !bounded(code, 4096)) throw new Error('CLAUDE_BILLING_AUTH_DENIED');
      return config.store.withConnection(owner, expectedProfile, async (slot) => {
        if (slot.current) throw new Error('CLAUDE_BILLING_DISCONNECT_REQUIRED');
        const result = parse(
          await post('/v1/oauth/token', {
            grant_type: 'authorization_code',
            code,
            code_verifier: attempt.verifier,
            redirect_uri: redirect.href,
          }),
          expectedProfile
        );
        await slot.save(result);
        return { linked: true, connectionId: result.connectionId };
      });
    },
    async status(owner: string) {
      const profileId = await profile(owner);
      return config.store.withConnection(owner, profileId, async (slot) => {
        const current = slot.current;
        if (!current || current.profileId !== profileId) return { status: 'missing' } as const;
        if (current.expiresAt > now() + 60000) return { status: 'active' } as const;
        if (current.refreshToken && current.refreshExpiresAt && current.refreshExpiresAt > now())
          return { status: 'refreshable' } as const;
        return { status: 'reauth_required' } as const;
      });
    },
    /** Only a trusted inference service may call this; never return tokens from a public route. */
    async getAccessToken(owner: string) {
      const profileId = await profile(owner);
      return config.store.withConnection(owner, profileId, async (slot) => {
        const old = slot.current;
        if (!old || old.profileId !== profileId) throw new Error('CLAUDE_BILLING_REAUTH_REQUIRED');
        if (old.expiresAt > now() + 60000) return old.accessToken;
        if (!old.refreshToken || !old.refreshExpiresAt || old.refreshExpiresAt <= now())
          throw new Error('CLAUDE_BILLING_REAUTH_REQUIRED');
        // Persist the consumed state before sending the rotating refresh token.
        // If the response is lost or saving fails, force re-link; never retry a
        // possibly consumed refresh token after the provider's replay window.
        await slot.save({ ...old, refreshToken: undefined, refreshExpiresAt: undefined, expiresAt: 1 });
        const next = parse(
          await post('/v1/oauth/token', { grant_type: 'refresh_token', refresh_token: old.refreshToken }),
          profileId,
          old
        );
        await slot.save(next);
        return next.accessToken;
      });
    },
    async disconnect(owner: string) {
      const profileId = await profile(owner);
      return config.store.withConnection(owner, profileId, async (slot) => {
        const old = slot.current;
        if (!old || old.profileId !== profileId) return { remoteRevoked: false };
        const response = await post('/v1/oauth/revoke', { connection_id: old.connectionId });
        if (
          !Array.isArray(response.revoked_connection_ids) ||
          !response.revoked_connection_ids.every((id) => bounded(id, 200))
        )
          throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
        const remoteRevoked = response.revoked_connection_ids.includes(old.connectionId);
        // The provider returns [] for already-ended/unknown connections.
        await slot.remove();
        return { remoteRevoked };
      });
    },
  };
};
