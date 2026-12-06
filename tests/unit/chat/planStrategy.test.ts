import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BUILTIN_STRATEGIES, parsePlanningRequest, suggestPlanningStrategy } from '@/common/chat/slash/planStrategy';
import { draftPlan, parseProposedPlan, renderPlanningPrompt } from '@/common/chat/slash/planCommand';
import { ProjectPlanStore } from '@process/resources/plan/projectPlanStore';
import { PlanRun } from '@process/resources/plan/planRun';

const dirs:string[]=[];
afterEach(async()=>{await Promise.all(dirs.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));});
describe('Universal planning strategy',()=>{
  it('keeps legacy quick syntax and selects domain-specific or mixed strategy',()=>{
    expect(parsePlanningRequest('/plan Build app')).toEqual({goal:'Build app',mode:'quick',strategyId:undefined});
    expect(parsePlanningRequest('/plan --advanced --strategy research Compare sources')?.strategyId).toBe('research');
    expect(suggestPlanningStrategy('Nghiên cứu tài liệu và thiết kế giao diện').id).toBe('mixed');
    expect(suggestPlanningStrategy('Nghiên cứu thị trường').id).toBe('mixed');
    expect(suggestPlanningStrategy('Lập trình API').id).toBe('coding');
    expect(()=>parsePlanningRequest('/plan --strategy research Goal')).toThrow();
    expect(BUILTIN_STRATEGIES).toHaveLength(7);
  });
  it('requires all advanced phase documents and stores the approved strategy snapshot',async()=>{
    const strategy=suggestPlanningStrategy('Research');
    const draft={...draftPlan('Research',1,{mode:'advanced',strategy}),projectPlanId:randomUUID()};
    const proposed={steps:[{id:'1',title:'Compare findings',criteria:['Sources cited']}],successCriteria:['Accurate conclusion']};
    expect(renderPlanningPrompt(draft.goal,strategy)).toContain('ADVANCED PLAN');
    expect(()=>parseProposedPlan(JSON.stringify(proposed),draft)).toThrow('PLAN_DOCUMENTS_REQUIRED');
    const documents=strategy.phases.map(phase=>({phaseId:phase.id,content:'Analysis of '+phase.title}));
    const plan=parseProposedPlan(JSON.stringify({...proposed,documents}),draft);
    const root=await mkdtemp(path.join(tmpdir(),'tomny-strategy-'));dirs.push(root);
    const store=new ProjectPlanStore();await store.save(root,plan);
    const saved=await store.read(root,plan.projectPlanId!);
    expect(saved.planning).toEqual(plan.planning);
    const file=path.join(root,'.tomny','plans',plan.projectPlanId!,'context',documents[0]!.phaseId+'.md');
    expect(await readFile(file,'utf8')).toContain(documents[0]!.content);
    const run=new PlanRun({...saved,status:'approved'},async()=>{});
    expect((await run.call({operation:'status'})).planning?.documents).toBeUndefined();
    expect((await run.call({operation:'context',phaseId:documents[0]!.phaseId})).context).toEqual(documents[0]);
    await writeFile(file,'tampered');
    await expect(store.assertDefinition(root,plan)).rejects.toThrow('PLAN_CONTEXT_CHANGED');
  });
  it('persists custom declarative strategies and refuses reserved names or path traversal',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-custom-strategy-'));dirs.push(root);
    const store=new ProjectPlanStore();
    const custom={id:'studio-review',title:'Studio review',phases:[{id:'brief',title:'Brief',instruction:'Review audience and goals'}]};
    await store.saveStrategy(root,custom);
    expect(await store.readStrategy(root,custom.id)).toEqual(custom);
    expect(await store.listStrategies(root)).toEqual([custom]);
    await expect(store.saveStrategy(root,{...custom,id:'coding'})).rejects.toThrow('PLAN_STRATEGY_RESERVED');
    await expect(store.readStrategy(root,'../secret')).rejects.toThrow('PLAN_STRATEGY_INVALID');
  });
});
