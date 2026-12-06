import { createHash } from 'node:crypto';
import type { IProvider } from '@/common/config/storage';
import {
  CLAUDE_LINKED_ID_PREFIX,
  CLAUDE_LINKED_PLATFORM,
  isClaudeLinkedCandidate,
} from '@/common/models/providerAlternativeRoutes';
import type { AccountSessionService } from '../accountSession/accountSessionService';
import { createPinnedProviderDiscoveryFetch } from '../providerDiscovery/providerDiscoveryBridge';

export const claudeLinkedBase = (
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined => {
  if (env.TOMNY_CLAUDE_LINKED_BILLING_DESKTOP_ENABLED !== '1') return undefined;
  try {
    const url = new URL(env.TOMNI_STORE_API_URL ?? '');
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.port ||
      (url.pathname !== '/' && url.pathname !== '')
    )
      return undefined;
    return url.origin + '/v1/claude-billing';
  } catch {
    return undefined;
  }
};
export const claudeLinkedProviderId = (actor: string) =>
  CLAUDE_LINKED_ID_PREFIX + createHash('sha256').update(actor).digest('hex').slice(0, 32);
export const matchesClaudeLinkedBinding = (
  provider: Pick<IProvider, 'id' | 'platform' | 'auth_type' | 'base_url' | 'is_full_url'>,
  actor: string,
  base: string | undefined
) =>
  Boolean(
    base &&
    actor &&
    provider.id === claudeLinkedProviderId(actor) &&
    provider.platform === CLAUDE_LINKED_PLATFORM &&
    provider.auth_type === 'oauth' &&
    provider.base_url === base &&
    !provider.is_full_url
  );

export const createClaudeLinkedDesktop = (options: {
  accountSession: AccountSessionService;
  base?: string;
  openExternal: (url: string) => Promise<void>;
  fetchImpl?: typeof fetch;
}) => {
  const base = options.base;
  const session = () => options.accountSession.requireOnlineSession();
  const assertActor = (expected: string) => {
    if (session().accountId !== expected) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const credential = (provider: IProvider) => {
    if (!isClaudeLinkedCandidate(provider)) return undefined;
    const current = session();
    if (!matchesClaudeLinkedBinding(provider, current.accountId, base))
      throw new Error('CLAUDE_BILLING_BINDING_INVALID');
    return current.accessToken;
  };
  const call = async (
    actor: string,
    action: 'status' | 'begin' | 'complete' | 'disconnect',
    body?: { callback: string }
  ) => {
    if (!base) throw new Error('CLAUDE_BILLING_NOT_CONFIGURED');
    const current = session();
    if (current.accountId !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    const response = await (options.fetchImpl ?? createPinnedProviderDiscoveryFetch())(new URL(base + '/' + action), {
      method: action === 'status' ? 'GET' : 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + current.accessToken,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    assertActor(actor);
    if (!response.ok) {
      await response.body?.cancel().catch((): undefined => undefined);
      throw new Error(
        response.status === 503
          ? 'CLAUDE_BILLING_NOT_CONFIGURED'
          : response.status === 403
            ? 'CLAUDE_BILLING_PROFILE_REQUIRED'
            : response.status === 409
              ? 'CLAUDE_BILLING_REAUTH_REQUIRED'
              : 'CLAUDE_BILLING_REQUEST_FAILED'
      );
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const item = await reader.read();
        if (item.done) break;
        size += item.value.byteLength;
        if (size > 32768) {
          await reader.cancel();
          throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
        }
        chunks.push(item.value);
      }
    } finally {
      reader.releaseLock();
    }
    assertActor(actor);
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
    return value as Record<string, unknown>;
  };
  let pending: { actor: string; expiresAt: number } | undefined;
  return {
    credential,
    configured: Boolean(base),
    async status(actor: string) {
      const result = await call(actor, 'status');
      const state = result.status;
      if (state !== 'missing' && state !== 'active' && state !== 'refreshable' && state !== 'reauth_required')
        throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
      return state;
    },
    async begin(actor: string) {
      const result = await call(actor, 'begin');
      if (typeof result.authorizationUrl !== 'string' || result.authorizationUrl.length > 8192)
        throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
      const url = new URL(result.authorizationUrl);
      if (
        url.origin !== 'https://auth.claude.com' ||
        url.pathname !== '/oauth/authorize' ||
        url.username ||
        url.password ||
        url.hash ||
        !url.searchParams.has('request_uri') ||
        !url.searchParams.has('client_id') ||
        [...url.searchParams.keys()].some((k) => k !== 'request_uri' && k !== 'client_id')
      )
        throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
      assertActor(actor);
      await options.openExternal(url.href);
      assertActor(actor);
      pending = { actor, expiresAt: Date.now() + 10 * 60_000 };
    },
    async complete(actor: string, callback: string) {
      if (
        pending?.actor !== actor ||
        pending.expiresAt <= Date.now() ||
        typeof callback !== 'string' ||
        callback.length > 8192
      )
        throw new Error('CLAUDE_BILLING_CALLBACK_INVALID');
      const url = new URL(callback);
      if (
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.hash ||
        !url.searchParams.has('code') ||
        !url.searchParams.has('state')
      )
        throw new Error('CLAUDE_BILLING_CALLBACK_INVALID');
      // Server validates the exact registered callback and consumes its owner-bound state once.
      const result = await call(actor, 'complete', { callback: url.href });
      if (pending?.actor === actor) pending = undefined;
      if (result.linked !== true) throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
    },
    async disconnect(actor: string) {
      if (pending?.actor === actor) pending = undefined;
      const result = await call(actor, 'disconnect');
      if (typeof result.remoteRevoked !== 'boolean') throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
      return result.remoteRevoked;
    },
    provider(actor: string): IProvider {
      assertActor(actor);
      if (!base) throw new Error('CLAUDE_BILLING_NOT_CONFIGURED');
      return {
        id: claudeLinkedProviderId(actor),
        platform: CLAUDE_LINKED_PLATFORM,
        name: 'Claude Platform (Linked Billing)',
        auth_type: 'oauth' as const,
        base_url: base,
        api_key: '',
        is_full_url: false,
        models: [],
        enabled: true,
      };
    },
  };
};
