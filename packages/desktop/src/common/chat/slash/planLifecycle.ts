import type { ConversationPlan } from './planCommand';
import { aggregatePlan, inPlanBranch, planLeafIds, parentTaskId, scopeLeaves } from './planTree';

export function approvePhase(plan:ConversationPlan, phaseId:string):ConversationPlan {
  if(plan.status!=='awaiting_approval'||plan.planning?.mode!=='advanced')throw new Error('PLAN_PHASE_NOT_REVIEWABLE');
  const next=plan.planning.strategy?.phases.find(phase=>!Object.hasOwn(plan.phaseApprovals??{},phase.id));
  if(!next||next.id!==phaseId||!plan.planning.documents?.some(doc=>doc.phaseId===phaseId))throw new Error('PLAN_PHASE_APPROVAL_ORDER');
  return {...plan,phaseApprovals:{...plan.phaseApprovals,[phaseId]:Date.now()},updatedAt:Date.now()};
}
export function phasesApproved(plan:ConversationPlan):boolean {
  return plan.planning?.mode!=='advanced'||Boolean(plan.planning.strategy?.phases.every(phase=>Object.hasOwn(plan.phaseApprovals??{},phase.id)));
}
/** A user-initiated retry resets affected leaves and their transitive dependents.
 * Preserve the immutable task definition; invalidate obsolete results and decisions. */
export function retryPlanBranch(plan:ConversationPlan, taskId:string):ConversationPlan {
  if(!['approved','interrupted','awaiting_verification','completed'].includes(plan.status))throw new Error('PLAN_RETRY_NOT_ALLOWED');
  const selected=scopeLeaves(plan,{mode:'task',taskId});
  if(!selected.length||!selected.some(step=>['completed','blocked','failed','skipped'].includes(step.status)))throw new Error('PLAN_RETRY_NOT_ALLOWED');
  if(selected.some(step=>step.status==='waiting_user'))throw new Error('PLAN_USER_ANSWER_REQUIRED');
  const leaves=planLeafIds(plan);
  const reset=new Set(selected.map(step=>step.id));
  const byId=new Map(plan.steps.map(step=>[step.id,step]));
  for(const step of plan.steps){
    if(!leaves.has(step.id)||reset.has(step.id))continue;
    for(let id=step.id;id;id=parentTaskId(id)){
      const dependencies=byId.get(id)?.dependsOn??[];
      if(dependencies.some(dep=>[...reset].some(leaf=>inPlanBranch(leaf,dep)))){
        reset.add(step.id);break;
      }
    }
  }
  return aggregatePlan({...plan,status:'approved',activeTaskId:undefined,checkpoint:undefined,verification:undefined,error:undefined,
    updatedAt:Date.now(),steps:plan.steps.map(step=>reset.has(step.id)?{...step,status:'pending',retryRequired:undefined,evidence:undefined,fileChecks:undefined,workerUsage:undefined,workerDraft:undefined,question:undefined,blockedReason:undefined,resume:undefined}:step)});
}
/** A crashed worker may have committed MTUI changes without its final Plan checkpoint.
 * Never retry unknown side effects automatically. */
export function recoverInterruptedPlan(plan:ConversationPlan):ConversationPlan {
  if(plan.status!=='executing'&&plan.status!=='interrupted')return plan;
  const leaves=planLeafIds(plan);
  const steps=plan.steps.map(step=>leaves.has(step.id)&&step.status==='running'?{
    ...step,status:'blocked' as const,retryRequired:true,blockedReason:'Execution interrupted; inspect existing changes and explicitly retry before continuing.',evidence:undefined
  }:step);
  return aggregatePlan({...plan,status:'interrupted',activeTaskId:undefined,steps});
}
/** Imported progress is a continuation hint, not a host-owned verification receipt. */
export function forkProjectPlan(source:ConversationPlan,projectPlanId:string,revision:number):ConversationPlan{
  const recovered=recoverInterruptedPlan({...source,status:'interrupted'});
  return aggregatePlan({...recovered,projectPlanId,revision,status:'awaiting_approval',activeTaskId:undefined,
    phaseApprovals:undefined,verification:undefined,requireReview:true,error:undefined,checkpoint:undefined,updatedAt:Date.now(),
    steps:recovered.steps.map((step): ConversationPlan['steps'][number]=>({...step,fileChecks:undefined,workerUsage:undefined,workerDraft:undefined}))});
}
export function planNeedsReview(plan:ConversationPlan):boolean {
  return Boolean(plan.requireReview||plan.steps.some(step=>step.execution?.outputChecks?.length||step.fileChecks?.length));
}
export function reviewPlan(plan:ConversationPlan,accepted:boolean,note:string):ConversationPlan {
  if(plan.status!=='awaiting_verification'||!scopeLeaves(plan,{mode:'all'}).length||!scopeLeaves(plan,{mode:'all'}).every(step=>step.status==='completed'))throw new Error('PLAN_NOT_READY_FOR_REVIEW');
  if(typeof note!=='string'||!note.trim()||note.trim().length>2400)throw new Error('PLAN_REVIEW_NOTE_REQUIRED');
  return {...plan,status:accepted?'completed':'awaiting_verification',verification:{accepted,note:note.trim(),reviewedAt:Date.now()},updatedAt:Date.now()};
}
