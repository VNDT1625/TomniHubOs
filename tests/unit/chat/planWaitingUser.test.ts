import { describe,expect,it } from 'vitest';
import { draftPlan,parseProposedPlan,renderExecutionPrompt } from '@/common/chat/slash/planCommand';
import { answerPlanQuestion,planProgress,runnablePlanLeaves } from '@/common/chat/slash/planTree';
import { PlanRun } from '@process/resources/plan/planRun';

describe('Plan human decisions',()=>{
  it('saves a question, continues independent leaves, and resumes only after a human answer',async()=>{
    const plan=parseProposedPlan(JSON.stringify({steps:[{id:'1',title:'Choose direction'},{id:'2',title:'Dependent work',dependsOn:['1']},{id:'3',title:'Independent review'}],successCriteria:['All deliverables reviewed']}),draftPlan('Project'));
    const run=new PlanRun({...plan,status:'approved'},async()=>{});
    const checkpoint={operation:'checkpoint',summary:'Need decision',remaining:'Other work'};
    await run.call({...checkpoint,steps:[{id:'1',status:'waiting_user',question:{question:'Which format?',reason:'Changes output',options:['PDF','HTML'],recommendation:'HTML'}}]});
    expect(run.stopInstruction()).toBeDefined();
    expect(runnablePlanLeaves(run.snapshot(),{mode:'all'}).map(s=>s.id)).toEqual(['3']);
    await expect(run.call({...checkpoint,steps:[{id:'1',status:'completed',evidence:'Invented answer'}]})).rejects.toThrow('PLAN_USER_ANSWER_REQUIRED');
    await expect(run.call({...checkpoint,steps:[{id:'2',status:'completed',evidence:'Premature'}]})).rejects.toThrow('PLAN_TASK_DEPENDENCIES_PENDING');
    await run.call({...checkpoint,steps:[{id:'3',status:'completed',evidence:'Reviewed independently'}]});
    expect(run.stopInstruction()).toBeUndefined();
    const waiting=run.snapshot();
    expect(planProgress(waiting)).toEqual({done:1,total:3});
    const question=waiting.steps[0]!.question!;
    expect(()=>answerPlanQuestion(waiting,'1','stale','PDF')).toThrow('PLAN_QUESTION_STALE');
    const answered=answerPlanQuestion(waiting,'1',question.id,'PDF');
    expect(answered.steps[0]?.status).toBe('pending');
    expect(answered.steps[0]?.question?.answer).toBe('PDF');
    expect(renderExecutionPrompt(answered,{mode:'task',taskId:'1'})).toContain('user decision: Which format? => PDF');
    expect(()=>answerPlanQuestion(answered,'1',question.id,'HTML')).toThrow('PLAN_QUESTION_STALE');
    const resumed=new PlanRun(answered,async()=>{});
    await resumed.call({...checkpoint,steps:[{id:'1',status:'completed',evidence:'PDF created'}]});
    expect(runnablePlanLeaves(resumed.snapshot(),{mode:'all'}).map(s=>s.id)).toEqual(['2']);
  });
  it('does not permit a single-task run to advance unrelated work',async()=>{
    const plan=parseProposedPlan(JSON.stringify({steps:['Ask for approval','Other work'],successCriteria:['Done']}),draftPlan('Project'));
    const run=new PlanRun({...plan,status:'approved'},async()=>{},{mode:'task',taskId:'1'});
    const checkpoint={operation:'checkpoint',summary:'Waiting',remaining:'Need response'};
    await expect(run.call({...checkpoint,steps:[{id:'1',status:'waiting_user'}]})).rejects.toThrow('PLAN_QUESTION_REQUIRED');
    await run.call({...checkpoint,steps:[{id:'1',status:'waiting_user',question:{question:'Approve design?',reason:'User preference'}}]});
    expect(run.stopInstruction()).toBeUndefined();
    expect(run.snapshot().steps[1]?.status).toBe('pending');
    expect(()=>new PlanRun(run.snapshot(),async()=>{},{mode:'task',taskId:'1'})).toThrow('PLAN_TASK_NOT_RUNNABLE');
  });
});
