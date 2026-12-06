import type { ProviderOAuthClient, ProviderOAuthTokenSet, ProviderOAuthVault } from './providerOAuthClient';
import type { DeviceOAuthInteraction } from './providerDeviceOAuthClient';

/** Use the published Cline SDK auth contract, without embedding an app secret or importing IDE credentials. */
type ClineSdk = Pick<
  typeof import('@cline/core'),
  'startClineDeviceAuth' | 'completeClineDeviceAuth' | 'getValidClineCredentials' | 'formatProviderOAuthApiKey'
>;
const API = 'https://api.cline.bot';
const bounded = (value: unknown, max = 16384): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !/\p{Cc}/u.test(value);
const verificationUrl = (value: string): string => {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    !['cline.bot', 'workos.com'].some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))
  )
    throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
  return url.href;
};
export const createClineOAuthClient = (
  providerId: string,
  vault: ProviderOAuthVault,
  interaction: DeviceOAuthInteraction,
  loadSdk: () => Promise<ClineSdk> = () => import('@cline/core')
): ProviderOAuthClient => {
    const kind=providerId.startsWith('clinepass-oauth:')?'cline-pass':'cline';
  const now = interaction.now ?? Date.now;
  let authorizing = false;
  let refresh: { actor: string; pending: Promise<ProviderOAuthTokenSet> } | undefined;
  const assertActor = (actor: string) => {
    if (!actor || interaction.actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const read = async (actor: string) => {
    const record = await vault.load(providerId);
    assertActor(actor);
    return record;
  };
  const normalize = (
    credentials: import('@cline/core').OAuthCredentials,
    prior?: ProviderOAuthTokenSet
  ): ProviderOAuthTokenSet => {
    if (
      !bounded(credentials.access) ||
      !bounded(credentials.refresh) ||
      !Number.isSafeInteger(credentials.expires) ||
      credentials.expires <= now()
    )
      throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    if (prior?.accountId && credentials.accountId && credentials.accountId !== prior.accountId)
      throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
    const accountId = bounded(credentials.accountId, 512) ? credentials.accountId : prior?.accountId;
    return {
      providerId,
      accessToken: credentials.access,
      refreshToken: credentials.refresh,
      expiresAt: credentials.expires,
      scope: kind+':inference',
      ...(accountId ? { accountId } : {}),
    };
  };
  const getLive = async (actor: string): Promise<ProviderOAuthTokenSet> => {
    const current = await read(actor);
    if (!current) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    if (current.expiresAt > now() + 60000) return current;
    if (!current.refreshToken) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
    if (refresh) {
      if (refresh.actor !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      return refresh.pending;
    }
    const pending = (async () => {
      const sdk = await loadSdk();
      assertActor(actor);
      const credentials = await sdk.getValidClineCredentials(
        {
          access: current.accessToken,
          refresh: current.refreshToken!,
          expires: current.expiresAt,
          ...(current.accountId ? { accountId: current.accountId } : {}),
        },
        { apiBaseUrl: API, requestTimeoutMs: 15000 },
        { forceRefresh: true }
      );
      assertActor(actor);
      if (!credentials) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
      const next = normalize(credentials, current);
      await vault.save(next);
      assertActor(actor);
      return next;
    })();
    refresh = { actor, pending };
    try {
      return await pending;
    } finally {
      if (refresh?.pending === pending) refresh = undefined;
    }
  };
  return {
    async beginAuthorization(signal) {
      signal?.throwIfAborted();
      if (authorizing || refresh) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      authorizing = true;
      const deadline = AbortSignal.timeout(900000);
      const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
      try {
        const actor = interaction.actorId();
        const previous = await read(actor);
        const sdk = await loadSdk();
        combined.throwIfAborted();
        assertActor(actor);
        const device = await sdk.startClineDeviceAuth({ signal: combined, requestTimeoutMs: 15000 });
        if (
          !bounded(device.deviceCode, 4096) ||
          !bounded(device.userCode, 128) ||
          !Number.isSafeInteger(device.expiresInSeconds) ||
          device.expiresInSeconds <= 0 ||
          !Number.isFinite(device.pollIntervalSeconds) ||
          device.pollIntervalSeconds <= 0
        )
          throw new Error('PROVIDER_OAUTH_CALLBACK_INVALID');
        const url = verificationUrl(device.verificationUriComplete ?? device.verificationUri);
        combined.throwIfAborted();
        assertActor(actor);
        await interaction.present({ url, code: device.userCode });
        combined.throwIfAborted();
        const credentials = await sdk.completeClineDeviceAuth({
          signal: combined,
          apiBaseUrl: API,
          deviceCode: device.deviceCode,
          expiresInSeconds: Math.min(device.expiresInSeconds, 900),
          pollIntervalSeconds: device.pollIntervalSeconds,
          requestTimeoutMs: 15000,
        });
        combined.throwIfAborted();
        assertActor(actor);
        const next = normalize(credentials, previous);
        await vault.save(next);
        assertActor(actor);
        return next;
      } finally {
        authorizing = false;
      }
    },
    async getAccessToken() {
      const actor = interaction.actorId();
      const record = await getLive(actor);
      const sdk = await loadSdk();
      assertActor(actor);
      const key = sdk.formatProviderOAuthApiKey(kind, { access: record.accessToken });
      if (!bounded(key)) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
      return key;
    },
    async status() {
      const actor = interaction.actorId(),
        record = await read(actor);
      if (!record) return 'missing';
      if (record.expiresAt > now()) return 'active';
      if (!record.refreshToken) return 'expired';
      try {
        await getLive(actor);
        return 'active';
      } catch {
        return 'expired';
      }
    },
    async disconnect() {
      if (authorizing || refresh) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');
      const actor = interaction.actorId();
      assertActor(actor);
      await vault.remove(providerId);
      assertActor(actor);
      return { remoteRevoked: false };
    },
  };
};
