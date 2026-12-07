import { bridge } from '@office-ai/platform';
import type { OAuthProviderKind } from '@/common/models/providerOAuthCatalog';
export type ProviderOAuthClientIdSource = 'missing' | 'saved' | 'default';
export type ProviderOAuthConfiguration = Readonly<{
  /** Stable provider key used by the settings UI; never a credential or account token. */
  providerId: OAuthProviderKind;
  /** Backward-compatible catalog key for existing read-only consumers. */
  id: OAuthProviderKind;
  configured: boolean;
  source: ProviderOAuthClientIdSource;
  maskedClientId?: string;
  sdkImport?: boolean;
  /** Backward-compatible metadata; never contains the client ID or secret. */
  clientSource?: 'env' | 'user';
  clientIdHint?: string;
  hasClientSecret?: boolean;
  quotaProject?: string;
  scope?: string;
}>;
export type ProviderOAuthClientConfigInput = Readonly<{
  providerId: OAuthProviderKind;
  clientId: string;
  clientSecret?: string;
  quotaProject?: string;
  scope?: string;
}>;
export type ProviderOAuthClearClientConfigInput = Readonly<{ providerId: OAuthProviderKind }>;

export type ProviderOAuthStatus = 'missing' | 'active' | 'expired' | 'revoked' | 'permission_required';
export type ProviderOAuthBridgeResult<T> = { ok: true; data: T } | { ok: false; error: string };
export type ProviderOAuthRequest = Readonly<{ providerId: string }>;
/** Display metadata only, never an access/refresh credential. */
export type ProviderOAuthIdentity = Readonly<{ label: string; kind: 'email' | 'account-id' | 'username' }>;
export type ProviderOAuthStatusInfo = Readonly<{
  providerId: string;
  status: ProviderOAuthStatus;
  /** Expiry of the stored credential in epoch milliseconds, if known. */
  expiresAt?: number;
  identity?: ProviderOAuthIdentity;
}>;

export type ProviderAccountQuota = Readonly<{
  status: 'reported' | 'unknown' | 'unsupported';
  observedAt: number;
  spend?: Readonly<{ total?: number; daily?: number; weekly?: number; monthly?: number; currency: 'USD' }>;
  windows: readonly Readonly<{
    id: string;
    label: string;
    remaining: number;
    limit: number;
    unit: string;
    resetAt?: string;
  }>[];
}>;

export type ClaudeLinkedStatus = 'disabled' | 'missing' | 'active' | 'refreshable' | 'reauth_required';
export type ClaudeLinkedControl = {
  action: 'status' | 'begin' | 'attach' | 'disconnect' | 'complete';
  callback?: string;
};
export type ClaudeLinkedControlResult = {
  status?: ClaudeLinkedStatus;
  providerId?: string;
  browserOpened?: boolean;
  remoteRevoked?: boolean;
};
export const PROVIDER_OAUTH_CHANNELS = {
  claudeLinked: 'tomny-provider-oauth.claude-linked',
  configuration: 'tomny-provider-oauth.configuration',
  saveClientConfig: 'tomny-provider-oauth.save-client-config',
  clearClientConfig: 'tomny-provider-oauth.clear-client-config',
  begin: 'tomny-provider-oauth.begin',
  cancel: 'tomny-provider-oauth.cancel',
  status: 'tomny-provider-oauth.status',
  disconnect: 'tomny-provider-oauth.disconnect',
  quota: 'tomny-provider-oauth.quota',
} as const;

export const providerOAuthChannels = {
  claudeLinked: bridge.buildProvider<ProviderOAuthBridgeResult<ClaudeLinkedControlResult>, ClaudeLinkedControl>(
    PROVIDER_OAUTH_CHANNELS.claudeLinked
  ),
  configuration: bridge.buildProvider<ProviderOAuthBridgeResult<readonly ProviderOAuthConfiguration[]>, void>(
    PROVIDER_OAUTH_CHANNELS.configuration
  ),
  saveClientConfig: bridge.buildProvider<
    ProviderOAuthBridgeResult<readonly ProviderOAuthConfiguration[]>,
    ProviderOAuthClientConfigInput
  >(PROVIDER_OAUTH_CHANNELS.saveClientConfig),
  clearClientConfig: bridge.buildProvider<
    ProviderOAuthBridgeResult<readonly ProviderOAuthConfiguration[]>,
    ProviderOAuthClearClientConfigInput
  >(PROVIDER_OAUTH_CHANNELS.clearClientConfig),
  quota: bridge.buildProvider<ProviderOAuthBridgeResult<ProviderAccountQuota>, ProviderOAuthRequest>(
    PROVIDER_OAUTH_CHANNELS.quota
  ),
  begin: bridge.buildProvider<
    ProviderOAuthBridgeResult<{ providerId: string; status: ProviderOAuthStatus }>,
    ProviderOAuthRequest
  >(PROVIDER_OAUTH_CHANNELS.begin),
  cancel: bridge.buildProvider<ProviderOAuthBridgeResult<{ cancelled: boolean }>, ProviderOAuthRequest>(
    PROVIDER_OAUTH_CHANNELS.cancel
  ),
  status: bridge.buildProvider<ProviderOAuthBridgeResult<ProviderOAuthStatusInfo>, ProviderOAuthRequest>(
    PROVIDER_OAUTH_CHANNELS.status
  ),
  disconnect: bridge.buildProvider<
    ProviderOAuthBridgeResult<{ providerId: string; remoteRevoked: boolean }>,
    ProviderOAuthRequest
  >(PROVIDER_OAUTH_CHANNELS.disconnect),
};
