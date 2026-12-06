import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type {
  ProviderOAuthClient,
  ProviderOAuthTokenSet,
  ProviderOAuthTransport,
  ProviderOAuthVault,
} from './providerOAuthClient';

/** Conditional integration for a provider-approved Tomny application.
 * Reference: 9Router glm.js polling flow; ZCode's 2026 project-token migration.
 * Never read or copy a long-lived API key, create an upstream key, or claim ZCode's client identity.
 */
export type GlmProjectRegistration = Readonly<{ clientType: string; clientVersion: string; keyName: string }>;
const AUTH = 'https://zcode.z.ai';
const API = 'https://api.z.ai';
const MAX = 128 * 1024;
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const rows = (v: unknown) => (Array.isArray(v) ? v.slice(0, 100).map(record) : []);
const str = (v: unknown, max = 16384): string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && !/\p{Cc}/u.test(v) ? v.trim() : '';
const id = (v: unknown): string =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? String(v) : str(v, 200);
const epoch = (v: unknown): number | undefined => {
  if (typeof v !== 'number' && typeof v !== 'string') return undefined;
  const n = Number(v);
  const t = Number.isFinite(n) ? (n < 1e12 ? n * 1000 : n) : Date.parse(String(v));
  return Number.isSafeInteger(t) && t > 0 ? t : undefined;
};
const expiry = (row: Record<string, unknown>, now: number) => {
  const direct = epoch(row.expiresAt ?? row.expires_at ?? row.expireTime ?? row.expire_time);
  const seconds = Number(row.expires_in ?? row.expiresIn);
  return (
    direct ?? (Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400 ? now + seconds * 1000 : undefined)
  );
};
const validId = (v: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u.test(v);
export const validGlmProjectRegistration = (d: GlmProjectRegistration): boolean =>
  validId(d.clientType) &&
  !['zcode', 'zcode-cli', 'zcode-desktop'].includes(d.clientType.toLowerCase()) &&
  validId(d.clientVersion) &&
  !!str(d.keyName, 128) &&
  !/^zcode(?:-|$)/iu.test(d.keyName);
export const chooseGlmPersonalProject = (value: unknown): { organizationId: string; projectId: string } => {
  const candidates = rows(record(value).organizations)
    .flatMap((org) =>
      rows(org.projects)
        .filter((project) => String(project.projectType ?? '').trim() !== '2')
        .map((project) => ({
          organizationId: id(org.organizationId),
          projectId: id(project.projectId),
          preferred:
            ['default', '默认机构'].includes(str(org.organizationName, 128).toLowerCase()) &&
            ['default', '默认项目'].includes(str(project.projectName, 128).toLowerCase()),
        }))
    )
    .filter((x) => validId(x.organizationId) && validId(x.projectId));
  const defaults = candidates.filter((x) => x.preferred);
  const selected = defaults.length === 1 ? defaults[0] : candidates.length === 1 ? candidates[0] : undefined;
  if (!selected) throw new Error('GLM_PROJECT_SELECTION_REQUIRED');
  return { organizationId: selected.organizationId, projectId: selected.projectId };
};
export const createGlmProjectOAuthClient = (
  providerId: string,
  registration: GlmProjectRegistration,
  vault: ProviderOAuthVault,
  transport: ProviderOAuthTransport,
  actorId: () => string,
  pause: (ms: number, value: undefined, options: { signal: AbortSignal }) => Promise<unknown> = sleep
): ProviderOAuthClient => {
  if (!validGlmProjectRegistration(registration)) throw new Error('PROVIDER_OAUTH_INVALID_DESCRIPTOR');
  const now = transport.now ?? Date.now,
    request = transport.fetch ?? fetch;
  let busy = false,
    generation = 0;
  let cached: { actor: string; accountId: string; generation: number; value: string; expiresAt: number } | undefined;
  let pending: { actor: string; generation: number; promise: Promise<string> } | undefined;
  const assert = (actor: string, g: number) => {
    if (!actor || actorId() !== actor || generation !== g) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const json = async (url: URL, init: RequestInit, signal?: AbortSignal): Promise<unknown> => {
    if (![AUTH, API].includes(url.origin) || url.username || url.password || url.hash)
      throw new Error('PROVIDER_OAUTH_EGRESS_DENIED');
    transport.authorizeEgress?.(url.href);
    let response: Response;
    try {
      response = await request(url, {
        ...init,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
      });
    } catch {
      if (signal?.aborted) signal.throwIfAborted();
      throw new Error('PROVIDER_OAUTH_NETWORK_FAILED');
    }
    if (!response.ok)
      throw new Error(
        response.status === 401 || response.status === 403
          ? 'PROVIDER_OAUTH_REAUTH_REQUIRED'
          : 'PROVIDER_OAUTH_NETWORK_FAILED'
      );
    const reader = response.body?.getReader();
    if (!reader) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > MAX) {
          await reader.cancel();
          throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
        }
        chunks.push(next.value);
      }
    } finally {
      reader.releaseLock();
    }
    let value: unknown;
    try {
      value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    }
    const outer = record(value);
    if (outer.success === false || !(outer.code === undefined || [0, 200, '0', '200'].includes(outer.code as never)))
      throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    return outer.data ?? value;
  };
  const post = (url: URL, body: unknown, access?: string, signal?: AbortSignal) =>
    json(
      url,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(access ? { Authorization: 'Bearer ' + access } : {}),
        },
        body: JSON.stringify(body),
      },
      signal
    );
  const get = (url: URL, access: string, signal?: AbortSignal) =>
    json(url, { method: 'GET', headers: { Accept: 'application/json', Authorization: 'Bearer ' + access } }, signal);
  const mint = async (login: ProviderOAuthTokenSet, actor: string, g: number, signal?: AbortSignal) => {
    const check = () => {
      signal?.throwIfAborted();
      assert(actor, g);
    };
    check();
    const biz = record(await post(new URL('/api/auth/z/login', API), { token: login.accessToken }, undefined, signal));
    const credential = str(biz.access_token ?? biz.accessToken);
    if (!credential) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    check();
    const location = chooseGlmPersonalProject(
      await get(new URL('/api/biz/customer/getCustomerInfo', API), credential, signal)
    );
    const listPath =
      '/api/biz/v1/organization/' +
      encodeURIComponent(location.organizationId) +
      '/projects/' +
      encodeURIComponent(location.projectId) +
      '/api_keys';
    check();
    const keys = rows(await get(new URL(listPath, API), credential, signal)).filter(
      (k) => k.name === registration.keyName
    );
    const keyId = keys.length === 1 ? id(keys[0].apiKey) : '';
    if (!validId(keyId)) throw new Error('GLM_PROJECT_KEY_REQUIRED');
    check();
    const result = record(
      await post(
        new URL(listPath + '/' + encodeURIComponent(keyId) + '/access_tokens', API),
        { clientType: registration.clientType, clientVersion: registration.clientVersion },
        credential,
        signal
      )
    );
    const value = str(result.access_token ?? result.accessToken ?? result.token);
    const until = expiry(result, now());
    if (result.enable === false || !value || !until || until <= now() + 30000 || until > now() + 86400000 * 7)
      throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    check();
    return { actor, accountId: login.accountId!, generation: g, value, expiresAt: Math.min(until, login.expiresAt) };
  };
  const load = async (actor: string, g: number) => {
    const login = await vault.load(providerId);
    assert(actor, g);
    return login;
  };
  return {
    async beginAuthorization(signal) {
      signal?.throwIfAborted();
      if (busy || pending) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      cached = undefined;
      const g = ++generation;
      const deadline = AbortSignal.timeout(600000),
        active = signal ? AbortSignal.any([signal, deadline]) : deadline;
      try {
        const actor = actorId(),
          prior = await load(actor, g);
        const poll = (transport.random ?? randomBytes)(32).toString('hex');
        const init = record(await post(new URL('/api/v1/oauth/cli/init', AUTH), { provider: 'zai' }, poll, active));
        const flow = id(init.flow_id),
          authorize = new URL(str(init.authorize_url, 4096));
        if (
          !validId(flow) ||
          authorize.protocol !== 'https:' ||
          authorize.username ||
          authorize.password ||
          authorize.hash ||
          ![AUTH, 'https://chat.z.ai', 'https://auth.z.ai', 'https://z.ai'].includes(authorize.origin)
        )
          throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        const end = epoch(init.expires_at),
          start = epoch(init.server_time) ?? now();
        if (!end || end <= start) throw new Error('PROVIDER_OAUTH_TIMEOUT');
        const stop = now() + Math.min(end - start, 600000);
        const interval = Number(init.poll_interval_sec);
        const delay =
          Number.isFinite(interval) && interval > 0 ? Math.max(1000, Math.min(30000, interval * 1000)) : 3000;
        active.throwIfAborted();
        assert(actor, g);
        await transport.openExternal(authorize.href);
        while (now() < stop) {
          await pause(delay, undefined, { signal: active });
          active.throwIfAborted();
          assert(actor, g);
          if (now() >= stop) break;
          const data = record(
            await get(new URL('/api/v1/oauth/cli/poll/' + encodeURIComponent(flow), AUTH), poll, active)
          );
          if (data.status === 'pending') continue;
          if (data.status !== 'ready') throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
          const zai = record(data.zai),
            user = record(data.user);
          const access = str(zai.access_token ?? zai.accessToken);
          const identity = id(user.user_id ?? user.id);
          if (!access || !identity) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
          const accountId = createHash('sha256').update(identity).digest('hex');
          if (prior?.accountId && prior.accountId !== accountId) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
          // No documented refresh grant. Cap the local login lifetime when the
          // provider omits expiry; a rejected grant still requires re-login.
          const expiresAt = Math.min(expiry(zai, now()) ?? now() + 3600000, now() + 86400000);
          if (expiresAt <= now() + 30000) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
          const login: ProviderOAuthTokenSet = {
            providerId,
            accessToken: access,
            scope: 'glm:project-token',
            accountId,
            expiresAt,
          };
          const issued = await mint(login, actor, g, active);
          active.throwIfAborted();
          assert(actor, g);
          await vault.save(login);
          assert(actor, g);
          cached = issued;
          return login;
        }
        throw new Error('PROVIDER_OAUTH_TIMEOUT');
      } finally {
        busy = false;
      }
    },
    async getAccessToken() {
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      const actor = actorId(),
        g = generation,
        login = await load(actor, g);
      if (!login?.accountId || login.expiresAt <= now() + 30000 || login.scope !== 'glm:project-token')
        throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
      if (
        cached?.actor === actor &&
        cached.generation === g &&
        cached.accountId === login.accountId &&
        cached.expiresAt > now() + 120000
      )
        return cached.value;
      if (pending?.actor === actor && pending.generation === g) return pending.promise;
      if (pending) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      cached = undefined;
      const promise = (async () => {
        const next = await mint(login, actor, g);
        assert(actor, g);
        cached = next;
        return next.value;
      })();
      pending = { actor, generation: g, promise };
      try {
        return await promise;
      } finally {
        if (pending?.promise === promise) pending = undefined;
      }
    },
    async status() {
      const login = await load(actorId(), generation);
      return !login ? 'missing' : login.expiresAt <= now() + 30000 ? 'expired' : 'active';
    },
    async disconnect() {
      if (busy || pending) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      const actor = actorId(),
        g = ++generation;
      cached = undefined;
      assert(actor, g);
      await vault.remove(providerId);
      assert(actor, g);
      return { remoteRevoked: false };
    },
  };
};
