import { describe,it,expect,vi } from 'vitest';
import { mkdtemp,rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { draftPlan,parseProposedPlan } from '@/common/chat/slash/planCommand';
import { parallelWorkerCandidates } from '@/common/chat/slash/planScheduler';
import { retryPlanBranch } from '@/common/chat/slash/planLifecycle';
import { resolvePlanWorkerModel,runPlanWorkerBatch } from '@process/resources/plan/parallelPlanWorkers';
import { PlanRun } from '@process/resources/plan/planRun';
import { ProjectPlanStore } from '@process/resources/plan/projectPlanStore';
import type { AgentChat } from '@process/services/agentChat';

const model='app-provider:fixture:exact-model';
function planFixture(){
  const steps=['First draft','Second draft','Third draft','Final synthesis'].map((title,i)=>({id:String(i+1),title,dependsOn:i===3?['1','2','3']:[],criteria:['Review output'],execution:{resources:[{key:'workspace:output'+i,access:'write'}],capabilities:['drafting'],deliverables:[title],effort:'medium'}}));
  return {...parseProposedPlan(JSON.stringify({steps,successCriteria:['Reviewed deliverables']}),draftPlan('Create project')),projectPlanId:randomUUID(),status:'approved' as const};
}
describe('Governed parallel Plan drafts',()=>{
  it('accepts an exact model but refuses CLI or automatic fallback',()=>{
    expect(resolvePlanWorkerModel(model)).toBe('tomny-provider:fixture/exact-model');
    expect(resolvePlanWorkerModel('claude')).toBeUndefined();
    expect(resolvePlanWorkerModel('app-provider:%ZZ:test')).toBeUndefined();
  });
  it('runs independent scoped model calls concurrently, then merges once without completing tasks',async()=>{
    const plan=planFixture();
    const persist=vi.fn(async()=>{});
    let concurrent=0,peak=0;
    const calls:string[]=[];
    const chat:AgentChat=async({messages,model:selected})=>{
      expect(selected).toBe('tomny-provider:fixture/exact-model');
      const prompt=JSON.parse(String(messages[1]!.content)) as {taskId:string;context:Array<{id:string}>};
      calls.push(prompt.taskId);
      expect(prompt.context.map(s=>s.id)).toEqual([prompt.taskId]);
      concurrent++;peak=Math.max(peak,concurrent);
      await new Promise(resolve=>setTimeout(resolve,20));
      concurrent--;
      return 'Draft deliverable for '+prompt.taskId;
    };
    const run=new PlanRun(plan,persist,{mode:'all',parallel:true});
    const ids=await run.prepareParallelDrafts(model,new AbortController().signal,()=>{},chat);
    expect(ids).toEqual(['1','2','3']);
    expect(peak).toBe(3);
    expect(calls).not.toContain('4');
    expect(persist).toHaveBeenCalledTimes(1);
    expect(run.snapshot().steps.map(s=>s.status)).toEqual(['pending','pending','pending','pending']);
    expect(run.isFresh()).toBe(false);
    expect((await run.call({operation:'status'})).steps[0]?.workerDraft).toBeUndefined();
    await expect(run.call({operation:'checkpoint',summary:'Reviewed',remaining:'Other tasks',steps:[{id:'1',status:'completed',evidence:'Claim'}]})).rejects.toThrow('PLAN_READ_WORKER_DRAFT_FIRST');
    expect((await run.call({operation:'worker_report',taskId:'1'})).workerReport?.content).toBe('Draft deliverable for 1');
    await expect(run.prepareParallelDrafts(model,new AbortController().signal,()=>{},chat)).rejects.toThrow('PLAN_WORKER_BATCH_UNAVAILABLE');
    const single=new PlanRun(run.snapshot(),async()=>{},{mode:'task',taskId:'1'});
    await expect(single.call({operation:'worker_report',taskId:'2'})).rejects.toThrow('PLAN_WORKER_REPORT_NOT_FOUND');
    expect(await single.prepareParallelDrafts(model,new AbortController().signal,()=>{},chat)).toEqual([]);
    expect(parallelWorkerCandidates(run.snapshot())).toEqual([]);
    const root=await mkdtemp(path.join(tmpdir(),'tomny-workers-'));
    try{
      const store=new ProjectPlanStore();await store.save(root,run.snapshot());
      expect((await store.read(root,plan.projectPlanId)).steps[0]?.workerDraft?.content).toContain('Draft deliverable');
    }finally{await rm(root,{recursive:true,force:true});}
  });
  it('retains successful drafts, rejects invalid output and does not commit on cancellation',async()=>{
    const plan=planFixture();
    const chat:AgentChat=async({messages})=>{
      const id=JSON.parse(String(messages[1]!.content)).taskId;
      if(id==='2')throw new Error('provider rejected');
      if(id==='3')return 'x'.repeat(9000);
      return 'Useful draft';
    };
    const results=await runPlanWorkerBatch(plan,'tomny-provider:fixture/exact-model',new AbortController().signal,chat);
    expect(results.map(r=>[r.taskId,r.draft?.content??r.reason])).toEqual([['1','Useful draft'],['2','failed'],['3','invalid_output']]);
    const controller=new AbortController();
    const persist=vi.fn(async()=>{});
    const run=new PlanRun(plan,persist,{mode:'all',parallel:true});
    const operation=run.prepareParallelDrafts(model,controller.signal,()=>{},async()=>{
      controller.abort();
      return 'Must not be saved';
    });
    await expect(operation).rejects.toThrow();
    expect(persist).not.toHaveBeenCalled();
  });
  it('retry invalidates obsolete worker drafts for the selected task and dependent work',()=>{
    const plan={...planFixture(),status:'completed' as const,steps:planFixture().steps.map(s=>({...s,status:'completed' as const,workerDraft:{content:'Old draft',createdAt:1}}))};
    const next=retryPlanBranch(plan,'1');
    expect(next.steps[0]?.workerDraft).toBeUndefined();
    expect(next.steps[3]?.workerDraft).toBeUndefined();
    expect(next.steps[1]?.workerDraft?.content).toBe('Old draft');
  });
});
