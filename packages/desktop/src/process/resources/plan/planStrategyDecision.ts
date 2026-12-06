import { resolveBuiltinStrategy, suggestPlanningStrategy, type PlanningStrategy } from '@/common/chat/slash/planStrategy';
import { runWorkflowLayaDecision } from '@process/agentRuntime/agentMesh/workflow/workflowLayaDecision';
import { redactCheckpointText } from '@process/experimentalCore/sessionCheckpointStore';
import type { ConversationPlanStep } from '@/common/chat/slash/planCommand';
import type { LayaPredictor } from '@process/services/security/layaSemanticEgressModel';

/** Laya suggests a built-in planning strategy only. It cannot grant tools, change models,
 * or replace an explicit user choice. Unavailable or uncertain predictions fall back locally. */
export async function choosePlanningStrategy(goal:string,signal?:AbortSignal,predictor?:LayaPredictor):Promise<PlanningStrategy>{
  signal?.throwIfAborted();
  const fallback=suggestPlanningStrategy(goal);
  const timeout=AbortSignal.timeout(4500);
  const bounded=signal?AbortSignal.any([signal,timeout]):timeout;
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
        const context=redactCheckpointText(goal).slice(0,1024);
    const groups:Record<string,Record<string,string>>={
      engineering:{coding:'Software development',automation:'Automation and workflows'},
      analysis:{research:'Research and evidence analysis',business:'Business and market strategy'},
      creative:{design:'Design and visual concepts',document:'Documents and presentations'},
    };
    const decide=(choices:Record<string,string>)=>runWorkflowLayaDecision({
      question:'Choose the best planning category for this project goal. Use mixed if unclear or cross-domain.',
      choices,context,minConfidence:0.85
    },new Map(),bounded,predictor);
    const decision=await Promise.race([
      (async()=>{
        const group=await decide({engineering:'Software development or automation',analysis:'Research or business strategy',creative:'Design or document creation',mixed:'Cross-domain or unclear'});
        bounded.throwIfAborted();
        if(group.needsAgent||!group.choice||group.choice==='mixed')return group;
        const choices=groups[group.choice];
        return choices?decide({...choices,mixed:'Cross-domain or unclear'}):null;
      })(),
      new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),4500);})
    ]);
    signal?.throwIfAborted();
    return decision?.choice&&!decision.needsAgent?resolveBuiltinStrategy(decision.choice)??fallback:fallback;
  }catch{
    signal?.throwIfAborted();
    return fallback;
    }finally{if(timer)clearTimeout(timer);}
}

const workerRoles={implementation:'Implement the assigned deliverable; validate changes',research:'Collect and compare reliable evidence; preserve source attribution',review:'Independently inspect the assigned output against criteria; report gaps',creative:'Produce the assigned document or creative deliverable',generalist:'Complete the assigned task without expanding scope'} as const;
export type PlanWorkerRole=keyof typeof workerRoles;
/** Select a role within the user's pinned Agent/model/Harness. Role choice grants no tools. */
export async function choosePlanWorkerRole(step:ConversationPlanStep,signal:AbortSignal,predictor?:LayaPredictor):Promise<PlanWorkerRole>{
  signal.throwIfAborted();
  const capabilities=(step.execution?.capabilities??[]).join(' ').toLowerCase();
  const fallback:PlanWorkerRole=/research|search|evidence/.test(capabilities)?'research':/review|test|verify|audit/.test(capabilities)?'review':/code|implement|develop/.test(capabilities)?'implementation':/design|writ|document/.test(capabilities)?'creative':'generalist';
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(2000)]);
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    const context=redactCheckpointText(JSON.stringify({title:step.title,capabilities:step.execution?.capabilities,deliverables:step.execution?.deliverables})).slice(0,1024);
    const decision=await Promise.race([
      runWorkflowLayaDecision({question:'Choose the most suitable execution role for this approved task, without changing permissions.',choices:workerRoles,context,minConfidence:0.85},new Map(),bounded,predictor),
      new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),2000);})
    ]);
    signal.throwIfAborted();
    return decision?.choice&&!decision.needsAgent&&Object.hasOwn(workerRoles,decision.choice)?decision.choice as PlanWorkerRole:fallback;
  }catch{signal.throwIfAborted();return fallback;}
  finally{if(timer)clearTimeout(timer);}
}
export function planWorkerRoleInstruction(role:PlanWorkerRole):string{return workerRoles[role];}
