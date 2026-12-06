/** UI auth classification derived from the reference registry, not its internal
 * OAuth handler file. A declared upstream method is not proof of Tomny support. */
/** Fixed presets cannot inherit a hidden URL from another form selection. */
export const resolveApiKeyPresetEndpoint = (
  presetBase: string | undefined,
  enteredBase: string | undefined,
  allowOverride: boolean
): string => (allowOverride ? enteredBase?.trim() : undefined) || presetBase || '';
export const REFERENCE_DUAL_AUTH_IDS = [
  'xai',
  'muse',
  'qoder',
  'qoder-cn',
  'kimi',
  'clinepass',
  'codebuddy-cn',
  'codebuddy-intl',
  'kimchi',
  'windsurf',
  'glm',
  'nous',
] as const;
export const REFERENCE_HIDDEN_IDS = ['iflow', 'gitlab'] as const;
export const REFERENCE_FREE_LOGIN_IDS = ['gemini-cli', 'kiro'] as const;
export const REFERENCE_FREE_TIER_LOGIN_IDS = ['kimchi', 'nous'] as const;
export const API_KEY_PRESET_BY_ACCOUNT = {
  claude: 'Anthropic',
  codex: 'OpenAI',
  xai: 'xAI',
  muse: 'Meta-Model-API',
  'gemini-cli': 'gemini',
  iflow: 'iFlow-API',
  qoder: 'Qoder-Service',
  'qoder-cn': 'Qoder-CN-Service',
  kimi: 'Kimi-Code-Global',
  kilocode: 'Kilo-Gateway',

  clinepass: 'ClinePass-API',
  'codebuddy-cn': 'CodeBuddy-CN-Key',
  'codebuddy-intl': 'CodeBuddy-Intl-Key',
  kimchi: 'Kimchi-API',
  glm: 'ZAI-Coding-Plan',
  'minimax-code': 'MiniMax',
  'minimax-code-global': 'MiniMax-Global',
  nous: 'Nous-Portal',
  chatgpt: 'OpenAI',
  openrouter: 'OpenRouter',
  'gemini-api': 'gemini',

  'xiaomi-mimo': 'Xiaomi-MiMo',
} as const;
export const getApiKeyPresetForAccount = (id: string): string | undefined =>
  Object.hasOwn(API_KEY_PRESET_BY_ACCOUNT, id)
    ? API_KEY_PRESET_BY_ACCOUNT[id as keyof typeof API_KEY_PRESET_BY_ACCOUNT]
    : undefined;
/** Some keys are subscription-specific, and some official API platforms bill separately.
 * Do not imply that an API-key route uses the same entitlement as a CLI login. */
export const API_KEY_ROUTE_NOTE: Readonly<Record<string, string>> = {
  claude: 'Anthropic API billing is separate from Claude Pro/Max.',
  codex: 'OpenAI API billing is separate from ChatGPT/Codex subscription.',
  chatgpt: 'OpenAI API billing is separate from ChatGPT subscription.',
  'gemini-cli': 'Gemini API billing/quota is separate from Gemini CLI.',
  'minimax-code': 'MiniMax platform API key is not automatically a coding-plan key.',
  'minimax-code-global': 'MiniMax platform API key is not automatically a coding-plan key.',
  qoder: 'Requires a dedicated service-account credential and provider-approved model URL.',
  'qoder-cn': 'Requires a dedicated regional service-account credential and provider-approved model URL.',
  'codebuddy-cn': 'Requires approval for the regional model transport.',
  'codebuddy-intl': 'Requires approval for the regional model transport.',
  kimi: 'Kimi Code keys are for supported coding use. General product inference uses Moonshot API instead.',
  nous: 'Portal API keys use pay-as-you-go credits, not included subscription usage.',
  muse: 'Meta Model API key uses the API platform; Muse Code entitlements are separate.',
  windsurf: 'The reference has a key-based path, but Tomny has no verified authorized model transport.',
  'vertex-ai': 'Project API credentials and billing are separate from CLI subscriptions.',
};
