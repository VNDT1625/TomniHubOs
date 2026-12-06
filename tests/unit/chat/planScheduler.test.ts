import { describe,expect,it } from 'vitest';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { draftPlan,parseProposedPlan,renderExecutionPrompt } from '@/common/chat/slash/planCommand';
import { schedulePlan,taskExecutionSchema,parallelMeshCandidates,planResearchTools } from '@/common/chat/slash/planScheduler';
import { ProjectPlanStore } from '@process/resources/plan/projectPlanStore';
import { PlanRun } from '@process/resources/plan/planRun';

const execution=(key:string,access:'read'|'write'='write',effort:'small'|'medium'|'large'='medium')=>({
  resources:[{key,access}],capabilities:['research'],deliverables:['reviewed deliverable'],effort,
});
const task=(id:string,dependsOn:string[],key:string,access:'read'|'write'='write')=>({
  id,title:'Task '+id,dependsOn,criteria:['Reviewed'],execution:execution(key,access),
});
const make=(steps:unknown[])=>({...parseProposedPlan(JSON.stringify({steps,successCriteria:['Done']}),draftPlan('Project')),status:'approved' as const,projectPlanId:randomUUID()});
describe('Advisory plan scheduler',()=>{
  it('respects inherited prerequisites, and proposes independent tasks only when ready',()=>{
    const plan=make([task('1',[],'data:brief'),{id:'2',title:'Group',dependsOn:['1']},task('2.1',[],'workspace:src/backend'),task('2.2',[],'workspace:src/frontend'),task('3',['2'],'data:review')]);
    expect(schedulePlan(plan).proposedTaskIds).toEqual(['1']);
    const next={...plan,steps:plan.steps.map(s=>s.id==='1'?{...s,status:'completed' as const}:s)};
    const schedule=schedulePlan(next);
    expect(schedule.mode).toBe('propose_multi_agent');
    expect(schedule.proposedTaskIds).toEqual(['2.1','2.2']);
    expect(schedule.rows.find(r=>r.taskId==='3')?.unmet).toEqual(['2.1','2.2']);
    expect(schedulePlan(next,{mode:'task',taskId:'2.1'}).proposedTaskIds).toEqual(['2.1']);
    expect(schedulePlan(next,{mode:'all'},{maxAgents:1}).mode).toBe('single');
  });
  it('detects directory/file and case-insensitive read/write conflicts, but allows shared reads',()=>{
    const plan=make([task('1',[],'workspace:src/api'),task('2',[],'workspace:Src/API/login.ts','read'),task('3',[],'data:report','read'),task('4',[],'data:report','read')]);
    const schedule=schedulePlan(plan);
    expect(schedule.proposedTaskIds).toEqual(['1','3','4']);
    expect(schedule.rows.find(r=>r.taskId==='2')?.reason).toBe('resource_conflict');
    expect(schedulePlan(plan,{mode:'all'},{maxAgents:2}).proposedTaskIds).toEqual(['1','3']);
    const running={...plan,steps:plan.steps.map(s=>s.id==='1'?{...s,status:'running' as const}:s)};
    expect(schedulePlan(running).proposedTaskIds).toEqual([]);
    expect(schedulePlan(running).mode).toBe('waiting');
  });
    it('includes public research while skipping unsupported external tasks before the capacity cap',()=>{
    const plan=make([task('1',[],'app:browser','write'),task('2',[],'service:web_search','read'),task('3',[],'service:article_read','read'),task('4',[],'workspace:report.md')]);
    expect(parallelMeshCandidates(plan)).toEqual(['2','3','4']);
    expect(planResearchTools(plan,'2')).toEqual(['web_search']);
    const write=make([task('1',[],'service:web_search','write'),task('2',[],'workspace:report.md')]);
    expect(parallelMeshCandidates(write)).toEqual([]);
  });
  it('falls back to sequential for unknown metadata and small tasks, never treats waiting tasks as ready',()=>{
    const plan=make([{id:'1',title:'Legacy'},{...task('2',[],'app:editor'),execution:execution('app:editor','read','small')},task('3',['1'],'data:output')]);
    const schedule=schedulePlan(plan);
    expect(schedule.mode).toBe('single');
    expect(schedule.rows[0]?.reason).toBe('undeclared_dependencies');
    expect(schedule.rows[1]?.reason).toBe('small_task');
    const waiting={...plan,steps:plan.steps.map(s=>s.id==='1'?{...s,status:'waiting_user' as const}:s.id==='2'?{...s,status:'blocked' as const}:s)};
    expect(schedulePlan(waiting).mode).toBe('waiting');
    expect(schedulePlan(waiting).readyCount).toBe(0);
    expect(taskExecutionSchema.safeParse(execution('workspace:src/../secret')).success).toBe(false);
    expect(taskExecutionSchema.safeParse(execution('workspace:C:/secret')).success).toBe(false);
  });
  it('persists execution declarations and exposes scoped advice through Plan Tool without mutation',async()=>{
    const plan=make([task('1',[],'workspace:src/a.ts'),task('2',[],'workspace:src/b.ts')]);
    const root=await mkdtemp(path.join(tmpdir(),'tomny-schedule-'));
    try{
      const store=new ProjectPlanStore();await store.save(root,plan);
      const loaded=await store.read(root,plan.projectPlanId);
      expect(loaded.steps[0]?.execution).toEqual(plan.steps[0]?.execution);
      expect(schedulePlan(loaded).mode).toBe('propose_multi_agent');
      expect(renderExecutionPrompt(loaded)).toContain('Scheduler advisory: propose_multi_agent');
      const run=new PlanRun(loaded,async()=>{throw new Error('Must not persist a read');},{mode:'task',taskId:'1'});
      const result=await run.call({operation:'schedule',maxAgents:4});
      expect(result.schedule?.proposedTaskIds).toEqual(['1']);
      expect(result.schedule?.advisoryOnly).toBe(true);
      expect(run.isFresh()).toBe(false);
    }finally{await rm(root,{recursive:true,force:true});}
  });
});
