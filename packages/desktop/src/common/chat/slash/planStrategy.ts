import { z } from 'zod';

export const strategyIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/u);
export const phaseSchema = z.object({
  id: strategyIdSchema, title: z.string().trim().min(1).max(100),
  instruction: z.string().trim().min(1).max(800),
}).strict();
export const strategySchema = z.object({
  id: strategyIdSchema, title: z.string().trim().min(1).max(100),
  phases: z.array(phaseSchema).min(1).max(12),
}).strict().refine(s => new Set(s.phases.map(p => p.id)).size === s.phases.length);
export type PlanningStrategy = z.infer<typeof strategySchema>;
export const BUILTIN_STRATEGIES: readonly PlanningStrategy[] = [
  {id:'coding',title:'Software development',phases:[
    {id:'requirements',title:'Requirements',instruction:'Identify behavior, constraints, acceptance criteria and unresolved requirements.'},
    {id:'architecture',title:'Architecture',instruction:'Inspect existing code and boundaries; outline architecture, interfaces and migrations.'},
    {id:'validation',title:'Validation',instruction:'Specify regression, integration and edge-case tests; distinguish reported results from independent verification.'}]},
  {id:'research',title:'Research',phases:[
    {id:'questions',title:'Research questions',instruction:'Define research questions, scope, and inclusion criteria.'},
    {id:'sources',title:'Source strategy',instruction:'Identify reliable sources, provenance, uncertainty and evidence gaps. Do not invent citations.'},
    {id:'analysis',title:'Analysis and synthesis',instruction:'Define comparison method, evaluation of conflicting evidence, and deliverable validation.'}]},
  {id:'design',title:'Design',phases:[
    {id:'brief',title:'Design brief',instruction:'Capture audience, needs, constraints and accessibility.'},
    {id:'concepts',title:'Concepts and prototype',instruction:'Compare design approaches, deliverables and prototype requirements.'},
    {id:'review',title:'Review',instruction:'Define usability, visual quality and user acceptance checks.'}]},
  {id:'business',title:'Business',phases:[
    {id:'objectives',title:'Business objectives',instruction:'Define stakeholders, target outcomes, assumptions and constraints.'},
    {id:'market',title:'Market and feasibility',instruction:'Identify evidence, market assumptions, costs, risks and alternatives.'},
    {id:'strategy',title:'Execution strategy',instruction:'Specify milestones, resources, measurable outcomes and review gates.'}]},
  {id:'document',title:'Documents',phases:[
    {id:'sources',title:'Sources and audience',instruction:'Identify intended audience, source material, accuracy and citation requirements.'},
    {id:'outline',title:'Outline',instruction:'Define structure, style, formats and deliverables.'},
    {id:'review',title:'Review',instruction:'Define fact checking, editorial review, accessibility and format checks.'}]},
  {id:'automation',title:'Automation',phases:[
    {id:'workflow',title:'Workflow',instruction:'Map trigger, inputs, actions, expected outputs, and human approvals.'},
    {id:'safety',title:'Safety and failure paths',instruction:'Identify permissions, retries, idempotency, cancellation and failure handling.'},
    {id:'validation',title:'Validation',instruction:'Define dry runs, test cases, monitoring and rollback expectations.'}]},
  {id:'mixed',title:'Cross-domain project',phases:[
    {id:'requirements',title:'Goal and requirements',instruction:'Identify each work domain, shared objectives, constraints and unknowns.'},
    {id:'research',title:'Research and decisions',instruction:'Collect relevant evidence, alternatives and cross-domain dependencies.'},
    {id:'approach',title:'Integrated approach',instruction:'Define workstreams, interfaces, deliverables and coordination.'},
    {id:'validation',title:'Validation',instruction:'Specify appropriate review and verification for each domain plus integrated acceptance.'}]},
];
export const planningDocumentSchema = z.object({
  phaseId: strategyIdSchema,
  content: z.string().trim().min(1).max(6000),
}).strict();
export const planPlanningSchema = z.object({
  mode: z.enum(['quick','advanced']),
  strategy: strategySchema.optional(),
  documents: z.array(planningDocumentSchema).max(12).optional(),
}).strict().refine(p => p.mode === 'quick' ? !p.strategy && !p.documents?.length :
  !!p.strategy && (!p.documents || (p.documents.length === p.strategy.phases.length &&
    p.documents.every((d,i) => d.phaseId === p.strategy?.phases[i]?.id))));
export type PlanPlanning = z.infer<typeof planPlanningSchema>;
export type PlanningRequest = { goal: string; mode: 'quick' | 'advanced'; strategyId?: string };
/** Flags are explicit; the ordinary /plan command stays backward compatible. */
export function parsePlanningRequest(input: string): PlanningRequest | null {
  const match = /^\/plan(?:\s+([\s\S]+))?\s*$/u.exec(input.trim());
  if (!match) return null;
  let rest = (match[1] ?? '').trim();
  let mode: PlanningRequest['mode'] = 'quick';
  let strategyId: string | undefined;
  if (/^--(?:quick|advanced)(?:\s|$)/u.test(rest)) {
    const flag = /^--(quick|advanced)(?:\s|$)/u.exec(rest)!;
    mode = flag[1] as PlanningRequest['mode'];
    rest = rest.slice(flag[0].length).trim();
  }
  if (/^--strategy(?:\s|$)/u.test(rest)) {
    const flag = /^--strategy\s+(\S+)(?:\s|$)/u.exec(rest);
    if (!flag || mode !== 'advanced' || !strategyIdSchema.safeParse(flag[1]).success) throw new Error('PLAN_STRATEGY_INVALID');
    strategyId = flag[1];
    rest = rest.slice(flag[0].length).trim();
  }
  if (rest.startsWith('--')) throw new Error('PLAN_OPTION_INVALID');
  return {goal:rest,mode,strategyId};
}
export function resolveBuiltinStrategy(id: string): PlanningStrategy | undefined {
  const strategy = BUILTIN_STRATEGIES.find(s=>s.id===id);
  return strategy ? structuredClone(strategy) : undefined;
}
/** Conservative local default; explicit selection always takes priority. */
export function suggestPlanningStrategy(goal: string): PlanningStrategy {
  const normalized = goal.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
  const matches: Array<[string, RegExp]> = [
    ['coding', /\b(code|backend|frontend|api|debug|lap trinh|ma nguon|phan mem)\b/u],
    ['research', /\b(research|nghien cuu|khao sat|phan tich du lieu)\b/u],
    ['design', /\b(design|thiet ke|prototype|logo|giao dien)\b/u],
    ['business', /\b(business|kinh doanh|marketing|thi truong|doanh thu)\b/u],
    ['document', /\b(document|bao cao|tai lieu|slide|thuyet trinh)\b/u],
    ['automation', /\b(automation|tu dong hoa|workflow|lich trinh)\b/u],
  ];
  const found = matches.filter(([,pattern])=>pattern.test(normalized));
  return resolveBuiltinStrategy(found.length === 1 ? found[0]![0] : 'mixed')!;
}
export function strategyPrompt(strategy: PlanningStrategy): string {
  return strategy.title + '\n' + strategy.phases.map(p => p.id + ' — ' + p.title + ': ' + p.instruction).join('\n');
}
