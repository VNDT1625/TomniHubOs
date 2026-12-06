import { createPinnedProviderDiscoveryFetch } from '../providerDiscovery/providerDiscoveryBridge';
import type { IProvider } from '@/common/config/storage';

export type QoderRegion = 'global' | 'china';
const config = {
  global: {
    platform: 'qoder-service',
    env: 'TOMNY_QODER_APPROVED_BASE_URL',
    origin: 'https://openapi.qoder.sh',
    domains: ['qoder.sh', 'qoder.com'],
  },
  china: {
    platform: 'qoder-cn-service',
    env: 'TOMNY_QODER_CN_APPROVED_BASE_URL',
    origin: 'https://openapi.qoder.com.cn',
    domains: ['qoder.com.cn', 'qoder.cn'],
  },
} as const;
const validSecret = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 16384 && !/[\s\p{Cc}]/u.test(v);
export const qoderServiceRegion = (platform: string | undefined): QoderRegion | undefined =>
  platform === config.global.platform ? 'global' : platform === config.china.platform ? 'china' : undefined;

/** Explicit administrator-approved OpenAI-compatible transport, not an assumed
 * first-party IDE endpoint. A configured service-account key must never be sent
 * to the inference endpoint or used as a personal OAuth credential. */
export const approvedQoderServiceBase = (
  region: QoderRegion,
  env: Readonly<Record<string, string | undefined>> = process.env
): string | undefined => {
  try {
    const value = env[config[region].env];
    if (!value) return undefined;
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      !config[region].domains.some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))
    )
      return undefined;
    return url.href.replace(/\/+$/u, '');
  } catch {
    return undefined;
  }
};
export const requireQoderServiceBinding = (
  provider: Pick<IProvider, 'platform' | 'base_url' | 'auth_type' | 'is_full_url'>,
  env: Readonly<Record<string, string | undefined>> = process.env
): QoderRegion | undefined => {
  const region = qoderServiceRegion(provider.platform);
  if (!region) return undefined;
  const approved = approvedQoderServiceBase(region, env);
  if (
    !approved ||
    provider.auth_type === 'oauth' ||
    provider.is_full_url ||
    provider.base_url.replace(/\/+$/u, '') !== approved
  )
    throw new Error('QODER_SERVICE_TRANSPORT_NOT_APPROVED');
  return region;
};
/** Official SDK host token exchange contract, independent of inference transport.
 * Exchange on demand, no shared cache and no token written to a file. */
export const exchangeQoderServiceToken = async (
  region: QoderRegion,
  key: string,
  scope: 'models.read' | 'chat.completions',
  signal?: AbortSignal,
  request: typeof fetch = createPinnedProviderDiscoveryFetch()
): Promise<string> => {
  if (!validSecret(key) || !['models.read', 'chat.completions'].includes(scope))
    throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  signal?.throwIfAborted();
  const response = await request(new URL('/api/v1/serviceToken/exchange', config[region].origin), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', audience: 'qoder', scope, ttl_seconds: 3600 }),
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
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
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > 131072) {
        await reader.cancel();
        throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  let body: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    body = value as Record<string, unknown>;
  } catch {
    throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  }
  if (
    !validSecret(body.access_token) ||
    body.access_token === key ||
    (body.expires_in !== undefined &&
      (typeof body.expires_in !== 'number' ||
        !Number.isSafeInteger(body.expires_in) ||
        body.expires_in <= 0 ||
        body.expires_in > 3600)) ||
    (body.scope !== undefined && (typeof body.scope !== 'string' || !body.scope.split(/\s+/u).includes(scope)))
  )
    throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  signal?.throwIfAborted();
  return body.access_token;
};
