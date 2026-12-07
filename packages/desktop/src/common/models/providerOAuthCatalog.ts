import type { IProvider } from '@/common/config/storage';

/** Public metadata only. OAuth client credentials remain Main-owned. */
export const OAUTH_PROVIDER_CATALOG = [
  {
    id: 'codebuddy-cn',
    label: 'CodeBuddy CN (browser sign-in)',
    prefix: 'codebuddy-cn-oauth',
    platform: 'codebuddy-cn-oauth',
    baseUrl: 'https://copilot.tencent.com/v2',
    fullUrl: false,
    flow: 'browser',
    projectRequired: false,
  },
  {
    id: 'codebuddy-intl',
    label: 'CodeBuddy International (browser sign-in)',
    prefix: 'codebuddy-intl-oauth',
    platform: 'codebuddy-intl-oauth',
    baseUrl: 'https://www.codebuddy.ai/v2',
    fullUrl: false,
    flow: 'browser',
    projectRequired: false,
  },
  {
    id: 'gitlab',
    label: 'GitLab Duo (AI Gateway)',
    prefix: 'gitlab-duo-oauth',
    platform: 'gitlab-duo',
    baseUrl: 'https://cloud.gitlab.com/ai/v1/proxy/anthropic/v1/messages',
    fullUrl: true,
    flow: 'pkce',
    projectRequired: false,
  },
  {
    id: 'glm',
    label: 'Z.ai GLM Coding (project token)',
    prefix: 'glm-oauth',
    platform: 'glm-coding',
    baseUrl: 'https://api.z.ai/api/coding/paas/v4',
    fullUrl: false,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'grok-cli',
    label: 'Grok CLI (Grok Build)',
    prefix: 'grok-cli-oauth',
    platform: 'grok-cli',
    baseUrl: 'https://cli-chat-proxy.grok.com/v1/responses',
    fullUrl: true,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'clinepass',
    label: 'ClinePass (subscription)',
    prefix: 'clinepass-oauth',
    platform: 'cline-pass',
    baseUrl: 'https://api.cline.bot/api/v1',
    fullUrl: false,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'iflow',
    label: 'iFlow (Sign in)',
    prefix: 'iflow-oauth',
    platform: 'iflow',
    baseUrl: 'https://apis.iflow.cn/v1',
    fullUrl: false,
    flow: 'browser',
    projectRequired: false,
  },
  {
    id: 'kimchi',
    label: 'Kimchi (browser sign-in)',
    prefix: 'kimchi-oauth',
    platform: 'kimchi',
    baseUrl: 'https://llm.kimchi.dev/openai/v1',
    fullUrl: false,
    flow: 'browser',
    projectRequired: false,
  },
  {
    id: 'github',
    label: 'GitHub Copilot',
    prefix: 'github-copilot-oauth',
    platform: 'github-copilot',
    baseUrl: 'https://api.githubcopilot.com',
    fullUrl: false,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'cline',
    label: 'Cline (Sign in)',
    prefix: 'cline-oauth',
    platform: 'cline',
    baseUrl: 'https://api.cline.bot/api/v1',
    fullUrl: false,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'chatgpt',
    label: 'ChatGPT (Sign in)',
    prefix: 'chatgpt-oauth',
    platform: 'chatgpt-oauth',
    baseUrl: 'https://api.openai.com/v1/responses',
    fullUrl: true,
    flow: 'pkce',
    projectRequired: false,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    prefix: 'openrouter-oauth',
    platform: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    fullUrl: false,
    flow: 'pkce',
    projectRequired: false,
  },
  {
    id: 'codex',
    label: 'OpenAI Codex',
    prefix: 'openai-oauth',
    platform: 'codex',
    baseUrl: 'https://chatgpt.com/backend-api/codex/responses',
    fullUrl: true,
    flow: 'pkce',
    projectRequired: false,
  },
  {
    id: 'nous',
    label: 'Nous Portal',
    prefix: 'nous-oauth',
    platform: 'nous',
    baseUrl: 'https://inference-api.nousresearch.com/v1',
    fullUrl: false,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'gemini-api',
    label: 'Google Gemini API',
    prefix: 'gemini-api-oauth',
    platform: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    fullUrl: false,
    flow: 'pkce',
    projectRequired: false,
  },
  {
    id: 'vertex-ai',
    label: 'Google Vertex AI',
    prefix: 'vertex-ai-oauth',
    platform: 'vertex-oauth',
    baseUrl: 'https://aiplatform.googleapis.com',
    fullUrl: false,
    flow: 'pkce',
    projectRequired: true,
  },
  {
    id: 'xai',
    label: 'xAI Grok API',
    prefix: 'xai-oauth',
    platform: 'xai',
    baseUrl: 'https://api.x.ai/v1',
    fullUrl: false,
    flow: 'pkce',
    projectRequired: false,
  },
  {
    id: 'minimax-code',
    label: 'MiniMax Code CN',
    prefix: 'minimax-code-oauth',
    platform: 'minimax-code',
    baseUrl: 'https://agent.minimax.cn/mavis/api/v1/llm/v1/messages',
    fullUrl: true,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'minimax-code-global',
    label: 'MiniMax Code Global',
    prefix: 'minimax-code-global-oauth',
    platform: 'minimax-code-global',
    baseUrl: 'https://agent.minimax.io/mavis/api/v1/llm/v1/messages',
    fullUrl: true,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'kilocode',
    label: 'Kilo Gateway',
    prefix: 'kilocode-oauth',
    platform: 'kilocode',
    baseUrl: 'https://ai-gateway.kilo.ai/api/v1',
    fullUrl: false,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'kimi',
    label: 'Kimi Code',
    prefix: 'kimi-oauth',
    platform: 'kimi',
    baseUrl: 'https://api.kimi.com/coding/v1/responses',
    fullUrl: true,
    flow: 'device',
    projectRequired: false,
  },
  {
    id: 'muse',
    label: 'Meta Muse Code',
    prefix: 'muse-oauth',
    platform: 'muse',
    baseUrl: 'https://api.meta.ai/v1',
    fullUrl: false,
    flow: 'device',
    projectRequired: false,
  },
] as const;
export type OAuthProviderPreset = (typeof OAUTH_PROVIDER_CATALOG)[number];
export type OAuthProviderKind = OAuthProviderPreset['id'];

export type ProviderOAuthClientFields = Readonly<{
  clientSecret?: 'required' | 'optional';
  quotaProject?: boolean;
  scope?: 'optional';
}>;
export const isOAuthProviderKind = (value: unknown): value is OAuthProviderKind =>
  typeof value === 'string' && OAUTH_PROVIDER_CATALOG.some((p) => p.id === value);
export const providerOAuthClientFields = (kind: OAuthProviderKind): ProviderOAuthClientFields | undefined => {
  switch (kind) {
    case 'codex':
      return { clientSecret: 'optional' };
    case 'github':
    case 'gitlab':
    case 'grok-cli':
    case 'xai':
    case 'nous':
    case 'minimax-code':
    case 'minimax-code-global':
      return {};
    case 'kimi':
    case 'muse':
      return { scope: 'optional' };
    case 'iflow':
      return { clientSecret: 'required' };
    case 'vertex-ai':
      return { clientSecret: 'optional' };
    case 'gemini-api':
      return { clientSecret: 'optional', quotaProject: true };
    default:
      return undefined;
  }
};
const ID_SUFFIX = /^[A-Za-z0-9-]{1,64}$/u;
/** A local SDK link is separate from a Tomny-issued OAuth credential. */
export const isCopilotSdkAccountId = (id: string): boolean => /^github-copilot-oauth:sdk-[A-Za-z0-9-]{1,60}$/u.test(id);
export const isGoogleProjectId = (value: string): boolean => /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u.test(value);
export const vertexOAuthBaseUrl = (project: string): string => {
  if (!isGoogleProjectId(project)) throw new Error('PROVIDER_OAUTH_PROJECT_INVALID');
  return 'https://aiplatform.googleapis.com/v1beta1/projects/' + project + '/locations/global/endpoints/openapi';
};
export const oauthPresetForAccount = (id: string): OAuthProviderPreset | undefined =>
  OAUTH_PROVIDER_CATALOG.find((p) => {
    if (p.id === 'codex' && id === p.prefix) return true;
    return id.startsWith(p.prefix + ':') && ID_SUFFIX.test(id.slice(p.prefix.length + 1));
  });
export const oauthPresetBaseUrl = (preset: OAuthProviderPreset, project = ''): string =>
  preset.id === 'vertex-ai' ? vertexOAuthBaseUrl(project) : preset.baseUrl;
export const matchesOAuthProviderBinding = (
  provider: Pick<IProvider, 'id' | 'platform' | 'auth_type' | 'base_url' | 'is_full_url'>
): boolean => {
  const preset = oauthPresetForAccount(provider.id);
  if (
    !preset ||
    provider.auth_type !== 'oauth' ||
    provider.platform !== preset.platform ||
    Boolean(provider.is_full_url) !== preset.fullUrl
  )
    return false;
  const base = provider.base_url.replace(/\/+$/u, '');
  if (preset.id === 'vertex-ai') {
    const match =
      /^https:\/\/aiplatform\.googleapis\.com\/v1beta1\/projects\/([^/]+)\/locations\/global\/endpoints\/openapi$/u.exec(
        base
      );
    return !!match && isGoogleProjectId(match[1]);
  }
  return base === preset.baseUrl;
};
