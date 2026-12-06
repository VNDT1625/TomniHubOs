import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  ProviderOAuthClient,
  ProviderOAuthTokenSet,
  ProviderOAuthTransport,
  ProviderOAuthVault,
} from './providerOAuthClient';

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const AUTHORIZE = ISSUER + '/api/accounts/authorize';
const TOKEN = ISSUER + '/api/accounts/oauth/token';
const REVOKE = ISSUER + '/api/accounts/oauth/revoke';
const JWKS = ISSUER + '/.well-known/jwks.json';
const REDIRECT = 'http://127.0.0.1:1459/auth/callback';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const bounded = (v: unknown, n = 16384): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= n && !/\p{Cc}/u.test(v);
const MAX_ID_TOKEN_CHARS = 64 * 1024;
function requireIdentityToken(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value.length) throw new Error('CHATGPT_ID_TOKEN_MISSING');
  if (value.length > MAX_ID_TOKEN_CHARS) throw new Error('CHATGPT_ID_TOKEN_TOO_LARGE');
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u.test(value)) throw new Error('CHATGPT_ID_TOKEN_FORMAT_INVALID');
  }
const validClient = (v: unknown): v is string => bounded(v, 512) && /^oaiapp_[A-Za-z0-9_-]+$/u.test(v);
const hasPlan = (scope: string) =>
  scope.split(/\s+/u).includes('chatgpt.tokens.use.direct') && scope.split(/\s+/u).includes('resource.invoke');
export const getChatGPTAgentHostId = async (root: string): Promise<string> => {
  const file = path.join(root, 'chatgpt-host-id');
  await mkdir(root, { recursive: true });
  try {
    await writeFile(file, 'urn:uuid:' + randomUUID(), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  const id = (await readFile(file, 'utf8')).trim();
  if (!/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id))
    throw new Error('CHATGPT_HOST_ID_INVALID');
  return id;
};
export const validateChatGPTIdentity = async (
  token: string,
  clientId: string,
  nonce: string,
  request: typeof fetch,
  now: number,
  signal?: AbortSignal
) => {
      requireIdentityToken(token);
  const parts = token.split('.');
  let header: Record<string, unknown>, claims: Record<string, unknown>;
  try {
    header = object(JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')));
    claims = object(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')));
  } catch {
        throw new Error('CHATGPT_ID_TOKEN_FORMAT_INVALID');
  }
  // OIDC allows a single audience string or an array of audience strings.
  const aud = typeof claims.aud === 'string' ? [claims.aud] : claims.aud;
  if (
    !Array.isArray(aud) ||
    !aud.every((v) => typeof v === 'string') ||
    !aud.includes(clientId) ||
    (aud.length > 1 && claims.azp !== clientId) ||
    (claims.azp !== undefined && claims.azp !== clientId)
  )
    throw new Error('CHATGPT_ID_TOKEN_AUDIENCE_INVALID');
  const seconds = now / 1000;
  if (
    header.alg !== 'RS256' ||
    !bounded(header.kid, 512) ||
    claims.iss !== ISSUER ||
    typeof claims.exp !== 'number' ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= seconds - 5 ||
    typeof claims.iat !== 'number' ||
    !Number.isFinite(claims.iat) ||
    claims.iat > seconds + 5 ||
    (claims.nbf !== undefined &&
      (typeof claims.nbf !== 'number' || !Number.isFinite(claims.nbf) || claims.nbf > seconds + 5)) ||
    !bounded(claims.sub, 512)
  )
    throw new Error('CHATGPT_ID_TOKEN_CLAIMS_INVALID');
  if (claims.nonce !== nonce) throw new Error('CHATGPT_ID_TOKEN_NONCE_INVALID');
  let data: Record<string, unknown>;
  try {
    const response = await request(JWKS, {
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('JWKS_UNAVAILABLE');
    data = object(await response.json());
  } catch {
    signal?.throwIfAborted();
    throw new Error('CHATGPT_ID_TOKEN_KEYS_UNAVAILABLE');
  }
  const keys = Array.isArray(data.keys) ? data.keys.map(object) : [];
  const key = keys.find(
    (k) => k.kid === header.kid && k.kty === 'RSA' && (!k.alg || k.alg === 'RS256') && (!k.use || k.use === 'sig')
  );
  if (
    !key ||
    !verify(
      'RSA-SHA256',
      Buffer.from(parts[0] + '.' + parts[1]),
      createPublicKey({ key: key as import('node:crypto').JsonWebKey, format: 'jwk' }),
      Buffer.from(parts[2], 'base64url')
    )
  )
    throw new Error('CHATGPT_ID_TOKEN_SIGNATURE_INVALID');
  return { subject: claims.sub, ...(bounded(claims.email, 512) ? { email: claims.email } : {}) };
};
export const createChatGPTOAuthClient = (
  providerId: string,
  vault: ProviderOAuthVault,
  transport: ProviderOAuthTransport,
  host: () => Promise<string>,
  actorId: () => string
): ProviderOAuthClient => {
  const request = transport.fetch ?? fetch;
  const now = transport.now ?? Date.now;
  const random = transport.random ?? randomBytes;
  let busy = false;
  let refreshing: Promise<ProviderOAuthTokenSet> | undefined;
  let refreshActor: string | undefined;
  const assertActor = (a: string) => {
    if (!a || actorId() !== a) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const post = async (url: string, values: Record<string, string>, signal?: AbortSignal) => {
    const result = await request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(values),
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    });
    return result;
  };
  const parse = async (
    result: Response,
    registration: NonNullable<ProviderOAuthTokenSet['registration']>,
    old?: ProviderOAuthTokenSet
  ): Promise<ProviderOAuthTokenSet> => {
    if (!result.ok)
      throw new Error(
        result.status === 400 || result.status === 401
          ? 'PROVIDER_OAUTH_REAUTH_REQUIRED'
          : 'PROVIDER_OAUTH_NETWORK_FAILED'
      );
    const raw = await result.text();
    if (raw.length > 131072) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    const data = object(JSON.parse(raw));
    if (
      !bounded(data.access_token) ||
      String(data.token_type).toLowerCase() !== 'bearer' ||
      typeof data.expires_in !== 'number' ||
      !Number.isSafeInteger(data.expires_in) ||
      data.expires_in <= 0 ||
      data.expires_in > 86400 * 30
    )
      throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    const scope = bounded(data.scope, 2048) ? data.scope : (old?.scope ?? '');
    const refresh = bounded(data.refresh_token) ? data.refresh_token : old?.refreshToken;
    return {
      providerId,
      accessToken: data.access_token,
      expiresAt: now() + data.expires_in * 1000,
      scope,
      ...(refresh ? { refreshToken: refresh } : {}),
      accountId: registration.subject,
      registration,
    };
  };
  const load = async (a: string) => {
    const record = await vault.load(providerId);
    assertActor(a);
    return record;
  };
  const clearSession = async (a: string, reg: NonNullable<ProviderOAuthTokenSet['registration']>) => {
    const { idToken: _idToken, ...registration } = reg;
    assertActor(a);
    await vault.save({
      providerId,
      accessToken: '',
      scope: '',
      expiresAt: 1,
      registration: { ...registration, signedOut: true },
    });
    assertActor(a);
  };
  const refresh = async (a: string, old: ProviderOAuthTokenSet) => {
    if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
    const reg = old.registration;
    if (!reg || reg.signedOut || !old.refreshToken || !validClient(reg.clientId) || !hasPlan(old.scope))
      throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    if (refreshing) {
      if (refreshActor !== a) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      return refreshing;
    }
    refreshActor = a;
    refreshing = (async () => {
      const result = await post(TOKEN, {
        grant_type: 'refresh_token',
        client_id: reg.clientId,
        refresh_token: old.refreshToken!,
        resource: RESOURCE,
      });
      if (result.status === 400 || result.status === 401) {
        await clearSession(a, reg);
        throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
      }
      const next = await parse(result, reg, old);
      assertActor(a);
      await vault.save(next);
      assertActor(a);
      return next;
    })();
    try {
      return await refreshing;
    } finally {
      refreshing = undefined;
      refreshActor = undefined;
    }
  };
  return {
    async beginAuthorization(signal) {
      signal?.throwIfAborted();
      if (busy || refreshing) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      const controller = new AbortController();
      const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      try {
        const a = actorId(),
          prior = await load(a),
          reg = prior?.registration;
        const hostId = await host();
        if (reg && (!validClient(reg.clientId) || reg.hostId !== hostId))
          throw new Error('CHATGPT_REGISTRATION_INVALID');
        const state = random(32).toString('base64url'),
          nonce = random(32).toString('base64url'),
          verifier = random(48).toString('base64url');
        const url = new URL(AUTHORIZE);
        const params = {
          client_id: reg?.clientId ?? 'dynamic_agent_client',
          ext_agent_host_id: hostId,
          ...(!reg ? { agent_name_hint: 'Tomny' } : {}),
          ...(reg?.idToken ? { id_token_hint: reg.idToken } : {}),
          ...(reg?.email ? { login_hint: reg.email } : {}),
          response_type: 'code',
          redirect_uri: REDIRECT,
          scope: SCOPES,
          resource: RESOURCE,
          state,
          nonce,
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        };
        for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
        let listening!: () => void;
        const ready = new Promise<void>((resolve) => {
          listening = resolve;
        });
        const callback = transport.waitForCallback({
          redirectUri: REDIRECT,
          state,
          signal: combined,
          includeClientId: true,
          onListening: listening,
        });
        void callback.catch((): undefined => undefined);
        await Promise.race([ready, callback.then((): undefined => undefined)]);
        combined.throwIfAborted();
        try {
          await transport.openExternal(url.href);
        } catch (e) {
          controller.abort();
          await callback.catch((): undefined => undefined);
          throw e;
        }
        const cb = await callback;
        combined.throwIfAborted();
        assertActor(a);
        const clientId = reg?.clientId ?? cb.clientId;
        if (
          cb.state !== state ||
          !bounded(cb.code, 4096) ||
          !validClient(clientId) ||
          (cb.clientId && cb.clientId !== clientId)
        )
          throw new Error('CHATGPT_REGISTRATION_INVALID');
        const response = await post(
          TOKEN,
          {
            grant_type: 'authorization_code',
            client_id: clientId,
            code: cb.code,
            code_verifier: verifier,
            redirect_uri: REDIRECT,
            resource: RESOURCE,
          },
          combined
        );
        if (!response.ok)
          throw new Error(
            response.status === 400 || response.status === 401 || response.status === 403
              ? 'CHATGPT_TOKEN_EXCHANGE_DENIED'
              : 'CHATGPT_TOKEN_EXCHANGE_FAILED'
          );
                let data:Record<string,unknown>;
        try {
          const raw = await response.text();
          if (raw.length > 131072) throw new Error('CHATGPT_TOKEN_RESPONSE_INVALID');
          data = object(JSON.parse(raw));
        } catch {
          combined.throwIfAborted();
          throw new Error('CHATGPT_TOKEN_RESPONSE_INVALID');
        }
        requireIdentityToken(data.id_token);
        const identity = await validateChatGPTIdentity(data.id_token, clientId, nonce, request, now(), combined);
        if (reg && reg.subject !== identity.subject) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        const next = await parse(new Response(JSON.stringify(data)), {
          clientId,
          hostId,
          ...identity,
          idToken: data.id_token,
        });
        combined.throwIfAborted();
        assertActor(a);
        try {
          await vault.save(next);
        } catch (error) {
          assertActor(a);
          throw new Error('PROVIDER_OAUTH_VAULT_SAVE_FAILED', { cause: error });
        }
        assertActor(a);
        return next;
      } finally {
        controller.abort();
        busy = false;
      }
    },
    async getAccessToken() {
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      const a = actorId();
      const old = await load(a);
      if (!old?.registration || old.registration.signedOut || !hasPlan(old.scope))
        throw new Error('CHATGPT_PLAN_PERMISSION_REQUIRED');
      const record = old.expiresAt > now() + 60000 ? old : await refresh(a, old);
      assertActor(a);
      if (!hasPlan(record.scope)) throw new Error('CHATGPT_PLAN_PERMISSION_REQUIRED');
      return record.accessToken;
    },
    async status() {
      const a = actorId(),
        record = await load(a);
      if (!record || record.registration?.signedOut) return 'missing';
      if (!hasPlan(record.scope)) return 'permission_required';
      if (record.expiresAt > now()) return 'active';
      if (!record.refreshToken) return 'expired';
      try {
        const next = await refresh(a, record);
        assertActor(a);
        return !hasPlan(next.scope) ? 'permission_required' : next.expiresAt > now() ? 'active' : 'expired';
      } catch (error) {
        assertActor(a);
        return error instanceof Error && error.message === 'PROVIDER_OAUTH_REAUTH_REQUIRED' ? 'revoked' : 'expired';
      }
    },
    async disconnect() {
      if (busy || refreshing) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      try {
        const a = actorId(),
          old = await load(a);
        if (!old?.registration) return { remoteRevoked: false };
        let remoteRevoked = false;
        if (old.refreshToken) {
          try {
            remoteRevoked = (
              await post(REVOKE, {
                token: old.refreshToken,
                token_type_hint: 'refresh_token',
                client_id: old.registration.clientId,
              })
            ).ok;
          } catch {
            /* clear local session even when remote is unavailable */
          }
        }
        await clearSession(a, old.registration);
        return { remoteRevoked };
      } finally {
        busy = false;
      }
    },
  };
};
