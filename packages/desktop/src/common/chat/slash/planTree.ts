import type { ConversationPlan, ConversationPlanStep, PlanExecutionScope } from './planCommand';

export const PLAN_TASK_ID = /^[1-9]\d*(?:\.[1-9]\d*)*$/u;
export const parentTaskId = (id: string): string => id.slice(0, Math.max(0, id.lastIndexOf('.')));
export const inPlanBranch = (id: string, root: string): boolean => id === root || id.startsWith(root + '.');
type LeafStats = { done: number; total: number; first: number; last: number };
type TreeIndex = { byId: Map<string, ConversationPlanStep>; children: Map<string, ConversationPlanStep[]>; leaves: ConversationPlanStep[]; stats: Map<string, LeafStats> };
/** Plans are immutable snapshots. Share one index across UI rows and checkpoint checks. */
const indexes = new WeakMap<ConversationPlan, TreeIndex>();
function index(plan: ConversationPlan): TreeIndex {
  const cached = indexes.get(plan);
  if (cached) return cached;
  const byId = new Map<string, ConversationPlanStep>();
  const children = new Map<string, ConversationPlanStep[]>();
  for (const step of plan.steps) {
    byId.set(step.id, step);
    const parent = parentTaskId(step.id);
    const siblings = children.get(parent);
    if (siblings) siblings.push(step); else children.set(parent, [step]);
  }
  const leaves = plan.steps.filter(step => !children.has(step.id));
  const stats = new Map<string, LeafStats>(leaves.map((step, i) => [step.id, {
    done: Number(step.status === 'completed'), total: 1, first: i, last: i,
  }]));
  for (const step of [...plan.steps].reverse()) {
    const child = children.get(step.id);
    if (!child?.length) continue;
    const result = { done: 0, total: 0, first: Infinity, last: -1 };
    for (const node of child) {
      const value = stats.get(node.id);
      if (!value) continue;
      result.done += value.done; result.total += value.total;
      result.first = Math.min(result.first, value.first); result.last = Math.max(result.last, value.last);
    }
    stats.set(step.id, result);
  }
  const result = { byId, children, leaves, stats };
  indexes.set(plan, result);
  return result;
}
export function planLeafIds(plan: ConversationPlan): Set<string> {
  return new Set(index(plan).leaves.map(step => step.id));
}
export function scopeLeaves(plan: ConversationPlan, scope: PlanExecutionScope): ConversationPlanStep[] {
  const leaves = index(plan).leaves;
  return scope.mode === 'all' ? leaves : leaves.filter(step => inPlanBranch(step.id, scope.taskId));
}
export function planProgress(plan: ConversationPlan, scope: PlanExecutionScope = { mode: 'all' }): { done: number; total: number } {
  const tree = index(plan);
  if (scope.mode === 'task') {
    const value = tree.stats.get(scope.taskId);
    return { done: value?.done ?? 0, total: value?.total ?? 0 };
  }
  return { done: tree.leaves.filter(step => step.status === 'completed').length, total: tree.leaves.length };
}
/** Parent status is derived from leaves, never directly accepted from a checkpoint. */
export function aggregatePlan(plan: ConversationPlan): ConversationPlan {
  const tree = index(plan);
  const byId = new Map(plan.steps.map(step => [step.id, { ...step }]));
  for (const step of [...byId.values()].reverse()) {
    const child = tree.children.get(step.id)?.map(node => byId.get(node.id)!);
    if (!child?.length) continue;
    step.status = child.every(s => s.status === 'completed') ? 'completed' :
      child.some(s => s.status === 'running') ? 'running' :
      child.some(s => s.status === 'waiting_user') ? 'waiting_user' :
      child.some(s => s.status === 'blocked') ? 'blocked' :
      child.some(s => s.status === 'failed') ? 'failed' :
      child.every(s => s.status === 'skipped') ? 'skipped' : 'pending';
    delete step.evidence;
    delete step.resume;
  }
  return { ...plan, steps: [...byId.values()] };
}
/** A branch may start if its external prerequisites are complete. Internal prerequisites
 * are resolved in dependency order and checked at each leaf checkpoint. */
export function unmetPlanDependencies(plan: ConversationPlan, taskId: string): string[] {
  const tree = index(plan);
  const deps = new Set<string>();
  const collect = (id: string): void => {
    for (const dep of tree.byId.get(id)?.dependsOn ?? []) deps.add(dep);
  };
  for (let current = taskId; current; current = parentTaskId(current)) collect(current);
    if (tree.children.has(taskId)) for (const step of plan.steps) if (step.id !== taskId && inPlanBranch(step.id, taskId)) collect(step.id);
  const missing = new Set<string>();
  for (const dep of deps) {
    if (inPlanBranch(dep, taskId)) continue;
    const value = tree.stats.get(dep);
    if (value && value.done === value.total) continue;
    for (const leaf of tree.leaves) {
      if (inPlanBranch(leaf.id, dep) && !inPlanBranch(leaf.id, taskId) && leaf.status !== 'completed') missing.add(leaf.id);
    }
  }
  return [...missing];
}
/** Waiting/blocked work never becomes runnable merely because another task ran. */
export function runnablePlanLeaves(plan: ConversationPlan, scope: PlanExecutionScope): ConversationPlanStep[] {
  return scopeLeaves(plan, scope).filter(step => ['pending','running','failed'].includes(step.status) && !unmetPlanDependencies(plan,step.id).length);
}
export function answerPlanQuestion(plan: ConversationPlan, taskId: string, questionId: string, answer: string): ConversationPlan {
  const clean = answer.trim();
  if (!clean || clean.length > 2400) throw new Error('PLAN_ANSWER_INVALID');
  const task = plan.steps.find(step=>step.id===taskId);
  if (task?.status !== 'waiting_user' || task.question?.id !== questionId || task.question.answer !== undefined) throw new Error('PLAN_QUESTION_STALE');
  return aggregatePlan({...plan, status:plan.status==='executing'?'executing':'awaiting_verification', updatedAt:Date.now(),
    steps:plan.steps.map(step=>step.id===taskId ? {...step,status:'pending' as const,question:{...task.question!,answer:clean,answeredAt:Date.now()}} : step)});
}
/** Earlier prerequisites may reference a leaf or an entire prior branch.
 * Comparing leaf ranges also rejects cycles and inherited dependencies on future work. */
export function validatePlanDependencies(plan: ConversationPlan): boolean {
  const ids = new Set<string>();
  for (const step of plan.steps) {
    const parent = parentTaskId(step.id);
    if (!PLAN_TASK_ID.test(step.id) || ids.has(step.id) || (parent && !ids.has(parent))) return false;
    if (new Set(step.dependsOn ?? []).size !== (step.dependsOn ?? []).length ||
      (step.dependsOn ?? []).some(dep => !ids.has(dep) || inPlanBranch(step.id, dep))) return false;
    ids.add(step.id);
  }
  const tree = index(plan);
  for (const step of plan.steps) {
    const current = tree.stats.get(step.id);
    if (!current?.total) return false;
    for (const dep of step.dependsOn ?? []) {
      const prerequisite = tree.stats.get(dep);
      if (!prerequisite?.total || prerequisite.last >= current.first) return false;
    }
  }
  return true;
}
export function projectPlanForScope(plan: ConversationPlan, scope: PlanExecutionScope): ConversationPlan {
  if (scope.mode === 'all') return plan;
  const tree = index(plan);
  if (!tree.byId.has(scope.taskId)) throw new Error('PLAN_TASK_NOT_FOUND');
  const relevant = new Set<string>();
  const queue: string[] = [];
  const expanded = new Set<string>();
  const add = (id: string): void => {
    if (!relevant.has(id)) { relevant.add(id); queue.push(id); }
  };
  const includeAncestors = (id: string): void => {
    for (let current = id; current; current = parentTaskId(current)) add(current);
  };
  const includeBranch = (root: string): void => {
    const pending = [root];
    while (pending.length) {
      const id = pending.pop()!;
      if (expanded.has(id)) continue;
      expanded.add(id);
      includeAncestors(id);
      for (const child of tree.children.get(id) ?? []) pending.push(child.id);
    }
  };
  includeBranch(scope.taskId);
  for (let i = 0; i < queue.length; i++) {
    for (const dep of tree.byId.get(queue[i]!)?.dependsOn ?? []) includeBranch(dep);
  }
  return { ...plan, activeTaskId: scope.taskId, steps: plan.steps.filter(step => relevant.has(step.id)),
    checkpoint: plan.checkpoint?.taskId === scope.taskId ? plan.checkpoint : undefined };
}
