import { isCopilotSdkAccountId } from '@/common/models/providerOAuthCatalog';
import type { ProviderOAuthClient, ProviderOAuthTokenSet, ProviderOAuthVault } from './providerOAuthClient';
import { probeCopilotSdkAccount, type CopilotSdkBinding } from './githubCopilotSdk';

/** A consented local SDK link. It stores only the selected identity; the SDK
 * owns the session. Never export tokens, change the CLI's login or revoke its session. */
export const createCopilotSdkAccountClient = (
  id: string,
  vault: ProviderOAuthVault,
  actorId: () => string,
  confirm: () => Promise<boolean>,
  probe: (signal?: AbortSignal) => Promise<CopilotSdkBinding> = probeCopilotSdkAccount
): ProviderOAuthClient => {
  if (!isCopilotSdkAccountId(id)) throw new Error('PROVIDER_OAUTH_INVALID_DESCRIPTOR');
  let busy = false;
  const assert = (owner: string) => {
    if (!owner || actorId() !== owner) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const read = async (owner: string) => {
    const record = await vault.load(id);
    assert(owner);
    return record?.sdkBinding;
  };
  return {
    async beginAuthorization(signal) {
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      try {
        const owner = actorId();
        const previous = await read(owner);
        if (!(await confirm())) throw new Error('PROVIDER_OAUTH_CANCELLED');
        signal?.throwIfAborted();
        assert(owner);
        const binding = await probe(signal);
        signal?.throwIfAborted();
        assert(owner);
        if (previous && (previous.login !== binding.login || previous.host !== binding.host))
          throw new Error('PROVIDER_SDK_ACCOUNT_CHANGED');
        const record: ProviderOAuthTokenSet = {
          providerId: id,
          accessToken: '',
          expiresAt: Number.MAX_SAFE_INTEGER,
          scope: 'sdk:local-account',
          sdkBinding: binding,
        };
        await vault.save(record);
        assert(owner);
        return record;
      } finally {
        busy = false;
      }
    },
    async getAccessToken() {
      throw new Error('PROVIDER_SDK_NO_EXPORTED_CREDENTIAL');
    },
    async storedSdkBinding() {
      return read(actorId());
    },
    async status() {
      const owner = actorId();
      const binding = await read(owner);
      if (!binding) return 'missing';
      try {
        const actual = await probe(AbortSignal.timeout(12000));
        assert(owner);
        return actual.login === binding.login && actual.host === binding.host ? 'active' : 'expired';
      } catch {
        assert(owner);
        return 'expired';
      }
    },
    async disconnect() {
      if (busy) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      busy = true;
      try {
        const owner = actorId();
        await vault.remove(id);
        assert(owner);
        return { remoteRevoked: false };
      } finally {
        busy = false;
      }
    },
  };
};
