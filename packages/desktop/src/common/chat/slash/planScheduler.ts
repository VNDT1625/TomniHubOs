import { z } from 'zod';
import type { ConversationPlan, PlanExecutionScope } from './planCommand';
import { parentTaskId, scopeLeaves, unmetPlanDependencies, validatePlanDependencies } from './planTree';

/** Resource keys are declarative hints, not a permission grant or verified file identity. */
const resourceKey = z.string().min(3).max(240).regex(/^(?:workspace|app|data|service):[a-z0-9_/-]+(?:\.[a-z0-9_/-]+)*$/iu)
  .refine(key => key.split(':')[1]!.split('/').every(part => part && part !== '.' && part !== '..' && !part.endsWith('.')));
const resourceSchema = z.object({key:resourceKey,access:z.enum(['read','write'])}).strict();
export const taskExecutionSchema = z.object({
  resources:z.array(resourceSchema).max(32),
  capabilities:z.array(z.string().trim().min(1).max(80)).min(1).max(12),
  deliverables:z.array(z.string().trim().min(1).max(240)).min(1).max(8),
    effort:z.enum(['small','medium','large']),
  outputChecks:z.array(z.object({key:resourceKey.refine(key=>key.startsWith('workspace:')),kind:z.enum(['nonempty','json_object','json_array'])}).strict()).max(8).optional(),
}).strict().refine(execution=>(execution.outputChecks??[]).every(check=>execution.resources.some(resource=>resource.access==='write'&&(check.key.toLowerCase()===resource.key.toLowerCase()||check.key.toLowerCase().startsWith(resource.key.toLowerCase()+'/')))), 'Output checks must target declared writable workspace resources');
export type TaskExecution = z.infer<typeof taskExecutionSchema>;
export const PLAN_WORKER_LIMIT = 3;
/** Admission estimate only, not measured model usage or a provider spending limit. */
export const PLAN_WORKER_ESTIMATED_BUDGET = 48000;
export function estimatePlanWorkerTokens(plan:ConversationPlan,taskId:string):number {
  const effort=plan.steps.find(step=>step.id===taskId)?.execution?.effort;
  return effort==='large'?12000:effort==='medium'?6000:3000;
}
export function budgetedPlanMeshCandidates(plan:ConversationPlan,remaining:number):string[]{
  const ids:string[]=[];
  for(const id of parallelMeshCandidates(plan)){
    const estimate=estimatePlanWorkerTokens(plan,id);
    if(estimate>remaining)continue;
    ids.push(id);remaining-=estimate;
  }
  return ids.length>=2?ids:[];
}
export const workerDraftSchema = z.object({content:z.string().trim().min(1).max(8000),createdAt:z.number().finite().nonnegative()}).strict();
export type PlanWorkerDraft = {content:string;createdAt:number};
/** One explicitly approved batch; reuse saved drafts instead of paying twice. */
/** Exact public research resources: no browser mutation, arbitrary connector or external writes. */
export const PLAN_PUBLIC_RESEARCH_TOOLS = ['web_search','article_read','image_search','video_search'] as const;
export function planResearchTools(plan:ConversationPlan,taskId:string):string[]{
  const names=new Set<string>();
  for(let id=taskId;id;id=parentTaskId(id)){
    for(const resource of plan.steps.find(step=>step.id===id)?.execution?.resources??[]){
      if(resource.access==='read'&&PLAN_PUBLIC_RESEARCH_TOOLS.some(name=>resource.key==='service:'+name))names.add(resource.key.slice(8));
    }
  }
  return [...names];
}
export function planMeshResourceEligible(plan:ConversationPlan,taskId:string):boolean{
  for(let id=taskId;id;id=parentTaskId(id)){
    if(plan.steps.find(step=>step.id===id)?.execution?.resources.some(resource=>!resource.key.startsWith('workspace:')&&!(resource.access==='read'&&PLAN_PUBLIC_RESEARCH_TOOLS.some(name=>resource.key==='service:'+name))))return false;
  }
  return true;
}
/** Current native worker boundary: scoped workspace files and exact public read tools. */
export function parallelMeshCandidates(plan:ConversationPlan):string[]{
    const schedule=schedulePlan(plan,{mode:'all'},{maxAgents:PLAN_WORKER_LIMIT,eligible: id=>planMeshResourceEligible(plan,id)});
  return schedule.mode==='propose_multi_agent'?schedule.proposedTaskIds:[];
}
export function parallelWorkerCandidates(plan:ConversationPlan):string[]{
  const schedule=schedulePlan(plan,{mode:'all'},{maxAgents:PLAN_WORKER_LIMIT});
  if(schedule.mode!=='propose_multi_agent')return [];
  const ids=schedule.proposedTaskIds.filter(id=>!plan.steps.find(step=>step.id===id)?.workerDraft);
  return ids.length>=2?ids:[];
}
type Resource = z.infer<typeof resourceSchema>;
export type ScheduleRow = {
  taskId:string; title:string; state:'ready'|'dependency'|'waiting_user'|'blocked'|'running'|'completed'|'skipped';
  prerequisites:string[]; unmet:string[]; parallelEligible:boolean; reason?:'undeclared_dependencies'|'unknown_resources'|'small_task'|'missing_criteria'|'resource_conflict'|'capacity';
  capabilities:string[]; deliverables:string[];
};
export type PlanSchedule = {
  mode:'single'|'propose_multi_agent'|'waiting'|'complete';
  maxAgents:number; proposedTaskIds:string[]; readyCount:number; total:number;
  rows:ScheduleRow[]; nextOffset:number|null;
  advisoryOnly:true;
};
function resourceConflict(a:Resource,b:Resource):boolean {
  const left=a.key.toLowerCase(),right=b.key.toLowerCase();
  return (a.access==='write'||b.access==='write') &&
    (left===right||left.startsWith(right+'/')||right.startsWith(left+'/'));
}
/** A bounded, deterministic recommendation. A future dispatcher must independently
 * verify identities, budgets, permissions, resource leases and atomic checkpoints. */
export function schedulePlan(plan:ConversationPlan,scope:PlanExecutionScope={mode:'all'},options:{maxAgents?:number;offset?:number;limit?:number;eligible?:(taskId:string)=>boolean}={}):PlanSchedule {
  if(!validatePlanDependencies(plan))throw new Error('PLAN_DEPENDENCIES_INVALID');
  const maxAgents=Math.max(1,Math.min(4,Math.trunc(options.maxAgents??3)||1));
  const offset=Math.max(0,Math.trunc(options.offset??0)||0);
  const limit=Math.max(1,Math.min(100,Math.trunc(options.limit??50)||50));
  const byId=new Map(plan.steps.map(step=>[step.id,step]));
  const leaves=scopeLeaves(plan,scope);
  const effective=new Map<string,Resource[]>();
  const rows:ScheduleRow[]=leaves.map(step=>{
    const deps=new Set<string>();
    const resources:Resource[]=[];
    let explicit=true;
    for(let id=step.id;id;id=parentTaskId(id)){
      const node=byId.get(id);
      if(!node||!Array.isArray(node.dependsOn))explicit=false;
      for(const dep of node?.dependsOn??[])deps.add(dep);
      resources.push(...(node?.execution?.resources??[]));
    }
    const unmet=unmetPlanDependencies(plan,step.id);
    const state:ScheduleRow['state']=step.status==='completed'?'completed':step.status==='waiting_user'?'waiting_user':step.status==='blocked'?'blocked':step.status==='running'?'running':step.status==='skipped'?'skipped':unmet.length?'dependency':'ready';
    const execution=taskExecutionSchema.safeParse(step.execution);
    let reason:ScheduleRow['reason'];
    if(!explicit)reason='undeclared_dependencies';
    else if(!execution.success||!execution.data.resources.length)reason='unknown_resources';
    else if(!step.criteria?.length)reason='missing_criteria';
    else if(execution.data.effort==='small')reason='small_task';
    effective.set(step.id,resources);
    return {taskId:step.id,title:step.title,state,prerequisites:[...deps],unmet,parallelEligible:state==='ready'&&!reason,reason,
      capabilities:execution.success?execution.data.capabilities:[],deliverables:execution.success?execution.data.deliverables:[]};
  });
  const ready=rows.filter(row=>row.state==='ready');
  const selected:ScheduleRow[]=[];
  const running=plan.steps.some(step=>step.status==='running');
  // Do not recommend new work while a task is already running with an unverified lease.
  if(!running){
    for(const row of ready){
      if(!row.parallelEligible||options.eligible?.(row.taskId)===false)continue;
      if(selected.length>=maxAgents){row.reason='capacity';row.parallelEligible=false;continue;}
      if(selected.some(other=>(effective.get(other.taskId)??[]).some(a=>(effective.get(row.taskId)??[]).some(b=>resourceConflict(a,b))))){
        row.reason='resource_conflict';row.parallelEligible=false;continue;
      }
      selected.push(row);
    }
  }
  const multi=selected.length>=2;
  const complete=leaves.length>0&&leaves.every(step=>step.status==='completed');
  return {mode:complete?'complete':running||!ready.length?'waiting':multi?'propose_multi_agent':'single',maxAgents,
    proposedTaskIds:running?[]:multi?selected.map(row=>row.taskId):ready.slice(0,1).map(row=>row.taskId),
    readyCount:ready.length,total:rows.length,rows:rows.slice(offset,offset+limit),nextOffset:offset+limit<rows.length?offset+limit:null,advisoryOnly:true};
}
