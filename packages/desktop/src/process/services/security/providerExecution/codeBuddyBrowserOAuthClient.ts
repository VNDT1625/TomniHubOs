import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createPinnedProviderDiscoveryFetch } from '../providerDiscovery/providerDiscoveryBridge';
import type {
  ProviderOAuthClient,
  ProviderOAuthTransport,
  ProviderOAuthTokenSet,
  ProviderOAuthVault,
} from './providerOAuthClient';

export type CodeBuddyRegion = 'cn' | 'intl';
const origins = { cn: 'https://copilot.tencent.com', intl: 'https://www.codebuddy.ai' } as const;
const loginOrigins = {
  cn: ['https://copilot.tencent.com', 'https://www.codebuddy.cn', 'https://codebuddy.cn'],
  intl: ['https://www.codebuddy.ai', 'https://codebuddy.ai'],
} as const;
type Registration = Readonly<{
  region: CodeBuddyRegion;
  platform: string;
  stateEndpoint: string;
  pollEndpoint: string;
}>;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const safe = (v: unknown, n = 16384): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= n && !/[\s\p{Cc}]/u.test(v);
const validEndpoint = (value: string, region: CodeBuddyRegion) => {
  try {
    const u = new URL(value);
    return (
      u.origin === origins[region] &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      u.pathname.startsWith('/v2/')
    );
  } catch {
    return false;
  }
};
const valid = (d: Registration) =>
  /^tomny(?:[-_.][a-z0-9]+)*$/u.test(d.platform) &&
  validEndpoint(d.stateEndpoint, d.region) &&
  validEndpoint(d.pollEndpoint, d.region) &&
  d.stateEndpoint !== d.pollEndpoint;
/** The browser-polling contract is present in the reference router, but the
 * public CodeBuddy IAM docs do not authorize personal third-party OAuth.
 * Require an approved Tomny registration and exact endpoints provisioned by
 * the provider. Never use the vendor CLI/IDE identity, or its request headers. */
export const codeBuddyBrowserRegistration = (
  region: CodeBuddyRegion,
  env: Readonly<Record<string, string | undefined>> = process.env
): Registration | undefined => {
  const prefix = region === 'cn' ? 'TOMNY_CODEBUDDY_CN' : 'TOMNY_CODEBUDDY_INTL';
  if (env[prefix + '_OAUTH_APPROVED'] !== '1') return undefined;
  const d = {
    region,
    platform: env[prefix + '_OAUTH_PLATFORM'] ?? '',
    stateEndpoint: env[prefix + '_OAUTH_STATE_URL'] ?? '',
    pollEndpoint: env[prefix + '_OAUTH_POLL_URL'] ?? '',
  };
  return valid(d) ? d : undefined;
};
export const createCodeBuddyBrowserOAuthClient = (
  providerId: string,
  registration: Registration,
  vault: ProviderOAuthVault,
  transport: ProviderOAuthTransport,
  actorId: () => string,
  pause: (ms: number, value: undefined, options: { signal: AbortSignal }) => Promise<unknown> = delay
): ProviderOAuthClient => {
  if (!valid(registration)) throw new Error('PROVIDER_OAUTH_INVALID_DESCRIPTOR');
  const now = transport.now ?? Date.now,
    request = transport.fetch ?? createPinnedProviderDiscoveryFetch();
  let busy = false;
  const assertActor = (actor: string) => {
    if (!actor || actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const load = async (actor: string) => {
    const v = await vault.load(providerId);
    assertActor(actor);
    return v;
  };
  const json = async (url: URL, init: RequestInit, signal: AbortSignal) => {
    if (url.origin !== origins[registration.region] || url.username || url.password || url.hash)
      throw new Error('PROVIDER_OAUTH_EGRESS_DENIED');
    transport.authorizeEgress?.(url.href);
    const response = await request(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok)
      throw new Error(
        response.status === 401 || response.status === 403
          ? 'PROVIDER_OAUTH_PERMISSION_REQUIRED'
          : 'PROVIDER_OAUTH_NETWORK_FAILED'
      );
    const reader = response.body?.getReader();
    if (!reader) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const p = await reader.read();
        if (p.done) break;
        size += p.value.byteLength;
        if (size > 131072) {
          await reader.cancel();
          throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
        }
        chunks.push(p.value);
      }
    } finally {
      reader.releaseLock();
    }
    try {
      return obj(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch {
      throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    }
  };
  return {
    async beginAuthorization(signal) {
      signal?.throwIfAborted();
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      const timeout = AbortSignal.timeout(300000),
        active = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        const actor = actorId(),
          prior = await load(actor);
        // The reference response need not contain a verified identity. In that
        // case explicitly disconnect before another account can be linked.
        if (prior && !prior.accountId) throw new Error('PROVIDER_OAUTH_DISCONNECT_REQUIRED');
        const initUrl = new URL(registration.stateEndpoint);
        initUrl.searchParams.set('platform', registration.platform);
        const first = await json(
          initUrl,
          {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'Tomny' },
            body: '{}',
          },
          active
        );
        const data = obj(first.data);
        if (first.code !== 0 || !safe(data.state, 4096) || !safe(data.authUrl, 4096))
          throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        let browser: URL;
        try {
          browser = new URL(data.authUrl);
        } catch {
          throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        }
        if (
          !(loginOrigins[registration.region] as readonly string[]).includes(browser.origin) ||
          browser.username ||
          browser.password ||
          browser.hash
        )
          throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        active.throwIfAborted();
        assertActor(actor);
        await transport.openExternal(browser.href);
        const stop = now() + 300000;
        while (now() < stop) {
          active.throwIfAborted();
          assertActor(actor);
          await pause(5000, undefined, { signal: active });
          active.throwIfAborted();
          assertActor(actor);
          if (now() >= stop) break;
          const poll = new URL(registration.pollEndpoint);
          poll.searchParams.set('state', data.state);
          const result = await json(
            poll,
            { method: 'GET', headers: { Accept: 'application/json', 'User-Agent': 'Tomny' } },
            active
          );
          if (result.code === 11217) continue;
          const issued = obj(result.data);
          if (
            result.code !== 0 ||
            !safe(issued.accessToken) ||
            String(issued.tokenType ?? 'Bearer').toLowerCase() !== 'bearer'
          )
            throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
          const seconds = issued.expiresIn;
          if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 30 || seconds > 30 * 86400)
            throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
          const user = issued.userId ?? issued.user_id;
          const subject =
            typeof user === 'number' && Number.isSafeInteger(user) && user > 0
              ? String(user)
              : safe(user, 512)
                ? user
                : undefined;
          const accountId = subject
            ? createHash('sha256')
                .update(registration.region + ':' + subject)
                .digest('hex')
            : undefined;
          if (prior?.accountId && prior.accountId !== accountId) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
          const next: ProviderOAuthTokenSet = {
            providerId,
            accessToken: issued.accessToken,
            expiresAt: now() + seconds * 1000,
            scope: 'codebuddy:inference',
            ...(accountId ? { accountId } : {}),
          };
          // No verified refresh contract for Tomny. Reauthorize on expiry.
          active.throwIfAborted();
          assertActor(actor);
          await vault.save(next);
          assertActor(actor);
          return next;
        }
        throw new Error('PROVIDER_OAUTH_TIMEOUT');
      } finally {
        busy = false;
      }
    },
    async getAccessToken() {
      const t = await load(actorId());
      if (!t || t.expiresAt <= now() + 30000 || t.scope !== 'codebuddy:inference')
        throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
      return t.accessToken;
    },
    async status() {
      const t = await load(actorId());
      return !t ? 'missing' : t.expiresAt <= now() + 30000 ? 'expired' : 'active';
    },
    async disconnect() {
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      const actor = actorId();
      assertActor(actor);
      await vault.remove(providerId);
      assertActor(actor);
      return { remoteRevoked: false };
    },
  };
};
