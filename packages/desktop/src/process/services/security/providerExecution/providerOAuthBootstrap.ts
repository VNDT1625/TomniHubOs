import { app, shell, dialog } from 'electron';
import path from 'node:path';
import {
  isGoogleProjectId,
  isOAuthProviderKind,
  OAUTH_PROVIDER_CATALOG,
  oauthPresetForAccount,
  providerOAuthClientFields,
  type OAuthProviderKind,
} from '@/common/models/providerOAuthCatalog';
import type {
  ProviderOAuthClientConfigInput,
  ProviderOAuthConfiguration,
} from '@/common/types/provider/providerOAuthChannels';
import type { AccountSessionService } from '../accountSession/accountSessionService';
import { createProviderOAuthClient, type ProviderOAuthClient, type ProviderOAuthVault } from './providerOAuthClient';
import { createProviderOAuthLoopbackTransport } from './providerOAuthLoopbackTransport';
import {
  createProviderOAuthClientConfigVault,
  createProviderOAuthVault,
  type ProviderOAuthClientConfigVault,
  type ProviderOAuthUserClientConfig,
} from './providerOAuthVault';
import { createProviderOAuthClientRegistry } from './providerOAuthClientRegistry';
import { createOpenRouterOAuthClient } from './openRouterOAuthClient';
import { createProviderDeviceOAuthClient, type DeviceOAuthInteraction } from './providerDeviceOAuthClient';
import { createKiloDeviceOAuthClient } from './kiloDeviceOAuthClient';
import { createChatGPTOAuthClient, getChatGPTAgentHostId } from './chatgptOAuthClient';
import { createClineOAuthClient } from './clineOAuthClient';
import { createGithubCopilotOAuthClient } from './githubCopilotOAuthClient';
import { createCopilotSdkAccountClient } from './copilotSdkAccountClient';
import { isCopilotSdkAccountId } from '@/common/models/providerOAuthCatalog';
import { createKimchiBrowserOAuthClient } from './kimchiBrowserOAuthClient';
import { createIFlowOAuthClient } from './iflowOAuthClient';
import { createGitLabDuoOAuthClient } from './gitlabDuoOAuthClient';
import { createGlmProjectOAuthClient, validGlmProjectRegistration } from './glmProjectOAuthClient';
import { codeBuddyBrowserRegistration, createCodeBuddyBrowserOAuthClient } from './codeBuddyBrowserOAuthClient';

const OPENAI_PROVIDER_ID = 'openai-oauth';
const configured = (name: string): string | undefined => process.env[name]?.trim() || undefined;
const glmRegistration = () => {
  if (configured('TOMNY_GLM_PROJECT_APPROVED') !== '1') return undefined;
  const d = {
    clientType: configured('TOMNY_GLM_APPROVED_CLIENT_TYPE') ?? '',
    clientVersion: app.getVersion(),
    keyName: configured('TOMNY_GLM_PROJECT_KEY_NAME') ?? '',
  };
  return validGlmProjectRegistration(d) ? d : undefined;
};
export const getGoogleQuotaProject = (): string | undefined => {
  const project = configured('TOMNY_GOOGLE_QUOTA_PROJECT');
  return project && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u.test(project) ? project : undefined;
};

type UserConfigLookup = ReadonlyMap<OAuthProviderKind, ProviderOAuthUserClientConfig>;

const maskClientId = (value: string): string =>
  value.length > 8 ? value.slice(0, 4) + '…' + value.slice(-4) : '••••';

const resolveClientCredentials = (
  kind: OAuthProviderKind,
  userConfigs?: UserConfigLookup
): Readonly<{
  source: 'env' | 'user';
  clientId: string;
  clientSecret?: string;
  quotaProject?: string;
  scope?: string;
}> | undefined => {
  const user = userConfigs?.get(kind);
  const fields = providerOAuthClientFields(kind);
  // A valid personal registration takes precedence over the deployment default.
  // Do not merge secrets, scopes or project IDs from different registrations.
  if (fields && user?.clientId &&
      (fields.clientSecret !== 'required' || user.clientSecret) &&
      (!fields.quotaProject || (user.quotaProject && isGoogleProjectId(user.quotaProject)))) {
    return {
      source: 'user',
      clientId: user.clientId,
      ...(fields.clientSecret && user.clientSecret ? { clientSecret: user.clientSecret } : {}),
      ...(fields.quotaProject && user.quotaProject ? { quotaProject: user.quotaProject } : {}),
      ...(fields.scope && user.scope ? { scope: user.scope } : {}),
    };
  }
  switch (kind) {
    case 'iflow': {
      const envId = configured('TOMNY_IFLOW_OAUTH_CLIENT_ID');
      const envSecret = configured('TOMNY_IFLOW_OAUTH_CLIENT_SECRET');
      if (envId && envSecret) return { source: 'env', clientId: envId, clientSecret: envSecret };
      if (user?.clientId && user.clientSecret)
        return { source: 'user', clientId: user.clientId, clientSecret: user.clientSecret };
      return undefined;
    }
    case 'gitlab': {
      const envId = configured('TOMNY_GITLAB_OAUTH_CLIENT_ID');
      if (envId) return { source: 'env', clientId: envId };
      return user?.clientId ? { source: 'user', clientId: user.clientId } : undefined;
    }
    case 'github': {
      const envId = configured('TOMNY_GITHUB_OAUTH_CLIENT_ID');
      if (envId) return { source: 'env', clientId: envId };
      return user?.clientId ? { source: 'user', clientId: user.clientId } : undefined;
    }
    case 'codex': {
      const envId = configured('TOMNY_OPENAI_OAUTH_CLIENT_ID');
      const envSecret = configured('TOMNY_OPENAI_OAUTH_CLIENT_SECRET');
      if (envId) return { source: 'env', clientId: envId, ...(envSecret ? { clientSecret: envSecret } : {}) };
      return user?.clientId
        ? { source: 'user', clientId: user.clientId, ...(user.clientSecret ? { clientSecret: user.clientSecret } : {}) }
        : undefined;
    }
    case 'nous': {
      const envId = configured('TOMNY_NOUS_OAUTH_CLIENT_ID');
      if (envId) return { source: 'env', clientId: envId };
      return user?.clientId ? { source: 'user', clientId: user.clientId } : undefined;
    }
    case 'gemini-api': {
      const envId = configured('TOMNY_GOOGLE_OAUTH_CLIENT_ID');
      const envSecret = configured('TOMNY_GOOGLE_OAUTH_CLIENT_SECRET');
      const envProject = getGoogleQuotaProject();
      if (envId && envProject)
        return { source: 'env', clientId: envId, ...(envSecret ? { clientSecret: envSecret } : {}), quotaProject: envProject };
      if (user?.clientId && user.quotaProject && isGoogleProjectId(user.quotaProject)) {
        return { source: 'user', clientId: user.clientId, ...(user.clientSecret ? { clientSecret: user.clientSecret } : {}), quotaProject: user.quotaProject };
      }
      return undefined;
    }
    case 'vertex-ai': {
      const envId = configured('TOMNY_GOOGLE_OAUTH_CLIENT_ID');
      const envSecret = configured('TOMNY_GOOGLE_OAUTH_CLIENT_SECRET');
      if (envId) return { source: 'env', clientId: envId, ...(envSecret ? { clientSecret: envSecret } : {}) };
      if (user?.clientId)
        return { source: 'user', clientId: user.clientId, ...(user.clientSecret ? { clientSecret: user.clientSecret } : {}) };
      return undefined;
    }
    case 'xai': {
      const envId = configured('TOMNY_XAI_OAUTH_CLIENT_ID');
      if (envId) return { source: 'env', clientId: envId };
      return user?.clientId ? { source: 'user', clientId: user.clientId } : undefined;
    }
    case 'grok-cli': {
      const envId = configured('TOMNY_GROK_CLI_OAUTH_CLIENT_ID');
      if (envId && configured('TOMNY_GROK_CLI_APPROVED') === '1') return { source: 'env', clientId: envId };
      return user?.clientId ? { source: 'user', clientId: user.clientId } : undefined;
    }
    case 'minimax-code': {
      const envId = configured('TOMNY_MINIMAX_CN_OAUTH_CLIENT_ID');
      if (envId) return { source: 'env', clientId: envId };
      return user?.clientId ? { source: 'user', clientId: user.clientId } : undefined;
    }
    case 'minimax-code-global': {
      const envId = configured('TOMNY_MINIMAX_GLOBAL_OAUTH_CLIENT_ID');
      if (envId) return { source: 'env', clientId: envId };
      return user?.clientId ? { source: 'user', clientId: user.clientId } : undefined;
    }
    case 'kimi': {
      const envId = configured('TOMNY_KIMI_OAUTH_CLIENT_ID');
      const envScope = configured('TOMNY_KIMI_OAUTH_SCOPE');
      if (envId) return { source: 'env', clientId: envId, ...(envScope ? { scope: envScope } : {}) };
      return user?.clientId
        ? { source: 'user', clientId: user.clientId, ...(user.scope ? { scope: user.scope } : {}) }
        : undefined;
    }
    case 'muse': {
      const envId = configured('TOMNY_MUSE_OAUTH_CLIENT_ID');
      const envScope = configured('TOMNY_MUSE_OAUTH_SCOPE');
      if (envId) return { source: 'env', clientId: envId, ...(envScope ? { scope: envScope } : {}) };
      return user?.clientId
        ? { source: 'user', clientId: user.clientId, ...(user.scope ? { scope: user.scope } : {}) }
        : undefined;
    }
    default:
      return undefined;
  }
};

export const isProviderOAuthConfigured = (kind: OAuthProviderKind, userConfigs?: UserConfigLookup): boolean => {
  switch (kind) {
    case 'codebuddy-cn':
      return !!codeBuddyBrowserRegistration('cn');
    case 'codebuddy-intl':
      return !!codeBuddyBrowserRegistration('intl');
    case 'clinepass':
      return configured('TOMNY_CLINEPASS_OAUTH_ENABLED') === '1';
    case 'cline':
    case 'chatgpt':
    case 'openrouter':
      return true;
    case 'kimchi':
      return configured('TOMNY_KIMCHI_BROWSER_AUTH_ENABLED') === '1';
    case 'glm':
      return !!glmRegistration();
    case 'grok-cli':
      return Boolean(resolveClientCredentials('grok-cli', userConfigs));
    case 'kilocode':
      return configured('TOMNY_KILO_DEVICE_AUTH_ENABLED') === '1';
    default:
      return !!resolveClientCredentials(kind, userConfigs);
  }
};
export const providerOAuthConfiguration = (userConfigs?: UserConfigLookup): readonly ProviderOAuthConfiguration[] =>
  OAUTH_PROVIDER_CATALOG.map((p) => {
    const resolved = resolveClientCredentials(p.id, userConfigs);
    return {
      providerId: p.id,
      id: p.id,
      configured: isProviderOAuthConfigured(p.id, userConfigs),
      source: resolved?.source === 'env' ? 'default' : resolved?.source === 'user' ? 'saved' : 'missing',
      ...(resolved ? { maskedClientId: maskClientId(resolved.clientId) } : {}),
      ...(p.id === 'github' ? { sdkImport: true } : {}),
      ...(resolved
        ? {
            clientSource: resolved.source,
            clientIdHint: maskClientId(resolved.clientId),
            ...(resolved.clientSecret ? { hasClientSecret: true } : {}),
            ...(resolved.quotaProject ? { quotaProject: resolved.quotaProject } : {}),
            ...(resolved.scope ? { scope: resolved.scope } : {}),
          }
        : {}),
    };
  });

/** Build the registered provider-specific clients using app-owned registration only. */
export type ProviderOAuthRuntime = Readonly<{
  clients: ReadonlyMap<string, ProviderOAuthClient>;
  configuration(): Promise<readonly ProviderOAuthConfiguration[]>;
  ensureLoaded(): Promise<void>;
  resolveModelCredential(providerId: string): Promise<Readonly<{ credential: string; googleQuotaProject?: string }> | undefined>;
  saveClientConfig(input: ProviderOAuthClientConfigInput): Promise<readonly ProviderOAuthConfiguration[]>;
  clearClientConfig(providerId: OAuthProviderKind): Promise<readonly ProviderOAuthConfiguration[]>;
}>;

export const createProviderOAuthRuntime = (
  accountSession: AccountSessionService,
  options?: { clientConfigVault?: ProviderOAuthClientConfigVault; tokenVault?: ProviderOAuthVault }
): ProviderOAuthRuntime => {
  const actorId = (): string => accountSession.requireOnlineSession().accountId;
  const securityDir = path.join(app.getPath('userData'), 'tomny-security');
  const vault = options?.tokenVault ?? createProviderOAuthVault({ rootDir: securityDir, actorId });
  const clientConfigVault =
    options?.clientConfigVault ?? createProviderOAuthClientConfigVault({ rootDir: securityDir, actorId });
  const userConfigsByActor = new Map<string, Map<OAuthProviderKind, ProviderOAuthUserClientConfig>>();
  const activeUserConfigs = (): UserConfigLookup | undefined => {
    try {
      return userConfigsByActor.get(actorId());
    } catch {
      return undefined;
    }
  };
  const replaceLoadedConfigs = (actor: string, next: Map<OAuthProviderKind, ProviderOAuthUserClientConfig>): void => {
    const previous = userConfigsByActor.get(actor);
    userConfigsByActor.set(actor, next);
    // A cold start may already have cached a deployment-default adapter. Invalidate
    // only registrations that actually changed; keep unrelated active clients.
    for (const { id } of OAUTH_PROVIDER_CATALOG) {
      const before = previous?.get(id);
      const after = next.get(id);
      if (before?.clientId !== after?.clientId ||
          before?.clientSecret !== after?.clientSecret ||
          before?.quotaProject !== after?.quotaProject ||
          before?.scope !== after?.scope) evictKind(id);
    }
  };
  const ensureLoaded = async (): Promise<void> => {
    const actor = actorId();
    try {
      const list = await clientConfigVault.list();
      if (actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      replaceLoadedConfigs(actor, new Map(list.map((c) => [c.kind, c])));
    } catch (error) {
      if (error instanceof Error && error.message === 'Secure credential storage is unavailable.') {
        if (actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
        replaceLoadedConfigs(actor, new Map());
        return;
      }
      throw error;
    }
  };
  const transport = {
    ...createProviderOAuthLoopbackTransport(async (url) => {
      await shell.openExternal(url);
    }),
    actorId,
  };
  const deviceInteraction = (title: string): DeviceOAuthInteraction => ({
    actorId,
    present: async ({ url, code }) => {
      await shell.openExternal(url);
      const answer = await dialog.showMessageBox({
        type: 'info',
        title,
        message: 'Enter this code in the browser: ' + code,
        detail: 'Complete authorization in your browser, then return to Tomny.',
        buttons: ['Continue', 'Cancel'],
        cancelId: 1,
        defaultId: 0,
      });
      if (answer.response !== 0) throw new Error('PROVIDER_OAUTH_CANCELLED');
    },
  });
  const createClient = (id: string): ProviderOAuthClient | undefined => {
    const preset = oauthPresetForAccount(id);
    if (preset?.id === 'github' && isCopilotSdkAccountId(id)) {
      return createCopilotSdkAccountClient(id, vault, actorId, async () => {
        const answer = await dialog.showMessageBox({
          type: 'question',
          title: 'Link GitHub Copilot SDK account',
          message: 'Allow Tomny to use the GitHub account currently signed in through the local Copilot SDK?',
          detail:
            'The SDK retains its own session. Tomny stores the linked account identity only. Model calls may use your Copilot quota. Switching the SDK account requires a new link.',
          buttons: ['Cancel', 'Link account'],
          cancelId: 0,
          defaultId: 0,
        });
        return answer.response === 1;
      });
    }
    const userConfigs = activeUserConfigs();
    if (!preset || !isProviderOAuthConfigured(preset.id, userConfigs)) return undefined;
    const creds = resolveClientCredentials(preset.id, userConfigs);
    switch (preset.id) {
      case 'codebuddy-cn':
      case 'codebuddy-intl': {
        const registration = codeBuddyBrowserRegistration(preset.id === 'codebuddy-cn' ? 'cn' : 'intl');
        return registration
          ? createCodeBuddyBrowserOAuthClient(id, registration, vault, transport, actorId)
          : undefined;
      }
      case 'glm': {
        const registration = glmRegistration();
        return registration ? createGlmProjectOAuthClient(id, registration, vault, transport, actorId) : undefined;
      }
      case 'iflow': {
        if (!creds?.clientSecret) return undefined;
        return createIFlowOAuthClient(id, creds.clientId, creds.clientSecret, vault, transport, actorId);
      }
      case 'kimchi':
        return createKimchiBrowserOAuthClient(id, vault, transport, actorId);
      case 'gitlab': {
        return creds ? createGitLabDuoOAuthClient(id, creds.clientId, vault, transport) : undefined;
      }
      case 'github': {
        if (!creds) return undefined;
        return createGithubCopilotOAuthClient(id, creds.clientId, vault, deviceInteraction(preset.label));
      }
      case 'clinepass':
      case 'cline':
        return createClineOAuthClient(id, vault, deviceInteraction(preset.label));
      case 'chatgpt':
        return createChatGPTOAuthClient(
          id,
          vault,
          transport,
          () => getChatGPTAgentHostId(path.join(app.getPath('userData'), 'tomny-security')),
          actorId
        );
      case 'openrouter':
        return createOpenRouterOAuthClient(id, vault, transport, actorId);
      case 'codex': {
        if (!creds) return undefined;
        return createProviderOAuthClient(
          {
            providerId: id,
            authorizationEndpoint: 'https://auth.openai.com/oauth/authorize',
            tokenEndpoint: 'https://auth.openai.com/oauth/token',
            clientId: creds.clientId,
            ...(creds.clientSecret ? { clientSecret: creds.clientSecret } : {}),
            redirectUri: 'http://127.0.0.1:1455/auth/callback',
            scopes: ['openid', 'profile', 'email', 'offline_access'],
          },
          vault,
          transport
        );
      }
      case 'nous': {
        if (!creds) return undefined;
        return createProviderDeviceOAuthClient(
          {
            providerId: id,
            clientId: creds.clientId,
            scope: 'inference:invoke inference:mint_agent_key',
            deviceEndpoint: 'https://portal.nousresearch.com/api/oauth/device/code',
            tokenEndpoint: 'https://portal.nousresearch.com/api/oauth/token',
            verificationOrigin: 'https://portal.nousresearch.com',
            inferenceKeyEndpoint: 'https://portal.nousresearch.com/api/oauth/agent-key',
          },
          vault,
          {
            actorId,
            present: async ({ url, code }) => {
              await shell.openExternal(url);
              const answer = await dialog.showMessageBox({
                type: 'info',
                title: 'Nous Portal',
                message: 'Enter this code in the browser: ' + code,
                detail: 'Complete authorization in your browser, then return to Tomny.',
                buttons: ['Continue', 'Cancel'],
                cancelId: 1,
                defaultId: 0,
              });
              if (answer.response !== 0) throw new Error('PROVIDER_OAUTH_CANCELLED');
            },
          }
        );
      }
      case 'grok-cli': {
        if (!creds) return undefined;
        return createProviderDeviceOAuthClient(
          {
            providerId: id,
            clientId: creds.clientId,
            scope: 'openid profile email offline_access grok-cli:access api:access',
            deviceEndpoint: 'https://auth.x.ai/oauth2/device/code',
            tokenEndpoint: 'https://auth.x.ai/oauth2/token',
            verificationOrigin: 'https://auth.x.ai',
            verificationOrigins: ['https://grok.com', 'https://accounts.x.ai'],
            requiredScopes: ['grok-cli:access'],
          },
          vault,
          deviceInteraction(preset.label)
        );
      }
      case 'xai': {
        if (!creds) return undefined;
        return createProviderOAuthClient(
          {
            providerId: id,
            clientId: creds.clientId,
            authorizationEndpoint: 'https://auth.x.ai/oauth2/authorize',
            tokenEndpoint: 'https://auth.x.ai/oauth2/token',
            redirectUri: 'http://127.0.0.1:1458/auth/callback',
            scopes: ['openid', 'profile', 'email', 'offline_access', 'api:access'],
          },
          vault,
          transport
        );
      }
      case 'minimax-code':
      case 'minimax-code-global': {
        if (!creds) return undefined;
        const cn = preset.id === 'minimax-code';
        const domain = cn ? 'minimax.cn' : 'minimax.io';
        const account = 'https://account.' + domain;
        return createProviderDeviceOAuthClient(
          {
            providerId: id,
            clientId: creds.clientId,
            scope: 'agent.default',
            audience: 'agent-backend',
            variant: 'minimax',
            deviceEndpoint: account + '/oauth2/device/code',
            tokenEndpoint: account + '/oauth2/token',
            verificationOrigin: account,
            verificationOrigins: ['https://agent.' + domain],
            defaultTokenLifetimeSeconds: 3600,
          },
          vault,
          deviceInteraction(preset.label)
        );
      }
      case 'kilocode': {
        if (configured('TOMNY_KILO_DEVICE_AUTH_ENABLED') !== '1') return undefined;
        return createKiloDeviceOAuthClient(id, vault, deviceInteraction(preset.label));
      }
      case 'kimi': {
        if (!creds) return undefined;
        return createProviderDeviceOAuthClient(
          {
            providerId: id,
            clientId: creds.clientId,
            scope: creds.scope ?? '',
            deviceEndpoint: 'https://auth.kimi.com/api/oauth/device_authorization',
            tokenEndpoint: 'https://auth.kimi.com/api/oauth/token',
            verificationOrigin: 'https://auth.kimi.com',
            verificationOrigins: ['https://www.kimi.com'],
            fallbackVerificationUri: 'https://www.kimi.com/code/authorize_device',
          },
          vault,
          deviceInteraction(preset.label)
        );
      }
      case 'muse': {
        if (!creds) return undefined;
        return createProviderDeviceOAuthClient(
          {
            providerId: id,
            clientId: creds.clientId,
            scope: creds.scope ?? '',
            deviceEndpoint: 'https://auth.meta.com/oidc/device/authorization/',
            tokenEndpoint: 'https://auth.meta.com/oidc/device/token/',
            verificationOrigin: 'https://auth.meta.com',
            verificationOrigins: ['https://www.meta.com', 'https://meta.com', 'https://muse.ai', 'https://www.muse.ai'],
            apiVersion: '1.0.0',
            mintAtLogin: { endpoint: 'https://api.meta.ai/muse-code/key', body: { onboard: false } },
          },
          vault,
          deviceInteraction(preset.label)
        );
      }
      case 'gemini-api':
      case 'vertex-ai': {
        if (!creds || (preset.id === 'gemini-api' && !creds.quotaProject)) return undefined;
        return createProviderOAuthClient(
          {
            providerId: id,
            clientId: creds.clientId,
            clientSecret: creds.clientSecret,
            authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
            tokenEndpoint: 'https://oauth2.googleapis.com/token',
            revokeEndpoint: 'https://oauth2.googleapis.com/revoke',
            redirectUri: 'http://127.0.0.1:1457/auth/callback',
            scopes:
              preset.id === 'vertex-ai'
                ? ['https://www.googleapis.com/auth/cloud-platform']
                : [
                    'https://www.googleapis.com/auth/generative-language.retriever',
                    'https://www.googleapis.com/auth/cloud-platform',
                  ],
            authorizationParameters: { access_type: 'offline', prompt: 'consent select_account' },
          },
          vault,
          transport
        );
      }
    }
  };
  // Saved credentials and the bounded in-memory client cache have independent lifetimes.
  const clients = createProviderOAuthClientRegistry(
    createClient,
    128,
    async (id) => {
      const record = await vault.load(id);
      // The sentinel means the provider did not supply a known expiry.
      return record && !record.registration?.signedOut && record.expiresAt < Number.MAX_SAFE_INTEGER
        ? record.expiresAt
        : undefined;
    },
    async (id) => {
      const record = await vault.load(id);
      if (!record || record.registration?.signedOut) return undefined;
      if (record.sdkBinding) return { label: record.sdkBinding.login, kind: 'username' };
      const email = record.registration?.email;
      // Display verified identity claims only. Other providers may expose only an opaque account ID.
      if (
        email &&
        email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) &&
        !/\p{Cc}/u.test(email) &&
        email !== record.accessToken &&
        email !== record.refreshToken &&
        email !== record.registration?.idToken
      )
        return { label: email, kind: 'email' };
      const account = record.accountId;
      if (
        account &&
        /^[A-Za-z0-9_.:-]{3,512}$/u.test(account) &&
        account !== record.accessToken &&
        account !== record.refreshToken &&
        account !== record.registration?.idToken
      )
        return { label: 'ID · ' + account.slice(-Math.min(8, account.length)), kind: 'account-id' };
      return undefined;
    },
    () => {
      try { return actorId(); } catch { return undefined; }
    }
  );
  const evictKind = (kind: OAuthProviderKind): void => {
    const registry = clients as Map<string, ProviderOAuthClient>;
    for (const id of registry.keys()) {
      if (oauthPresetForAccount(id)?.id === kind) registry.delete(id);
    }
  };
  clients.get(OPENAI_PROVIDER_ID);
  return {
    clients,
    ensureLoaded,
    resolveModelCredential: async (providerId) => {
      const actor = actorId();
      await ensureLoaded();
      if (actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      const preset = oauthPresetForAccount(providerId);
      const registration = preset?.id === 'gemini-api'
        ? resolveClientCredentials('gemini-api', activeUserConfigs())
        : undefined;
      const client = clients.get(providerId);
      if (!client) return undefined;
      const credential = await client.getAccessToken();
      if (actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      return { credential, ...(registration?.quotaProject ? { googleQuotaProject: registration.quotaProject } : {}) };
    },
    configuration: async () => {
      await ensureLoaded();
      return providerOAuthConfiguration(activeUserConfigs());
    },
    saveClientConfig: async (input) => {
      const providerKind = input.providerId;
      if (!isOAuthProviderKind(providerKind)) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_UNSUPPORTED');
      const fields = providerOAuthClientFields(providerKind);
      if (!fields) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_UNSUPPORTED');
      const clientId = input.clientId.trim();
      const clientSecret = input.clientSecret?.trim() || undefined;
      const quotaProject = input.quotaProject?.trim() || undefined;
      const scope = input.scope?.trim() || undefined;
      if (!clientId) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_INVALID');
      if (fields.clientSecret === 'required' && !clientSecret) throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_INVALID');
      if (fields.quotaProject && (!quotaProject || !isGoogleProjectId(quotaProject)))
        throw new Error('PROVIDER_OAUTH_PROJECT_INVALID');
      const actor = actorId();
      await ensureLoaded();
      if (actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      await clientConfigVault.save({
        kind: providerKind,
        clientId,
        ...(fields.clientSecret && clientSecret ? { clientSecret } : {}),
        ...(fields.quotaProject && quotaProject ? { quotaProject } : {}),
        ...(fields.scope && scope ? { scope } : {}),
      });
      if (actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      const map = userConfigsByActor.get(actor) ?? new Map<OAuthProviderKind, ProviderOAuthUserClientConfig>();
      map.set(providerKind, {
        kind: providerKind,
        clientId,
        ...(fields.clientSecret && clientSecret ? { clientSecret } : {}),
        ...(fields.quotaProject && quotaProject ? { quotaProject } : {}),
        ...(fields.scope && scope ? { scope } : {}),
      });
      userConfigsByActor.set(actor, map);
      evictKind(providerKind);
      return providerOAuthConfiguration(map);
    },
    clearClientConfig: async (providerId) => {
      if (!isOAuthProviderKind(providerId) || !providerOAuthClientFields(providerId))
        throw new Error('PROVIDER_OAUTH_CLIENT_CONFIG_UNSUPPORTED');
      const actor = actorId();
      await ensureLoaded();
      if (actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      await clientConfigVault.remove(providerId);
      if (actorId() !== actor) throw new Error('PROVIDER_OAUTH_ACCOUNT_CHANGED');
      const map = userConfigsByActor.get(actor);
      map?.delete(providerId);
      evictKind(providerId);
      return providerOAuthConfiguration(map);
    },
  };
};

/** Build the registered provider-specific clients using app-owned registration only. */
export const createConfiguredProviderOAuthClients = (
  accountSession: AccountSessionService
): ReadonlyMap<string, ProviderOAuthClient> => createProviderOAuthRuntime(accountSession).clients;
export { OPENAI_PROVIDER_ID };
