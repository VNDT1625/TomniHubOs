/** Conversation-scoped, approval-gated Agent plan contract (not the IDE spec Planning Mode). */
export type ConversationPlanStep = {
  id: string;
  title: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
};
export type ConversationPlan = {
  version: 1;
  goal: string;
  revision: number;
  status: 'drafting' | 'awaiting_approval' | 'approved' | 'executing' | 'awaiting_verification' | 'completed' | 'failed' | 'rejected';
  steps: ConversationPlanStep[];
  successCriteria: string[];
  updatedAt: number;
  error?: string;
};
const MAX_GOAL = 2000;
const MAX_STEPS = 12;
const MAX_LABEL = 240;
export const parsePlanSlash = (input: string): string | null => {
  const match = /^\/plan(?:\s+([\s\S]+))?\s*$/u.exec(input.trim());
  return match ? (match[1]?.trim() ?? '') : null;
};
export const isPlanRun = (input: string): boolean => /^\/plan-run\s*$/u.test(input.trim());
export const planFromExtra = (extra: unknown): ConversationPlan | null => {
  if (!extra || typeof extra !== 'object') return null;
  const value = (extra as { tomny_plan?: unknown }).tomny_plan;
  if (!value || typeof value !== 'object') return null;
  const plan = value as ConversationPlan;
  if (plan.version !== 1 || typeof plan.goal !== 'string' || !Array.isArray(plan.steps) ||
      !Array.isArray(plan.successCriteria) || !Number.isInteger(plan.revision) ||
      !['drafting','awaiting_approval','approved','executing','awaiting_verification','completed','failed','rejected'].includes(plan.status)) return null;
  return plan;
};
export const draftPlan = (goal: string, revision = 1): ConversationPlan => {
  const clean = goal.trim();
  if (!clean || clean.length > MAX_GOAL) throw new Error('PLAN_GOAL_INVALID');
  return { version: 1, goal: clean, revision, status: 'drafting', steps: [], successCriteria: [], updatedAt: Date.now() };
};
/** Model output is data, never authority. Reject incomplete/malformed plans instead of pretending they were approved. */
export const parseProposedPlan = (text: string, draft: ConversationPlan): ConversationPlan => {
  const block = /```(?:json)?\s*([\s\S]*?)\s*```/iu.exec(text);
  const candidate = (block?.[1] ?? text).trim();
  const begin = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (begin < 0 || end <= begin) throw new Error('PLAN_FORMAT_INVALID');
  let payload: unknown;
  try { payload = JSON.parse(candidate.slice(begin, end + 1)); }
  catch { throw new Error('PLAN_JSON_INVALID'); }
  if (!payload || typeof payload !== 'object') throw new Error('PLAN_FORMAT_INVALID');
  const plan = payload as { steps?: unknown; successCriteria?: unknown };
  if (!Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > MAX_STEPS) throw new Error('PLAN_STEPS_INVALID');
  const titles = plan.steps.map((step) => typeof step === 'string' ? step : step && typeof step === 'object' ? (step as {title?:unknown}).title : undefined);
  if (titles.some((t) => typeof t !== 'string' || !t.trim() || t.length > MAX_LABEL)) throw new Error('PLAN_STEP_TITLE_INVALID');
  const criteria = plan.successCriteria;
  if (!Array.isArray(criteria) || criteria.length < 1 || criteria.length > 8 ||
      criteria.some((c) => typeof c !== 'string' || !c.trim() || c.length > MAX_LABEL)) throw new Error('PLAN_CRITERIA_INVALID');
  return {
    ...draft, status: 'awaiting_approval',
    steps: (titles as string[]).map((title, i) => ({ id: String(i + 1), title: title.trim(), status: 'pending' })),
    successCriteria: (criteria as string[]).map((c) => c.trim()),
    updatedAt: Date.now(),
  };
};
export const renderPlanningPrompt = (goal: string): string => [
  '[Tomny approval-gated planning turn]',
  'User objective:', goal,
  'Create a practical implementation plan only. Do not edit files, execute shell commands, write data, run tests or start implementation.',
  'Read-only inspection is allowed if helpful. No existing user approval has been granted.',
  'Return ONLY a JSON object, not markdown or commentary, with shape:',
  '{"steps":[{"title":"Short concrete step"}],"successCriteria":["Verifiable completion criterion"]}',
  'Use 1-12 steps and 1-8 concrete success criteria. The plan will be displayed to the user for approval. Stop after producing the JSON.',
].join('\n');
export const renderExecutionPrompt = (plan: ConversationPlan): string => [
  '[Tomny user-approved plan]', 'The user approved revision ' + plan.revision + ' of the following plan.',
  'Goal: ' + plan.goal,
  ...plan.steps.map((step) => step.id + '. ' + step.title),
  'Success criteria:', ...plan.successCriteria.map((criterion) => '- ' + criterion),
  'Execute within this approved scope, respecting all ordinary permission checks. Do not expand scope silently.',
  'Before starting a planned milestone, emit [[PLAN:<id>:running]] as plain text; after verifying that milestone emit [[PLAN:<id>:completed]].',
  'On a failure emit [[PLAN:<id>:failed]]. Replace <id> with the numeric milestone ID above.',
  'Use available Workflow tools where beneficial. Finish with a summary and verification evidence.',
].join('\n');
/** Progress markers are informative Agent declarations; they never grant privileges. */
export const applyPlanProgress = (plan: ConversationPlan, text: string): ConversationPlan => {
  if (plan.status !== 'executing') return plan;
  const changes = [...text.matchAll(/\[\[PLAN:(\d{1,2}):(running|completed|failed|skipped)\]\]/gu)];
  if (!changes.length) return plan;
  const next = plan.steps.map((step) => ({ ...step }));
  let changed = false;
  for (const match of changes) {
    const step = next.find((item) => item.id === match[1]);
    const status = match[2] as ConversationPlanStep['status'];
    if (step && step.status !== status) { step.status = status; changed = true; }
  }
  return changed ? { ...plan, steps: next, updatedAt: Date.now() } : plan;
};
