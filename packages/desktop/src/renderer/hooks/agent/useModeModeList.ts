import useSWR from 'swr';
import type { ProviderModelTestNativeResult } from '@/common/types/platform/electron';

type ModelOption = Readonly<{ label: string; value: string }>;

export type ProviderModelList = Readonly<{ models: readonly ModelOption[] }>;

/** Stable renderer-facing failure; native error detail must not reach UI state. */
export const PROVIDER_DISCOVERY_UNAVAILABLE = 'provider-discovery-unavailable';
export const PROVIDER_MODEL_UNAVAILABLE = 'provider-model-unavailable';

const DISCOVERY_HINTS: Readonly<Record<string, string>> = {
  PROVIDER_DISCOVERY_AUTH_FAILED:
    'The provider rejected the credential (401/403). Check the key, login and model entitlement.',
  PROVIDER_DISCOVERY_ENDPOINT_NOT_FOUND:
    'The model-list endpoint returned 404. Check the API URL or enter a documented model ID.',
  PROVIDER_DISCOVERY_RATE_LIMITED: 'The provider rate limit was reached. Retry later.',
  PROVIDER_DISCOVERY_ACCOUNT_REQUIRED: 'Sign in to Tomny before requesting models.',
  PROVIDER_DISCOVERY_PROVIDER_UNAVAILABLE: 'The saved provider is disabled or its credentials are missing.',
  PROVIDER_DISCOVERY_UNSUPPORTED: 'This provider has no supported automatic model list. Enter its documented model ID.',
  PROVIDER_DISCOVERY_TIMEOUT: 'The provider did not respond in time.',
  PROVIDER_DISCOVERY_NETWORK_FAILED: 'Could not connect to the provider.',
  PROVIDER_DISCOVERY_UPSTREAM_FAILED: 'The provider returned a server error.',
  PROVIDER_DISCOVERY_RESPONSE_INVALID: 'The model list response format is not supported.',
  PROVIDER_DISCOVERY_DESTINATION_REJECTED: 'The saved endpoint failed security validation.',
};
class DiscoveryFailure extends Error {
  constructor(readonly code?: string) {
    super(PROVIDER_DISCOVERY_UNAVAILABLE);
  }
}
const unavailable = (code?: string): Error =>
  new DiscoveryFailure(code && Object.hasOwn(DISCOVERY_HINTS, code) ? code : undefined);
export const providerDiscoveryHint = (error: unknown): string =>
  error instanceof DiscoveryFailure && error.code
    ? DISCOVERY_HINTS[error.code]
    : 'Could not load models. Enter a documented model ID or retry.';
export const testSavedProviderModel = async (
  providerId: string,
  model: string
): Promise<ProviderModelTestNativeResult> => {
  try {
    const api = typeof window === 'undefined' ? undefined : window.electronAPI?.providerDiscovery;
    if (!api?.testModel) return { ok: false, code: 'MODEL_TEST_IPC_UNAVAILABLE' };
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      return await Promise.race([api.testModel({ providerId, model, confirmed: true }),new Promise<ProviderModelTestNativeResult>(resolve=>{timer=setTimeout(()=>resolve({ok:false,code:'MODEL_TEST_IPC_TIMEOUT'}),35000);})]);
    } finally {if(timer!==undefined)clearTimeout(timer);}
  } catch {
    return { ok: false, code: 'MODEL_TEST_FAILED' };
  }
};

/**
 * Fetch models for an already-saved provider. The renderer provides only its
 * opaque provider ID; Main resolves any credential and controls network egress.
 */
export const fetchSavedProviderModelList = async (providerId: string): Promise<ProviderModelList> => {
  const providerDiscovery = typeof window === 'undefined' ? undefined : window.electronAPI?.providerDiscovery;
  if (!providerDiscovery) throw unavailable();

  try {
    const result = await providerDiscovery.fetchModels({ providerId });
    if ('code' in result) throw unavailable(result.code);

    return {
      models: result.models.map((model) => ({ label: model, value: model })),
    };
  } catch (error) {
    if (error instanceof DiscoveryFailure) throw error;
    throw unavailable();
  }
};

/**
 * Health is derived only from the native saved-provider discovery result. The
 * checked model remains renderer-local so the preload payload stays provider-ID only.
 */
export const checkSavedProviderModelHealth = async (
  providerId: string,
  model: string
): Promise<
  Readonly<{ healthy: boolean; code?: typeof PROVIDER_DISCOVERY_UNAVAILABLE | typeof PROVIDER_MODEL_UNAVAILABLE }>
> => {
  try {
    const { models } = await fetchSavedProviderModelList(providerId);
    return models.some(({ value }) => value === model)
      ? { healthy: true }
      : { healthy: false, code: PROVIDER_MODEL_UNAVAILABLE };
  } catch {
    return { healthy: false, code: PROVIDER_DISCOVERY_UNAVAILABLE };
  }
};

/**
 * Model discovery is intentionally unavailable while a provider is being
 * created: it has no durable ID and no Main-owned secret yet.
 */
const useModeModeList = (providerId?: string) => {
  return useSWR(providerId ? ['provider-discovery.fetch-models', providerId] : null, () =>
    fetchSavedProviderModelList(providerId!)
  );
};

export default useModeModeList;
