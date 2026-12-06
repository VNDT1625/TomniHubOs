/**
 * Browser-generated Kimchi API credential, adapted from the MIT-licensed
 * vendor/model-gateway-engine provider flow. Copyright (c) 2024-2026 decolua
 * and contributors. No copied OAuth client identity or imported IDE credential.
 */
import { randomBytes } from 'node:crypto';
import type {
  ProviderOAuthClient,
  ProviderOAuthTransport,
  ProviderOAuthVault,
  ProviderOAuthTokenSet,
} from './providerOAuthClient';
import { createPinnedProviderDiscoveryFetch } from '../providerDiscovery/providerDiscoveryBridge';

const REDIRECT = 'http://127.0.0.1:1461/auth/callback';
const bounded = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 16384 && !/\p{Cc}|\s/u.test(value);
/** Validate the credential against the fixed documented inference origin. */
export const verifyKimchiCredential = async (
  access: string,
  signal?: AbortSignal,
  request = createPinnedProviderDiscoveryFetch()
): Promise<void> => {
  if (!bounded(access)) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  const response = await request(new URL('https://llm.kimchi.dev/openai/v1/models'), {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  });
  if (response.status === 401 || response.status === 403) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
  if (!response.ok) throw new Error('PROVIDER_OAUTH_NETWORK_FAILED');
  const body = (await response.json()) as { data?: unknown };
  if (!Array.isArray(body.data)) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
};
export const createKimchiBrowserOAuthClient = (
  providerId: string,
  vault: ProviderOAuthVault,
  transport: ProviderOAuthTransport,
  actorId: () => string,
  verify = verifyKimchiCredential
): ProviderOAuthClient => {
  let busy = false;
  const assertActor = (actor: string) => {
    if (!actor || actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const load = async (actor: string) => {
    const v = await vault.load(providerId);
    assertActor(actor);
    return v;
  };
  return {
    async beginAuthorization(signal) {
      signal?.throwIfAborted();
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      const controller = new AbortController();
      const active = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      try {
        const actor = actorId();
        assertActor(actor);
        const state = (transport.random ?? randomBytes)(32).toString('base64url');
        const url = new URL('https://app.kimchi.dev/cli-auth');
        url.searchParams.set('callback', REDIRECT);
        url.searchParams.set('state', state);
        let listening!: () => void;
        const ready = new Promise<void>((resolve) => {
          listening = resolve;
        });
        const callback = transport.waitForCallback({
          redirectUri: REDIRECT,
          state,
          signal: active,
          credentialParameter: 'token',
          onListening: listening,
        });
        void callback.catch((): undefined => undefined);
        await Promise.race([ready, callback.then((): undefined => undefined)]);
        active.throwIfAborted();
        assertActor(actor);
        try {
          await transport.openExternal(url.href);
        } catch (error) {
          controller.abort();
          await callback.catch((): undefined => undefined);
          throw error;
        }
        const returned = await callback;
        if (returned.state !== state || !bounded(returned.code)) throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        active.throwIfAborted();
        assertActor(actor);
        await verify(returned.code, active);
        active.throwIfAborted();
        assertActor(actor);
        const next: ProviderOAuthTokenSet = {
          providerId,
          accessToken: returned.code,
          expiresAt: Number.MAX_SAFE_INTEGER,
          scope: 'kimchi:inference',
        };
        await vault.save(next);
        assertActor(actor);
        return next;
      } finally {
        controller.abort();
        busy = false;
      }
    },
    async getAccessToken() {
      const actor = actorId(),
        current = await load(actor);
      if (!current || !bounded(current.accessToken)) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
      return current.accessToken;
    },
    async status() {
      const actor = actorId(),
        current = await load(actor);
      return current ? 'active' : 'missing';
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
