import { OAUTH_PROVIDER_CATALOG, type OAuthProviderKind } from './providerOAuthCatalog';
import { getReferenceAlternative } from './providerAlternativeRoutes';
import {
  getApiKeyPresetForAccount,
  REFERENCE_DUAL_AUTH_IDS,
  REFERENCE_HIDDEN_IDS,
  REFERENCE_FREE_LOGIN_IDS,
  REFERENCE_FREE_TIER_LOGIN_IDS,
  API_KEY_ROUTE_NOTE,
} from './providerAuthMethods';

/** Source: vendored 9Router v0.5.123, src/lib/oauth/providers/index.js.
 * Inventory only: this list must never create a connection or enable authentication.
 */
export const ROUTER_REFERENCE_PROVIDERS = [
  ['claude', 'Claude'],
  ['codex', 'OpenAI Codex'],
  ['xai', 'xAI'],
  ['grok-cli', 'Grok CLI'],
  ['muse', 'Muse'],
  ['gemini-cli', 'Gemini CLI'],
  ['antigravity', 'Antigravity'],
  ['iflow', 'iFlow'],
  ['qoder', 'Qoder'],
  ['qoder-cn', 'Qoder CN'],
  ['github', 'GitHub Copilot'],
  ['kiro', 'Kiro'],
  ['cursor', 'Cursor'],
  ['kimi', 'Kimi'],
  ['kilocode', 'KiloCode'],
  ['cline', 'Cline'],
  ['clinepass', 'ClinePass'],
  ['gitlab', 'GitLab Duo'],
  ['codebuddy-cn', 'CodeBuddy CN'],
  ['codebuddy-intl', 'CodeBuddy International'],
  ['kimchi', 'Kimchi'],
  ['trae', 'Trae'],
  ['windsurf', 'Windsurf'],
  ['zed', 'Zed'],
  ['glm', 'Z.ai GLM Coding'],
  ['minimax-code', 'MiniMax Code CN'],
  ['minimax-code-global', 'MiniMax Code Global'],
  ['nous', 'Nous Portal'],
] as const;
export type RouterReferenceId = (typeof ROUTER_REFERENCE_PROVIDERS)[number][0];
export const TOMNY_ADDITIONAL_PROVIDERS = ['chatgpt', 'openrouter', 'gemini-api', 'vertex-ai'] as const;
/** Distinguish confirmed restrictions from a transport that still needs validation. */
export const ROUTER_REFERENCE_BLOCKERS = {
  claude: {
    kind: 'approval',
    detail:
      'Conditional Claude Platform linked billing server and Desktop routes are implemented; approved deployment and live validation remain required. Not Claude Code subscription OAuth.',
    docs: 'https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing',
  },
  'gemini-cli': {
    kind: 'restricted',
    detail:
      'Use the public Gemini API or the supported Gemini CLI agent; direct third-party Code Assist OAuth service access is not allowed.',
    docs: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md',
  },
  antigravity: {
    kind: 'restricted',
    detail:
      'Google allows the official harness through supported interfaces, but not direct use of its OAuth entitlement outside that runtime.',
    docs: 'https://antigravity.google/docs/faq',
  },
  qoder: {
    kind: 'approval',
    detail:
      'Service-account routing requires an approved model URL. The official Qoder ACP preset in Agents & Mesh supports CLI browser sign-in; it is not a model OAuth adapter.',
    docs: 'https://docs.qoder.com/cli/sdk/authentication',
  },
  'qoder-cn': {
    kind: 'approval',
    detail:
      'China service-account routing requires an approved model URL. The official Qoder CN ACP preset in Agents & Mesh uses its own CLI sign-in; it is not a model OAuth adapter.',
    docs: 'https://docs.qoder.cn/en/cloud-agents/quickstart',
  },
  kiro: {
    kind: 'restricted',
    detail:
      'Use Kiro through its supported native or ACP interfaces; subscription relay outside those interfaces is not permitted.',
    docs: 'https://kiro.dev/docs/cli/billing/related-questions/',
  },
  cursor: {
    kind: 'transport',
    detail:
      'The reference imports an IDE session. Use the Cursor ACP preset in Agents & Mesh with native CLI sign-in; it does not provide raw model access or model OAuth parity.',
    docs: 'https://cursor.com/docs/cli/reference/authentication',
  },
  gitlab: {
    kind: 'transport',
    detail: 'Duo chat REST is internal; official external agent integration is not a general model relay API.',
    docs: 'https://docs.gitlab.com/api/chat/',
  },
  'codebuddy-cn': {
    kind: 'approval',
    detail:
      'Conditional regional API-key routing is implemented; provider approval and live verification required. Personal browser OAuth is not implemented.',
    docs: 'https://www.codebuddy.cn/docs/cli/iam',
  },
  'codebuddy-intl': {
    kind: 'approval',
    detail:
      'Conditional international API-key routing is implemented; provider approval and live verification required. Personal browser OAuth is not implemented.',
    docs: 'https://www.codebuddy.ai/docs/cli/iam',
  },
  trae: {
    kind: 'transport',
    detail:
      'No approved third-party model contract has been verified. TraeCode CLI (CN) has a native ACP preset in Agents & Mesh; it is not a model OAuth adapter.',
    docs: 'https://docs.trae.cn/cli_agent-client-protocol',
  },
  windsurf: {
    kind: 'transport',
    detail:
      'No approved Windsurf model contract has been verified. Devin CLI (Windsurf successor) has an ACP preset; this is not legacy subscription or model OAuth parity.',
    docs: 'https://docs.devin.ai/desktop/acp',
  },
  zed: {
    kind: 'transport',
    detail:
      'Zed can consume a scoped Tomny Gateway key as an OpenAI-compatible client; no authorized Zed-hosted model relay has been verified.',
    docs: 'https://zed.dev/docs/ai/use-an-existing-subscription',
  },
  clinepass: {
    kind: 'approval',
    detail:
      'ClinePass SDK credential formatting exists, but the reference registry documents inference HTTP 401 for the extension OAuth lane. Live entitlement and inference verification are required before enabling.',
    docs: 'https://cline.bot/sdk',
  },
  kimi: {
    kind: 'approval',
    detail:
      'Official Kimi Code documentation specifies API keys for third-party development tools. Managed device sign-in is not a public third-party registration contract; use only a provider-approved client.',
    docs: 'https://www.kimi.com/code/docs/en/',
  },
  kilocode: {
    kind: 'approval',
    detail:
      'Official Kilo documentation specifies API keys outside the Kilo client. Device login requires an approved external integration; the conditional adapter is not proof of gateway access.',
    docs: 'https://kilo.ai/docs/getting-started/setup-authentication',
  },
  glm: {
    kind: 'approval',
    detail:
      'Coding Plan API-key access and quota are implemented. The current first-party ZCode OAuth flow uses short-lived project tokens; approved third-party issuance is not verified.',
    docs: 'https://zcode.z.ai/en/docs/configuration',
  },
} as const satisfies Partial<
  Record<RouterReferenceId, { kind: 'approval' | 'restricted' | 'transport'; detail: string; docs?: string }>
>;
export const routerReferenceBlocker = (
  id: RouterReferenceId
): { kind: 'approval' | 'restricted' | 'transport'; detail: string; docs?: string } | undefined =>
  (
    ROUTER_REFERENCE_BLOCKERS as Partial<
      Record<RouterReferenceId, { kind: 'approval' | 'restricted' | 'transport'; detail: string; docs?: string }>
    >
  )[id];
export const referenceCoverage = (configured: ReadonlySet<OAuthProviderKind>) => {
  const rows = ROUTER_REFERENCE_PROVIDERS.map(([id, label]) => {
    const adapter = OAUTH_PROVIDER_CATALOG.find((p) => p.id === id);
    return {
      id,
      label,
      adapter,
      blocker: routerReferenceBlocker(id),
      alternative: getReferenceAlternative(id),
      upstreamCategory: REFERENCE_FREE_LOGIN_IDS.some((x) => x === id)
        ? 'free'
        : REFERENCE_FREE_TIER_LOGIN_IDS.some((x) => x === id)
          ? 'freeTier'
          : 'oauth',
      upstreamDualAuth: REFERENCE_DUAL_AUTH_IDS.some((x) => x === id),
      upstreamHidden: REFERENCE_HIDDEN_IDS.some((x) => x === id),
      keyPreset: getApiKeyPresetForAccount(id),
      keyNote: API_KEY_ROUTE_NOTE[id],
      status: adapter ? (configured.has(adapter.id) ? 'configured' : 'setup-required') : 'not-integrated',
    } as const;
  });
  return {
    rows,
    total: rows.length,
    implemented: rows.filter((p) => p.adapter).length,
    configured: rows.filter((p) => p.status === 'configured').length,
  };
};
export const orderedOAuthPresets = () => {
  const byId = new Map(OAUTH_PROVIDER_CATALOG.map((p) => [p.id, p] as const));
  return [
    ...ROUTER_REFERENCE_PROVIDERS.map(([id]) => byId.get(id as OAuthProviderKind)),
    ...TOMNY_ADDITIONAL_PROVIDERS.map((id) => byId.get(id)),
  ].filter((p): p is (typeof OAUTH_PROVIDER_CATALOG)[number] => !!p);
};
