import { createProviderOAuthClient, type ProviderOAuthTransport, type ProviderOAuthVault } from './providerOAuthClient';
import { createPinnedProviderDiscoveryFetch } from '../providerDiscovery/providerDiscoveryBridge';

export const GITLAB_DUO_MESSAGES = 'https://cloud.gitlab.com/ai/v1/proxy/anthropic/v1/messages';
const DIRECT = 'https://gitlab.com/api/v4/ai/third_party_agents/direct_access';
const USER = 'https://gitlab.com/api/v4/user';
const MAX = 128 * 1024;
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const credential = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 16384 && !/[\s\p{Cc}]/u.test(v);
type PinnedFetch = ReturnType<typeof createPinnedProviderDiscoveryFetch>;
const read = async (response: Response) => {
  if (!response.ok) {
    throw new Error(
      [401, 403].includes(response.status)
        ? 'PROVIDER_OAUTH_PERMISSION_REQUIRED'
        : response.status === 402
          ? 'PROVIDER_OAUTH_QUOTA_REQUIRED'
          : 'PROVIDER_OAUTH_NETWORK_FAILED'
    );
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX) {
        await reader.cancel();
        throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
      }
      chunks.push(part.value);
    }
    return record(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  } finally {
    reader.releaseLock();
  }
};
const signalFor = (signal?: AbortSignal) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000);

export const validateGitLabDuoIdentity = async (
  access: string,
  request: PinnedFetch = createPinnedProviderDiscoveryFetch()
): Promise<string> => {
  if (!credential(access)) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  const user = await read(
    await request(new URL(USER), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' },
      signal: signalFor(),
    })
  );
  if (typeof user.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0)
    throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  return String(user.id);
};

/** Official GitLab third-party agent route. The login credential is never
 * sent to the inference host; only its short-lived direct-access grant is.
 * No copied app identity, private feature flags, or model-allowlist overrides. */
export const mintGitLabDuoAccess = async (
  access: string,
  signal?: AbortSignal,
  request: PinnedFetch = createPinnedProviderDiscoveryFetch()
) => {
  if (!credential(access)) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  const body = await read(
    await request(new URL(DIRECT), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: '{}',
      signal: signalFor(signal),
    })
  );
  if (!credential(body.token) || body.token === access) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  const headers: Record<string, string> = {};
  const entries = Object.entries(record(body.headers));
  if (entries.length > 64) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  for (const [name, value] of entries) {
    const key = name.toLowerCase();
    // Relay only GitLab-issued authentication metadata, never arbitrary
    // routing, host, cookie, feature flag or provider-API-key headers.
    if (
      !/^x-gitlab-(?:authentication-type|unit-primitive|instance-id|realm|global-user-id|namespace-id|host-name|version|user-id|subscription-id)$/u.test(
        key
      )
    )
      continue;
    if (typeof value !== 'string' || value.length > 2048 || /[\p{Cc}]/u.test(value) || value.includes(access))
      throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
    headers[key] = value;
  }
  if (
    headers['x-gitlab-authentication-type'] !== 'oidc' ||
    headers['x-gitlab-unit-primitive'] !== 'ai_gateway_model_provider_proxy'
  )
    throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  return { token: body.token, headers };
};

export const isGitLabDuoModel = (model: string): boolean =>
  /^claude-[A-Za-z0-9._-]{1,180}$/u.test(model) && !['claude-auto', 'claude-default'].includes(model);

/** User/namespace selects eligible Claude model IDs explicitly. GitLab
 * enforces seat, model allowlist and billing at its own direct-access endpoint. */
export const createGitLabDuoOAuthClient = (
  providerId: string,
  clientId: string,
  vault: ProviderOAuthVault,
  transport: ProviderOAuthTransport,
  validateIdentity = validateGitLabDuoIdentity
) => {
  const actor = () => transport.actorId?.();
  const assertActor = (expected: string | undefined) => {
    if (!expected || actor() !== expected) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
  };
  const boundVault: ProviderOAuthVault = {
    load: (id) => vault.load(id),
    remove: (id) => vault.remove(id),
    async save(tokens) {
      const expected = actor();
      assertActor(expected);
      const old = await vault.load(providerId);
      assertActor(expected);
      const id = await validateIdentity(tokens.accessToken);
      assertActor(expected);
      if (old?.accountId && old.accountId !== id) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      await vault.save({ ...tokens, accountId: id });
      assertActor(expected);
    },
  };
  return createProviderOAuthClient(
    {
      providerId,
      clientId,
      authorizationEndpoint: 'https://gitlab.com/oauth/authorize',
      tokenEndpoint: 'https://gitlab.com/oauth/token',
      revokeEndpoint: 'https://gitlab.com/oauth/revoke',
      redirectUri: 'http://127.0.0.1:1463/auth/callback',
      scopes: ['ai_features', 'read_user'],
    },
    boundVault,
    transport
  );
};
