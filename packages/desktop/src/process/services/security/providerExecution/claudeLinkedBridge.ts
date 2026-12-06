import {
  providerOAuthChannels,
  type ClaudeLinkedControl,
  type ClaudeLinkedControlResult,
  type ProviderOAuthBridgeResult,
} from '@/common/types/provider/providerOAuthChannels';
import type { IProviderStore } from '../../tomnyProviderStore';
import type { AccountSessionService } from '../accountSession/accountSessionService';
import { createClaudeLinkedDesktop, matchesClaudeLinkedBinding } from './claudeLinkedDesktop';

/** Separate from personal OAuth: never return a session credential or Claude token to the renderer. */
export const registerClaudeLinkedBridge = (options: {
  accountSession: AccountSessionService;
  client: ReturnType<typeof createClaudeLinkedDesktop>;
  getStore: () => Promise<IProviderStore>;
}) => {
  const actor = () => options.accountSession.requireOnlineSession().accountId;
  const check = (expected: string) => {
    if (actor() !== expected) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  let busy = false;
  providerOAuthChannels.claudeLinked.provider(
    async (raw: ClaudeLinkedControl): Promise<ProviderOAuthBridgeResult<ClaudeLinkedControlResult>> => {
      if (
        !raw ||
        typeof raw !== 'object' ||
        Array.isArray(raw) ||
        !['status', 'begin', 'complete', 'attach', 'disconnect'].includes(raw.action) ||
        Object.keys(raw).length !== (raw.action === 'complete' ? 2 : 1) ||
        (raw.action === 'complete' && (typeof raw.callback !== 'string' || raw.callback.length > 8192))
      )
        return { ok: false, error: 'CLAUDE_BILLING_REQUEST_INVALID' };
      if (!options.client.configured)
        return raw.action === 'status'
          ? { ok: true, data: { status: 'disabled' } }
          : { ok: false, error: 'CLAUDE_BILLING_NOT_CONFIGURED' };
      if (busy) return { ok: false, error: 'CLAUDE_BILLING_BUSY' };
      busy = true;
      try {
        const owner = actor();
        if (raw.action === 'status') {
          const status = await options.client.status(owner);
          check(owner);
          return { ok: true, data: { status, providerId: options.client.provider(owner).id } };
        }
        if (raw.action === 'begin') {
          await options.client.begin(owner);
          return { ok: true, data: { browserOpened: true } };
        }
        if (raw.action === 'complete') await options.client.complete(owner, raw.callback!);
        const store = await options.getStore();
        check(owner);
        const provider = options.client.provider(owner);
        const existing = await store.get(provider.id);
        check(owner);
        if (existing && !matchesClaudeLinkedBinding(existing, owner, provider.base_url))
          throw new Error('CLAUDE_BILLING_BINDING_INVALID');
        if (raw.action === 'disconnect') {
          const remoteRevoked = await options.client.disconnect(owner);
          check(owner);
          if (existing) await store.update(provider.id, { enabled: false });
          check(owner);
          return { ok: true, data: { status: 'missing', providerId: provider.id, remoteRevoked } };
        }
        const status = await options.client.status(owner);
        check(owner);
        if (status !== 'active' && status !== 'refreshable') throw new Error('CLAUDE_BILLING_REAUTH_REQUIRED');
        if (!existing) await store.create(provider);
        else if (existing.enabled === false) await store.update(provider.id, { enabled: true });
        check(owner);
        return { ok: true, data: { status, providerId: provider.id } };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error && /^[A-Z0-9_]{3,100}$/u.test(error.message)
              ? error.message
              : 'CLAUDE_BILLING_UNAVAILABLE',
        };
      } finally {
        busy = false;
      }
    }
  );
  return () => providerOAuthChannels.claudeLinked.provider(undefined);
};
