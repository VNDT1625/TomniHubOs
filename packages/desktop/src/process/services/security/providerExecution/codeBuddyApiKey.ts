import type { IProvider } from '@/common/config/storage';

const LANES = {
  'codebuddy-cn-key': { base: 'https://copilot.tencent.com/v2', approval: 'TOMNY_CODEBUDDY_CN_API_APPROVED' },
  'codebuddy-intl-key': { base: 'https://www.codebuddy.ai/v2', approval: 'TOMNY_CODEBUDDY_INTL_API_APPROVED' },
} as const;
export type CodeBuddyKeyLane = keyof typeof LANES;
export const codeBuddyKeyLane = (platform: string): CodeBuddyKeyLane | undefined =>
  Object.hasOwn(LANES, platform) ? (platform as CodeBuddyKeyLane) : undefined;

/** Product chat endpoint from vendored 9Router; API-key header from official IAM.
 * Enable only with authorization for direct product inference, not a CLI identity.
 * No borrowed IDE headers, conversation-id spoofing or enterprise client secrets. */
export const requireCodeBuddyKeyBinding = (
  provider: Pick<IProvider, 'platform' | 'base_url' | 'auth_type' | 'is_full_url'>,
  env: Readonly<Record<string, string | undefined>> = process.env
): CodeBuddyKeyLane | undefined => {
  const lane = codeBuddyKeyLane(provider.platform);
  if (!lane) return undefined;
  const d = LANES[lane];
  if (
    env[d.approval] !== '1' ||
    provider.auth_type === 'oauth' ||
    provider.is_full_url ||
    provider.base_url.replace(/\/+$/u, '') !== d.base
  )
    throw new Error('CODEBUDDY_API_TRANSPORT_NOT_APPROVED');
  return lane;
};
export const codeBuddyKeyHeaders = (
  provider: Pick<IProvider, 'platform' | 'base_url' | 'auth_type' | 'is_full_url'>,
  key: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): Record<string, string> => {
  if (
    !requireCodeBuddyKeyBinding(provider, env) ||
    typeof key !== 'string' ||
    key.length === 0 ||
    key.length > 16384 ||
    /[\s\p{Cc}]/u.test(key)
  )
    throw new Error('PROVIDER_OAUTH_TOKEN_INVALID');
  return { 'x-api-key': key };
};
