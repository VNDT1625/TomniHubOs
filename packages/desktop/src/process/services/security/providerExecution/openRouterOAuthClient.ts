import { createHash, randomBytes } from 'node:crypto';
import type {
  ProviderOAuthClient,
  ProviderOAuthTokenSet,
  ProviderOAuthVault,
  ProviderOAuthTransport,
} from './providerOAuthClient';

/** Official OpenRouter PKCE flow; the resulting API key lives only in the encrypted Main vault. */
export const createOpenRouterOAuthClient = (
  providerId: string,
  vault: ProviderOAuthVault,
  transport: ProviderOAuthTransport,
  actorId: () => string
): ProviderOAuthClient => {
  let busy = false;
  const now = transport.now ?? Date.now;
  const random = transport.random ?? randomBytes;
  const request = transport.fetch ?? fetch;
  const assertActor = (actor: string) => {
    if (!actor || actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const read = async (actor: string) => {
    const record = await vault.load(providerId);
    assertActor(actor);
    if (!record || record.expiresAt <= now()) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    return record;
  };
  return {
    async beginAuthorization(signal?: AbortSignal) {
      signal?.throwIfAborted();
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      try {
        const actor = actorId();
        const verifier = random(32).toString('base64url');
        const state = random(32).toString('base64url');
        const redirectUri = 'http://127.0.0.1:1456/auth/callback';
        const url = new URL('https://openrouter.ai/auth');
        url.searchParams.set('callback_url', `${redirectUri}?state=${encodeURIComponent(state)}`);
        url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
        url.searchParams.set('code_challenge_method', 'S256');
        url.searchParams.set('state', state);
        url.searchParams.set('key_label', 'Tomny');
        const callbackController = new AbortController();
        const combined = signal ? AbortSignal.any([signal, callbackController.signal]) : callbackController.signal;
        let listening!: () => void;
        const ready = new Promise<void>((resolve) => {
          listening = resolve;
        });
        const callbackPromise = transport.waitForCallback({
          redirectUri,
          state,
          signal: combined,
          onListening: listening,
        });
        void callbackPromise.catch((): undefined => undefined);
        try {
          await Promise.race([ready, callbackPromise.then((): undefined => undefined)]);
          combined.throwIfAborted();
          assertActor(actor);
          await transport.openExternal(url.href);
        } catch (error) {
          callbackController.abort();
          await callbackPromise.catch((): undefined => undefined);
          throw error;
        }
        const callback = await callbackPromise;
        signal?.throwIfAborted();
        if (callback.state !== state || !callback.code || callback.code.length > 4096 || actorId() !== actor)
          throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        const result = await request('https://openrouter.ai/api/v1/auth/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: callback.code, code_verifier: verifier, code_challenge_method: 'S256' }),
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
        });
        if (!result.ok) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
        const body = await result.text();
        if (body.length > 65536) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
        const data = JSON.parse(body) as { key?: unknown; user_id?: unknown };
        if (
          typeof data.key !== 'string' ||
          !data.key ||
          data.key.length > 16384 ||
          /\p{Cc}/u.test(data.key) ||
          actorId() !== actor
        )
          throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
        const tokens: ProviderOAuthTokenSet = {
          providerId,
          accessToken: data.key,
          expiresAt: Number.MAX_SAFE_INTEGER,
          scope: 'openrouter:api-key',
          ...(typeof data.user_id === 'string' && data.user_id.length <= 512 ? { accountId: data.user_id } : {}),
        };
        signal?.throwIfAborted();
        assertActor(actor);
        await vault.save(tokens);
        assertActor(actor);
        return tokens;
      } finally {
        busy = false;
      }
    },
    async getAccessToken() {
      return (await read(actorId())).accessToken;
    },
    async status() {
      const actor = actorId();
      const record = await vault.load(providerId);
      assertActor(actor);
      return !record ? 'missing' : record.expiresAt <= now() ? 'expired' : 'active';
    },
    async disconnect() {
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      try {
        const actor = actorId();
        assertActor(actor);
        await vault.remove(providerId);
        assertActor(actor);
        return { remoteRevoked: false };
      } finally {
        busy = false;
      }
    },
  };
};
