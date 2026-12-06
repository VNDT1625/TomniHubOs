import type { ConversationPlan } from './planCommand';
import { PLAN_TASK_ID, validatePlanDependencies } from './planTree';
import { taskExecutionSchema } from './planScheduler';
import { planPlanningSchema } from './planStrategy';

type Definition = Pick<ConversationPlan, 'goal' | 'successCriteria' | 'planning'> & {
  steps: Array<Pick<ConversationPlan['steps'][number], 'id' | 'title' | 'dependsOn' | 'criteria' | 'execution'>>;
};

/** Markdown is the portable definition. JSON-escaped text fields preserve punctuation and line breaks. */
export function renderPlanMarkdown(plan: Definition): string {
  const hasExecution = plan.steps.some(step=>step.execution!==undefined);
  return ['# Project Plan', '', '## Goal', JSON.stringify(plan.goal), '', '## Tasks',
    ...plan.steps.flatMap(step => {
      const indent = '  '.repeat(step.id.split('.').length - 1);
      return [indent + '- ' + step.id + ' ' + JSON.stringify(step.title),
        ...(step.dependsOn !== undefined && (hasExecution || step.dependsOn.length > 0) ? [indent + '  - Depends: ' + JSON.stringify(step.dependsOn)] : []),
        ...(step.criteria?.length ? [indent + '  - Criteria: ' + JSON.stringify(step.criteria)] : []),
        ...(step.execution ? [indent + '  - Execution: ' + JSON.stringify(step.execution)] : [])];
    }), '', '## Success criteria', ...plan.successCriteria.map(value => '- ' + JSON.stringify(value)), ...(plan.planning ? ['', '## Planning strategy', JSON.stringify(plan.planning)] : []), ''].join('\n');
}
export function parsePlanMarkdown(markdown: string): Definition {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== '# Project Plan' || lines[2] !== '## Goal' || lines[5] !== '## Tasks') throw new Error('PLAN_MARKDOWN_INVALID');
  const goal: unknown = JSON.parse(lines[3] ?? '');
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 2000) throw new Error('PLAN_MARKDOWN_INVALID');
  const steps: Definition['steps'] = [];
  const successCriteria: string[] = [];
    let criteriaSection = false;
  let planningSection = false;
  let planning: ConversationPlan['planning'];
  for (const line of lines.slice(6)) {
    if (!line.trim()) continue;
    if (line === '## Success criteria') { criteriaSection = true; continue; }
        if (line === '## Planning strategy' && criteriaSection && !planningSection) { planningSection = true; continue; }
    if (planningSection) { if (planning) throw new Error('PLAN_MARKDOWN_INVALID'); planning = planPlanningSchema.parse(JSON.parse(line)); continue; }
    if (criteriaSection) {
      if (!line.startsWith('- ')) throw new Error('PLAN_MARKDOWN_INVALID');
      const value: unknown = JSON.parse(line.slice(2));
      if (typeof value !== 'string' || !value.trim() || value.length > 240) throw new Error('PLAN_MARKDOWN_INVALID');
      successCriteria.push(value);
      continue;
    }
    const task = /^\s*- (\S+) (".*")$/u.exec(line);
    if (task && PLAN_TASK_ID.test(task[1]!)) {
      const title: unknown = JSON.parse(task[2]!);
      if (typeof title !== 'string' || !title.trim() || title.length > 240) throw new Error('PLAN_MARKDOWN_INVALID');
      if (line.indexOf('-') !== 2 * (task[1]!.split('.').length - 1)) throw new Error('PLAN_MARKDOWN_INVALID');
      steps.push({ id: task[1]!, title });
      continue;
    }
        const execution = /^\s*- Execution: (\{.*\})$/u.exec(line);
    if(execution){const previous=steps.at(-1);if(!previous||previous.execution)throw new Error('PLAN_MARKDOWN_INVALID');previous.execution=taskExecutionSchema.parse(JSON.parse(execution[1]!));continue;}
    const meta = /^\s*- (Depends|Criteria): (\[.*\])$/u.exec(line);
    const previous = steps.at(-1);
    if (!meta || !previous) throw new Error('PLAN_MARKDOWN_INVALID');
    const values: unknown = JSON.parse(meta[2]!);
    if (!Array.isArray(values) || values.some(value => typeof value !== 'string')) throw new Error('PLAN_MARKDOWN_INVALID');
    const field = meta[1] === 'Depends' ? 'dependsOn' : 'criteria';
    if (previous[field] || (field === 'dependsOn' && values.some(value => !PLAN_TASK_ID.test(value))) ||
      (field === 'criteria' && (values.length > 4 || values.some(value => !value.trim() || value.length > 240)))) throw new Error('PLAN_MARKDOWN_INVALID');
    previous[field] = values;
  }
  if (!criteriaSection || successCriteria.length > 8 ||
    !validatePlanDependencies({ steps: steps.map(step => ({ ...step, status: 'pending' })) } as ConversationPlan)) throw new Error('PLAN_MARKDOWN_INVALID');
  if (planningSection && !planning) throw new Error('PLAN_MARKDOWN_INVALID');
  return { goal, steps, successCriteria, ...(planning ? {planning} : {}) };
}
