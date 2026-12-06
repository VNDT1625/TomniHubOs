import {describe,it,expect} from 'vitest';
import {draftPlan,parseProposedPlan} from '@/common/chat/slash/planCommand';
import {approvePhase,phasesApproved,retryPlanBranch,reviewPlan,forkProjectPlan,planNeedsReview} from '@/common/chat/slash/planLifecycle';
import {resolveBuiltinStrategy} from '@/common/chat/slash/planStrategy';
import {PlanRun} from '@process/resources/plan/planRun';

const makePlan=()=>parseProposedPlan(JSON.stringify({steps:[{id:'1',title:'Foundation'},{id:'2',title:'Dependent',dependsOn:['1']},{id:'3',title:'Independent'}],successCriteria:['Works']}),draftPlan('Build'));
describe('Plan review and recovery',()=>{
  it('requires ordered phase approval and independent final acceptance',()=>{
    const strategy=resolveBuiltinStrategy('coding')!;
    let plan={...makePlan(),planning:{mode:'advanced' as const,strategy,documents:strategy.phases.map(p=>({phaseId:p.id,content:p.title}))},requireReview:true};
    expect(phasesApproved(plan)).toBe(false);
    expect(()=>approvePhase(plan,'architecture')).toThrow('PLAN_PHASE_APPROVAL_ORDER');
    for(const phase of strategy.phases)plan={...plan,...approvePhase(plan,phase.id)};
    expect(phasesApproved(plan)).toBe(true);
    const finished={...plan,status:'awaiting_verification' as const,steps:plan.steps.map(step=>({...step,status:'completed' as const}))};
    expect(reviewPlan(finished,false,'Improve output').status).toBe('awaiting_verification');
    expect(reviewPlan(finished,true,'Reviewed deliverables').status).toBe('completed');
    expect(()=>reviewPlan({...finished,steps:plan.steps},true,'ok')).toThrow('PLAN_NOT_READY_FOR_REVIEW');
  });
    it('requires final acceptance for Quick plans that declare output checks',()=>{
    const quick=makePlan();
    expect(planNeedsReview(quick)).toBe(false);
    quick.steps[0]!.execution={resources:[{key:'workspace:out.json',access:'write'}],capabilities:['writing'],deliverables:['Output'],effort:'small',outputChecks:[{key:'workspace:out.json',kind:'json_object'}]};
    expect(planNeedsReview(quick)).toBe(true);
  });
  it('forks continuation progress without inheriting trusted execution receipts',()=>{
    const source=makePlan();
    source.steps[0]={...source.steps[0]!,status:'completed',evidence:'Prior report',workerUsage:{totalTokens:100},fileChecks:[{path:'out.json',sha256:'a'.repeat(64),bytes:10,checkedAt:1}]};
    source.steps[1]={...source.steps[1]!,status:'running'};
    const next=forkProjectPlan({...source,status:'executing'},'new-id',2);
    expect(next.status).toBe('awaiting_approval');
    expect(next.requireReview).toBe(true);
    expect(next.steps[0]?.status).toBe('completed');
    expect(next.steps[0]?.fileChecks).toBeUndefined();
    expect(next.steps[0]?.workerUsage).toBeUndefined();
    expect(next.steps[1]?.status).toBe('blocked');
    expect(next.steps[1]?.retryRequired).toBe(true);
    expect(next.checkpoint).toBeUndefined();
  });
  it('retry clears stale results of dependent leaves but preserves independent work',()=>{
    const plan={...makePlan(),status:'completed' as const,steps:makePlan().steps.map(step=>({...step,status:'completed' as const,evidence:'old result'}))};
    const next=retryPlanBranch(plan,'1');
    expect(next.steps.map(step=>step.status)).toEqual(['pending','pending','completed']);
    expect(next.steps[0]?.evidence).toBeUndefined();
    expect(next.steps[2]?.evidence).toBe('old result');
  });
  it('accepts a live answer under the checkpoint lock and invalidates stale stop receipt',async()=>{
    const run=new PlanRun({...makePlan(),status:'approved'},async()=>{});
    const checkpoint={operation:'checkpoint',summary:'Waiting',remaining:'Work'};
    await run.call({...checkpoint,steps:[{id:'1',status:'waiting_user',question:{question:'Choose?',reason:'Need decision'}}]});
    const q=run.snapshot().steps[0]!.question!;
    expect(run.isFresh()).toBe(true);
    await run.answer('1',q.id,'Option A');
    expect(run.snapshot().status).toBe('executing');
    expect(run.snapshot().steps[0]?.question?.answer).toBe('Option A');
        expect(run.isFresh()).toBe(false);
    await expect(run.call({...checkpoint,steps:[{id:'1',status:'completed',evidence:'Applied decision'}]})).rejects.toThrow('PLAN_READ_USER_ANSWER_FIRST');
    await run.call({operation:'status'});
    await run.call({...checkpoint,steps:[{id:'1',status:'completed',evidence:'Applied decision'}]});
    expect(run.snapshot().steps[0]?.status).toBe('completed');
  });
});
