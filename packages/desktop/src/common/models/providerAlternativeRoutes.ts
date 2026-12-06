/** Supported alternatives for the reference providers that have no direct
 * personal model OAuth adapter. These entries are not OAuth coverage. */
export const REFERENCE_NATIVE_AGENTS = [
  { referenceId: 'qoder', id: 'qoder', name: 'Qoder', command: 'qoder', args: '--acp', login: 'qoder login' },
  {
    referenceId: 'qoder-cn',
    id: 'qoder-cn',
    name: 'Qoder CN',
    command: 'qodercn',
    args: '--acp',
    login: 'qodercn login',
  },
  {
    referenceId: 'gemini-cli',
    id: 'gemini-cli',
    name: 'Gemini CLI',
    command: 'gemini',
    args: '--experimental-acp',
    login: 'gemini',
  },
  {
    referenceId: 'antigravity',
    id: 'antigravity',
    name: 'Antigravity',
    command: 'agy',
    args: 'acp',
    login: 'agy acp --login',
  },
  { referenceId: 'kiro', id: 'kiro', name: 'Kiro', command: 'kiro-cli', args: 'acp', login: 'kiro-cli login' },
  { referenceId: 'cursor', id: 'cursor', name: 'Cursor', command: 'agent', args: 'acp', login: 'agent login' },
  {
    referenceId: 'trae',
    id: 'trae',
    name: 'TraeCode CLI (CN)',
    command: 'traecli',
    args: 'acp serve',
    login: 'traecli login',
  },
  {
    referenceId: 'windsurf',
    id: 'devin-cli',
    name: 'Devin CLI (Windsurf successor)',
    command: 'devin',
    args: 'acp',
    login: 'devin',
  },
] as const;
export const REFERENCE_ALTERNATIVE_ROUTES = {
  claude: {
    route: 'linked-billing',
    detail:
      'Claude Platform organization billing (conditional); personal Claude Code login belongs to the official agent.',
  },
  'gemini-cli': {
    route: 'agent',
    detail: 'Official Gemini CLI; separately, Gemini API / Vertex AI uses project billing.',
  },
  antigravity: { route: 'agent', detail: 'Official harness only; no raw subscription relay.' },
  qoder: { route: 'agent+service-account', detail: 'Official ACP or approved Qoder service-account model transport.' },
  'qoder-cn': {
    route: 'agent+service-account',
    detail: 'China ACP or separately approved China service-account model transport.',
  },
  kiro: { route: 'agent', detail: 'Official Kiro CLI; no direct subscription relay.' },
  cursor: { route: 'agent', detail: 'Official Cursor CLI; no imported IDE credentials.' },
  trae: { route: 'agent', detail: 'Official TraeCode CN CLI only; global distribution not verified.' },
  windsurf: { route: 'agent-successor', detail: 'Devin CLI successor; legacy Windsurf entitlement not verified.' },
  zed: {
    route: 'gateway-client',
    detail:
      'Zed can consume scoped Tomny Gateway keys using its OpenAI-compatible provider settings. This is the reverse direction; no verified Zed-hosted subscription relay.',
  },
} as const;
export type ReferenceAlternativeId = keyof typeof REFERENCE_ALTERNATIVE_ROUTES;
export const getReferenceAlternative = (id: string) =>
  Object.hasOwn(REFERENCE_ALTERNATIVE_ROUTES, id)
    ? REFERENCE_ALTERNATIVE_ROUTES[id as ReferenceAlternativeId]
    : undefined;
export const CLAUDE_LINKED_PLATFORM = 'claude-linked-billing';
export const CLAUDE_LINKED_ID_PREFIX = 'claude-linked-billing:';
export const isClaudeLinkedCandidate = (p: { id: string; platform?: string }) =>
  p.platform === CLAUDE_LINKED_PLATFORM || p.id.startsWith(CLAUDE_LINKED_ID_PREFIX);
