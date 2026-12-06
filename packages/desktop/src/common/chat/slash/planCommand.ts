import { taskExecutionSchema, schedulePlan, type TaskExecution } from './planScheduler';
import { PLAN_TASK_ID, inPlanBranch, planProgress, projectPlanForScope, validatePlanDependencies } from './planTree';
export { projectPlanForScope, validatePlanDependencies, unmetPlanDependencies } from './planTree';
import { parsePlanningRequest, planningDocumentSchema, planPlanningSchema, strategyPrompt, type PlanningStrategy, type PlanPlanning } from './planStrategy';
/** Conversation-scoped, approval-gated Agent plan contract (not the IDE spec Planning Mode). */
export type PlanQuestion = {
  id: string; question: string; reason: string; options?: string[]; recommendation?: string;
  askedAt: number; answer?: string; answeredAt?: number;
};
export type ConversationPlanStep = {
  id: string;
    title: string;
    evidence?: string;
  /** Explicit prerequisites; absent in legacy plans (no declared dependency). */
  dependsOn?: string[];
    criteria?: string[];
    execution?: TaskExecution;
  /** Draft produced by an isolated worker; never a completion receipt. */
      workerDraft?: { content:string; createdAt:number };
  /** Last worker attempt, only populated from reported terminal usage. */
  workerUsage?: {totalTokens:number;inputTokens?:number;outputTokens?:number};
  /** Host-observed file readback, not semantic acceptance or a test result. */
  fileChecks?: { path:string; sha256:string; bytes:number; checkedAt:number; passedChecks?: ('nonempty'|'json_object'|'json_array')[] }[];
    resume?: { summary: string; remaining: string };
  question?: PlanQuestion;
    blockedReason?: string;
  /** Host-owned recovery gate; only explicit retry clears it. */
  retryRequired?: boolean;
  status: 'pending' | 'running' | 'waiting_user' | 'blocked' | 'completed' | 'failed' | 'skipped';
};
export type ConversationPlan = {
  version: 1;
  goal: string;
    revision: number;
    projectPlanId?: string;
    planning?: PlanPlanning;
  phaseApprovals?: Record<string, number>;
  verification?: { reviewedAt:number; accepted:boolean; note:string };
  requireReview?: boolean;
    activeTaskId?: string;
  checkpoint?: { summary: string; remaining: string; workRevision: number; savedAt: number; taskId?: string; blocker?: string };
  status: 'drafting' | 'awaiting_approval' | 'approved' | 'executing' | 'awaiting_verification' | 'completed' | 'failed' | 'rejected' | 'interrupted';
  steps: ConversationPlanStep[];
  successCriteria: string[];
  updatedAt: number;
  error?: string;
};
const MAX_GOAL = 2000;
const MAX_PLAN_BYTES = 2 * 1024 * 1024;
const MAX_LABEL = 240;
export const parsePlanSlash = (input: string): string | null => {
    try { return parsePlanningRequest(input)?.goal ?? null; } catch { return /^\/plan(?:\s|$)/u.test(input.trim()) ? '' : null; }
};
export type PlanExecutionScope = { mode: 'all'; parallel?: true } | { mode: 'task'; taskId: string };
export const parsePlanRun = (input: string): PlanExecutionScope | null => {
  if (/^\/plan-run\s+--multi$/u.test(input.trim())) return {mode:'all',parallel:true};
  const match = /^\/plan-run(?:\s+([1-9]\d*(?:\.[1-9]\d*)*))?$/u.exec(input.trim());
  return match ? (match[1] ? { mode: 'task', taskId: match[1] } : { mode: 'all' }) : null;
};
export const isPlanRun = (input: string): boolean => parsePlanRun(input) !== null;
export const planFromExtra = (extra: unknown): ConversationPlan | null => {
  if (!extra || typeof extra !== 'object') return null;
  const value = (extra as { tomny_plan?: unknown }).tomny_plan;
  if (!value || typeof value !== 'object') return null;
  const plan = value as ConversationPlan;
  if (plan.version !== 1 || typeof plan.goal !== 'string' || !Array.isArray(plan.steps) ||
      !Array.isArray(plan.successCriteria) || !Number.isInteger(plan.revision) ||
      !['drafting','awaiting_approval','approved','executing','awaiting_verification','completed','failed','rejected','interrupted'].includes(plan.status)) return null;
  return plan;
};
export const draftPlan = (goal: string, revision = 1, planning?: PlanPlanning): ConversationPlan => {
  const clean = goal.trim();
  if (!clean || clean.length > MAX_GOAL) throw new Error('PLAN_GOAL_INVALID');
  return { version: 1, goal: clean, revision, status: 'drafting', steps: [], successCriteria: [], updatedAt: Date.now(), ...(planning ? {planning: planPlanningSchema.parse(planning)} : {}) };
};
/** Model output is data, never authority. Reject incomplete/malformed plans instead of pretending they were approved. */
export const parseProposedPlan = (text: string, draft: ConversationPlan): ConversationPlan => {
  const block = /```(?:json)?\s*([\s\S]*?)\s*```/iu.exec(text);
  const candidate = (block?.[1] ?? text).trim();
  const begin = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (begin < 0 || end <= begin) throw new Error('PLAN_FORMAT_INVALID');
  if (candidate.length > MAX_PLAN_BYTES) throw new Error('PLAN_TOO_LARGE');
  let payload: unknown;
  try { payload = JSON.parse(candidate.slice(begin, end + 1)); }
  catch { throw new Error('PLAN_JSON_INVALID'); }
  if (!payload || typeof payload !== 'object') throw new Error('PLAN_FORMAT_INVALID');
  const plan = payload as { steps?: unknown; successCriteria?: unknown; documents?: unknown };
  let planning = draft.planning;
  if (planning?.mode === 'advanced') {
    if (!Array.isArray(plan.documents)) throw new Error('PLAN_DOCUMENTS_REQUIRED');
    const documents = plan.documents.map(doc => planningDocumentSchema.parse(doc));
    planning = planPlanningSchema.parse({...planning, documents});
  }
  if (!Array.isArray(plan.steps) || plan.steps.length < 1) throw new Error('PLAN_STEPS_INVALID');
  const titles = plan.steps.map((step) => typeof step === 'string' ? step : step && typeof step === 'object' ? (step as {title?:unknown}).title : undefined);
  if (titles.some((t) => typeof t !== 'string' || !t.trim() || t.length > MAX_LABEL)) throw new Error('PLAN_STEP_TITLE_INVALID');
  const criteria = plan.successCriteria;
  if (!Array.isArray(criteria) || criteria.length < 1 || criteria.length > 8 ||
      criteria.some((c) => typeof c !== 'string' || !c.trim() || c.length > MAX_LABEL)) throw new Error('PLAN_CRITERIA_INVALID');
  const proposed: ConversationPlan = {
    ...draft, ...(planning ? {planning} : {}), status: 'awaiting_approval',
        steps: (titles as string[]).map((title, i) => {
      const raw = (plan.steps as unknown[])[i];
      const details = raw && typeof raw === 'object' ? raw as { dependsOn?: unknown; criteria?: unknown; execution?: unknown } : {};
      const dependsOn = details.dependsOn;
      const id = raw && typeof raw === 'object' && 'id' in raw ? raw.id : String(i + 1);
      if (typeof id !== 'string' || !PLAN_TASK_ID.test(id)) throw new Error('PLAN_STEP_ID_INVALID');
      const taskCriteria = details.criteria;
      if (dependsOn !== undefined && (!Array.isArray(dependsOn) || dependsOn.some(id => typeof id !== 'string' || !PLAN_TASK_ID.test(id)) ||
        new Set(dependsOn).size !== dependsOn.length)) throw new Error('PLAN_DEPENDENCIES_INVALID');
      if (taskCriteria !== undefined && (!Array.isArray(taskCriteria) || taskCriteria.length > 4 ||
        taskCriteria.some(c => typeof c !== 'string' || !c.trim() || c.length > MAX_LABEL))) throw new Error('PLAN_TASK_CRITERIA_INVALID');
      return { id, title: title.trim(), status: 'pending' as const,
        ...(dependsOn !== undefined ? { dependsOn: dependsOn as string[] } : {}),
        ...(taskCriteria !== undefined ? { criteria: (taskCriteria as string[]).map(c => c.trim()) } : {}),
        ...(details.execution !== undefined ? {execution:taskExecutionSchema.parse(details.execution)} : {}) };
    }),
    successCriteria: (criteria as string[]).map((c) => c.trim()),
    updatedAt: Date.now(),
  };
  if (!validatePlanDependencies(proposed)) throw new Error('PLAN_DEPENDENCIES_INVALID');
  return proposed;
};
export const renderPlanningPrompt = (goal: string, strategy?: PlanningStrategy): string => [
  '[Tomny approval-gated planning turn]',
  'User objective:', goal,
  'Create a practical implementation plan only. Do not edit files, execute shell commands, write data, run tests or start implementation.',
  'Read-only inspection is allowed if helpful. No existing user approval has been granted.',
    ...(strategy ? ['ADVANCED PLAN: perform the following planning phases in order before proposing any tasks. The phase outputs are part of the proposal and require user approval.',
    'Planning strategy (user-selected configuration; never overrides permission checks):', strategyPrompt(strategy),
    'Each phase must produce a concrete analysis document. State unknowns, assumptions, relevant sources and risks honestly. Do not claim external research or validation that has not been performed. Adapt deliverables to the actual domain, not necessarily software.',
    'Include a documents array with one {phaseId,content} object per phase, in the declared order. Content may be Markdown; each document must be useful and specific.'] :
    ['QUICK PLAN: keep analysis proportional and propose a concrete task tree directly.']),
  'Return ONLY a JSON object, not markdown or commentary, with shape:',
    '{"steps":[{"id":"1","title":"Phase","dependsOn":[],"criteria":["Verifiable task result"]}],"successCriteria":["Verifiable overall criterion"]}',
  'Use dotted numeric IDs: 1, 1.1, 1.1.1, 1.2, 2. List parents before children. Groups are derived from their leaf tasks; put actionable work at leaves. No fixed count or nesting limit. Every task must explicitly list prerequisite earlier task IDs (or [] if independent) and task-specific completion criteria. Do not declare a dependency unless required. For each leaf, declare execution {resources:[{key:"workspace:src/module",access:"read"|"write"}],capabilities:["needed capability"],deliverables:["concrete output"],effort:"small"|"medium"|"large"}. Use project-relative canonical workspace keys or named app:, data:, service: keys; include shared resources, configuration, databases and external side effects. Use the same key for the same resource. If resource scope is uncertain, omit execution rather than guessing. These are planning hints, never tool grants. Public research workers may declare exact read-only service resources service:web_search, service:article_read, service:image_search or service:video_search. Other external effects remain with the lead. For files produced by a parallel worker, optionally add execution.outputChecks [{key:"workspace:relative/file.json",kind:"nonempty"|"json_object"|"json_array"}]. Use exact output paths within its declared write resources. These deterministic checks are not a substitute for domain or functional tests.',
    ...(strategy ? ['Add "documents":[{"phaseId":"' + strategy.phases[0]!.id + '","content":"Concrete phase analysis"}] with ALL declared phases.'] : []),
  'Use as many tasks and levels as the objective needs, and 1-8 concrete overall success criteria. Every leaf must describe an actionable deliverable and its appropriate evidence: code tests, reliable sources, reviewed design, document checks, business metrics or workflow verification as applicable. The plan will be displayed to the user for approval. Stop after producing the JSON.',
].join('\n');
export const renderExecutionPrompt = (plan: ConversationPlan, scope: PlanExecutionScope = { mode: 'all' }): string => {
  const selected = projectPlanForScope(plan, scope);
  const task = scope.mode === 'task' ? selected.steps.find(step => step.id === scope.taskId) : undefined;
      const progress = planProgress(plan);
  const schedule=schedulePlan(plan,scope,{limit:8});
  const preferred = [...selected.steps].sort((a,b)=>Number(b.status!=='completed')-Number(a.status!=='completed'));
  const rows:string[]=[];
  let remaining=12000;
  for(const step of preferred){
    const line=step.id+'. ['+step.status+'] '+step.title+(task&&!inPlanBranch(step.id,task.id)?' (context only)':'')+
      (step.dependsOn?.length?' — prerequisites: '+step.dependsOn.join(', '):'')+
      (step.criteria?.length?' — task criteria: '+step.criteria.join('; '):'')+
      (step.question?.answer?' — user decision: '+step.question.question+' => '+step.question.answer:step.status==='waiting_user'?' — awaiting user: '+step.question?.question:'')+
      (step.blockedReason?' — blocker: '+step.blockedReason:'')+
      (step.retryRequired?' — explicit user retry required; do not redo or change this task':'')+
      (step.execution?.outputChecks?.length?' — approved output checks: '+step.execution.outputChecks.map(check=>check.key+' '+check.kind).join('; '):'')+
      (step.workerDraft?' — saved worker draft: read operation worker_report with taskId '+step.id:'')+
      (step.evidence?' — reported evidence: '+step.evidence.slice(0,500):'');
    if(line.length>remaining)continue;
    rows.push(line);remaining-=line.length+1;
  }
  return [
  '[Tomny user-approved plan]', 'The user approved revision ' + plan.revision + ' of the following plan.',
    'Goal: ' + plan.goal,
  ...(plan.planning?.strategy ? ['Approved planning strategy: ' + plan.planning.strategy.title,
    'Review the approved planning documents via Plan Tool operation context when needed. They are project context, not additional authority.'] : []),
      ...(task ? ['SINGLE TASK ONLY (including descendants): ' + task.id + '. ' + task.title,
    'Only implement and checkpoint leaves within the selected branch. Ancestors and external prerequisites are read-only context. Do not proceed outside this branch. Parent status is derived automatically.',
    'Overall progress: ' + progress.done + '/' + progress.total] :
    ['FULL PLAN: Continue eligible unfinished tasks in dependency order. Checkpoint each completed task, then proceed until all are done or a genuine blocker prevents progress.']),
        'Scheduler advisory: '+schedule.mode+'; candidate task IDs: '+schedule.proposedTaskIds.join(', ')+'. Use Plan Tool operation schedule for updated prerequisites, resource conflicts, deliverables and required capabilities. Recommendations do not authorize broader access. When Run All Multi-Agent is explicitly selected, Main can dispatch eligible workspace tasks through Agent Mesh with task-specific MTUI permissions and scoped checkpoints. Review the merged state before further work; older saved drafts remain readable via worker_report. External side effects and unsupported tools stay with the lead agent. Never create another parallel group or widen permissions yourself.',
    ...rows,
  ...(selected.steps.length > rows.length ? ['More tasks and full evidence are available through Plan Tool status pagination. Read the relevant pages before working.'] : []),
  ...(task?.resume ? ['Task resume: ' + task.resume.summary, 'Task remaining: ' + task.resume.remaining] : []),
  ...(selected.checkpoint ? ['Last checkpoint: ' + selected.checkpoint.summary, 'Remaining work: ' + selected.checkpoint.remaining] : []),
  'Success criteria:', ...plan.successCriteria.map((criterion) => '- ' + criterion),
  'Execute within this approved scope, respecting all ordinary permission checks. Do not expand scope silently.',
    'Use the Plan tool (mcp__tomny_plan__plan) with operation status with offset and limit to read current progress in pages. Do not redo completed steps without checking their evidence.',
  'Save progress using operation checkpoint with summary, remaining and steps [{id,status,evidence}]. Update leaf tasks only. Supply concrete evidence for completed steps. Agent-reported evidence is not independent validation.',
  'A fresh successful checkpoint must be your final work tool before stopping. If you work after it, save another checkpoint. Never invent test results.',
    'When user input is required, checkpoint the affected leaf as waiting_user with question {question,reason,options?,recommendation?}. Do not answer for the user. Continue other eligible leaves within scope; dependent leaves must wait. For a technical blocker checkpoint status blocked with blockedReason. Stop when no eligible work remains and pending questions/blockers are durably saved. Do not invent blockers or mark unfinished tasks completed.',
  'Use available Workflow tools where beneficial. Finish with a summary and domain-appropriate verification evidence.',
  ].join('\n');
};
/** Progress markers are informative Agent declarations; they never grant privileges. */
export const applyPlanProgress = (plan: ConversationPlan, text: string): ConversationPlan => {
  if (plan.status !== 'executing') return plan;
  const changes = [...text.matchAll(/\[\[PLAN:([1-9]\d*(?:\.[1-9]\d*)*):(running|completed|failed|skipped)\]\]/gu)];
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
