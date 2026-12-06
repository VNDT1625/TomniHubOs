import { createProviderDeviceOAuthClient, type DeviceOAuthInteraction } from './providerDeviceOAuthClient';
import type { ProviderOAuthClient, ProviderOAuthVault } from './providerOAuthClient';
import { createPinnedProviderDiscoveryFetch } from '../providerDiscovery/providerDiscoveryBridge';

export const isCopilotUserToken = (access: string): boolean => /^(?:gho_|ghu_)[A-Za-z0-9_]{8,16384}$/u.test(access);

/** Verify the authorized GitHub account before saving or reusing a device grant. */
export const validateCopilotIdentity = async (
  access: string,
  signal?: AbortSignal,
  request = createPinnedProviderDiscoveryFetch()
): Promise<string> => {
  if (!isCopilotUserToken(access)) throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  const response = await request(new URL('https://api.github.com/user'), {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + access, Accept: 'application/vnd.github+json', 'User-Agent': 'Tomny' },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('PROVIDER_OAUTH_REAUTH_REQUIRED');
  const data = (await response.json()) as { id?: unknown };
  if (typeof data.id !== 'number' || !Number.isSafeInteger(data.id) || data.id <= 0)
    throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  return String(data.id);
};

/** Device flow for Tomny's own GitHub OAuth application. No borrowed CLI client ID. */
export const createGithubCopilotOAuthClient = (
  providerId: string,
  clientId: string,
  vault: ProviderOAuthVault,
  interaction: DeviceOAuthInteraction,
  validateIdentity = validateCopilotIdentity
): ProviderOAuthClient =>
  createProviderDeviceOAuthClient(
    {
      providerId,
      clientId,
      scope: '',
      deviceEndpoint: 'https://github.com/login/device/code',
      tokenEndpoint: 'https://github.com/login/oauth/access_token',
      verificationOrigin: 'https://github.com',
      allowNonExpiring: true,
      validateIdentity,
    },
    vault,
    interaction
  );
