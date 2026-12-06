/**
 * Kilo device authorization, adapted from the MIT-licensed vendored provider.
 * Copyright (c) 2024-2026 decolua and contributors.
 * Enabled only for a Kilo-approved Tomny integration.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { ProviderOAuthClient, ProviderOAuthTokenSet, ProviderOAuthVault } from './providerOAuthClient';
import type { DeviceOAuthInteraction } from './providerDeviceOAuthClient';

const ENDPOINT = 'https://api.kilo.ai/api/device-auth/codes';
const allowedOrigins = new Set([
  'https://app.kilo.ai',
  'https://kilo.ai',
  'https://kilocode.ai',
  'https://app.kilocode.ai',
]);
const str = (v: unknown, max = 16384): string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && !/\p{Cc}/u.test(v) ? v : '';
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const tokenExpiry = (token: string): number => {
  // An expiry claim is only a conservative local lifetime hint, not proof of identity.
  try {
    const parts = token.split('.');
    if (parts.length === 3) {
      const exp = record(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))).exp;
      if (typeof exp === 'number' && Number.isSafeInteger(exp) && exp > 0 && exp <= Number.MAX_SAFE_INTEGER / 1000)
        return exp * 1000;
    }
  } catch {
    /* opaque provider credential */
  }
  return Number.MAX_SAFE_INTEGER;
};
export const createKiloDeviceOAuthClient = (
  providerId: string,
  vault: ProviderOAuthVault,
  interaction: DeviceOAuthInteraction
): ProviderOAuthClient => {
  const request = interaction.fetch ?? fetch;
  const now = interaction.now ?? Date.now;
  const pause = interaction.sleep ?? sleep;
  let busy = false;
  const assertActor = (actor: string) => {
    if (!actor || interaction.actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const read = async (response: Response) => {
    const body = await response.text();
    if (body.length > 131072) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    try {
      return record(JSON.parse(body));
    } catch {
      throw new Error('PROVIDER_OAUTH_NETWORK_FAILED');
    }
  };
  return {
    async beginAuthorization(signal?: AbortSignal) {
      signal?.throwIfAborted();
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      try {
        const actor = interaction.actorId();
        assertActor(actor);
        const start = await request(ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        if (!start.ok) throw new Error('PROVIDER_OAUTH_NETWORK_FAILED');
        const data = await read(start);
        const code = str(data.code, 256);
        const verification = str(data.verificationUrl, 4096);
        if (!/^[A-Za-z0-9_-]{1,256}$/u.test(code) || !verification) throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        const url = new URL(verification);
        if (!allowedOrigins.has(url.origin) || url.username || url.password || url.hash)
          throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        const ttl =
          typeof data.expiresIn === 'number' && Number.isFinite(data.expiresIn) && data.expiresIn > 0
            ? Math.min(data.expiresIn, 900)
            : 300;
        const deadline = now() + ttl * 1000;
        assertActor(actor);
        signal?.throwIfAborted();
        await interaction.present({ url: url.href, code });
        signal?.throwIfAborted();
        let interval = 3000;
        while (now() < deadline) {
          await (signal && !interaction.sleep ? sleep(interval, undefined, { signal }) : pause(interval));
          signal?.throwIfAborted();
          assertActor(actor);
          if (now() >= deadline) break;
          const response = await request(ENDPOINT + '/' + encodeURIComponent(code), {
            method: 'GET',
            headers: { Accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
          });
          if (response.status === 202) continue;
          if (response.status === 429) {
            interval = Math.min(60000, interval + 5000);
            continue;
          }
          if (response.status === 403 || response.status === 410) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
          if (!response.ok) throw new Error('PROVIDER_OAUTH_NETWORK_FAILED');
          const result = await read(response);
          if (result.status === 'pending') continue;
          const access = str(result.token);
          if (result.status !== 'approved' || !access) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
          const expiresAt = tokenExpiry(access);
          if (expiresAt <= now()) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
          const tokens: ProviderOAuthTokenSet = { providerId, accessToken: access, expiresAt, scope: 'kilo:gateway' };
          assertActor(actor);
          signal?.throwIfAborted();
          await vault.save(tokens);
          assertActor(actor);
          return tokens;
        }
        throw new Error('PROVIDER_OAUTH_TIMEOUT');
      } finally {
        busy = false;
      }
    },
    async getAccessToken() {
      const actor = interaction.actorId();
      const saved = await vault.load(providerId);
      assertActor(actor);
      if (!saved || saved.providerId !== providerId || saved.expiresAt <= now())
        throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
      return saved.accessToken;
    },
    async status() {
      const actor = interaction.actorId();
      const saved = await vault.load(providerId);
      assertActor(actor);
      return !saved ? 'missing' : saved.expiresAt <= now() ? 'expired' : 'active';
    },
    async disconnect() {
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      const actor = interaction.actorId();
      assertActor(actor);
      await vault.remove(providerId);
      assertActor(actor);
      return { remoteRevoked: false };
    },
  };
};
