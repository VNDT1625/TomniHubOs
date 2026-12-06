import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { draftPlan, parseProposedPlan, renderExecutionPrompt } from '@/common/chat/slash/planCommand';
import { PlanRun } from '@process/resources/plan/planRun';
import { ProjectPlanStore } from '@process/resources/plan/projectPlanStore';
import { planProgress } from '@/common/chat/slash/planTree';
import { parsePlanMarkdown, renderPlanMarkdown } from '@/common/chat/slash/planMarkdown';
import { parsePlanRun } from '@/common/chat/slash/planCommand';

const directories: string[] = [];
const plan = () => ({ ...parseProposedPlan('{"steps":["Inspect","Validate"],"successCriteria":["Tests pass"]}', draftPlan('Fix login')),
  projectPlanId: randomUUID(), status: 'approved' as const });
const checkpoint = { operation: 'checkpoint', summary: 'Inspected login', remaining: 'Validate login',
  steps: [{ id: '1', status: 'completed', evidence: 'Inspected login.ts' }] };
afterEach(async () => { await Promise.all(directories.splice(0).map(dir => rm(dir, {recursive:true, force:true}))); });
describe('Project Plan tool and stop gate', () => {
  it('requires a durable checkpoint and invalidates it after more tool work', async () => {
    const run = new PlanRun(plan(), async () => {});
    expect(run.stopInstruction()).toContain('missing or stale');
    await run.call(checkpoint);
    expect(run.isFresh()).toBe(true);
    run.observe({ type:'tool-result', tool:'mcp__tomny_plan__plan', callId:'checkpoint' });
    expect(run.isFresh()).toBe(true);
    run.observe({type:'tool-call',tool:'tomny_write',callId:'write'});
    expect(run.isFresh()).toBe(false);
    await expect(run.call(checkpoint)).rejects.toThrow('PLAN_WAIT_FOR_TOOL_RESULTS');
    run.observe({type:'tool-result',tool:'tomny_write',callId:'write',outcome:'success'});
    expect(run.stopInstruction()).toBeDefined();
        await run.call(checkpoint);
    expect(run.stopInstruction()).toContain('not finished');
    await run.call({ ...checkpoint, blocker: 'Validation environment unavailable' });
    expect(run.stopInstruction()).toBeUndefined();
  });
    it('restricts a single task to its own checkpoint and stops without running the rest', async () => {
    const initial = { ...plan(), steps: [
      { id: '1', title: 'Inspect', status: 'pending' as const, dependsOn: [] },
      { id: '2', title: 'Validate', status: 'pending' as const, dependsOn: ['1'] },
      { id: '3', title: 'Unrelated implementation', status: 'pending' as const, evidence: 'Unrelated evidence' },
    ] };
    expect(() => new PlanRun(initial, async () => {}, { mode: 'task', taskId: '2' })).toThrow('PLAN_TASK_DEPENDENCIES_PENDING');
    const run = new PlanRun(initial, async () => {}, { mode: 'task', taskId: '1' });
    const status = await run.call({ operation: 'status' });
    expect(status.steps.map(step => step.id)).toEqual(['1']);
    expect(renderExecutionPrompt(initial, { mode: 'task', taskId: '1' })).not.toContain('Unrelated implementation');
    await expect(run.call({ ...checkpoint, steps: [{ id: '2', status: 'completed', evidence: 'Wrong task' }] })).rejects.toThrow('PLAN_TASK_SCOPE_VIOLATION');
    await expect(run.call({ ...checkpoint, steps: [] })).rejects.toThrow('PLAN_TASK_SCOPE_VIOLATION');
    await run.call(checkpoint);
    expect(run.stopInstruction()).toBeUndefined();
    expect(run.snapshot().steps.map(step => step.status)).toEqual(['completed', 'pending', 'pending']);
    expect(run.snapshot().checkpoint?.taskId).toBe('1');
    expect(run.snapshot().steps[0].resume?.summary).toBe(checkpoint.summary);
    const next = new PlanRun(run.snapshot(), async () => {}, { mode: 'task', taskId: '2' });
    expect((await next.call({ operation: 'status' })).steps.map(step => step.id)).toEqual(['1', '2']);
  });

    it('runs any branch, derives parent progress and never changes sibling leaves', async () => {
    const tree = parseProposedPlan(JSON.stringify({ steps: [
      {id:'1',title:'Backend'}, {id:'1.1',title:'Auth'}, {id:'1.1.1',title:'Login'},
      {id:'1.1.2',title:'Token',dependsOn:['1.1.1']}, {id:'1.2',title:'Database'},
      {id:'2',title:'Frontend',dependsOn:['1']}, {id:'2.1',title:'Screen'}
    ],successCriteria:['Works']}),draftPlan('Build app'));
    expect(parsePlanRun('/plan-run 1.1.2')).toEqual({mode:'task',taskId:'1.1.2'});
    expect(planProgress(tree)).toEqual({done:0,total:4});
    expect(() => new PlanRun(tree,async()=>{}, {mode:'task',taskId:'2'})).toThrow('PLAN_TASK_DEPENDENCIES_PENDING');
    const run = new PlanRun(tree,async()=>{}, {mode:'task',taskId:'1.1'});
    const status = await run.call({operation:'status'});
    expect(status.steps.map(s=>s.id)).toEqual(['1','1.1','1.1.1','1.1.2']);
    await expect(run.call({...checkpoint,steps:[{id:'1.2',status:'completed',evidence:'outside'}]})).rejects.toThrow('PLAN_TASK_SCOPE_VIOLATION');
    await expect(run.call({...checkpoint,steps:[{id:'1.1',status:'completed',evidence:'parent'}]})).rejects.toThrow('PLAN_TASK_SCOPE_VIOLATION');
    await expect(run.call({...checkpoint,steps:[{id:'1.1.2',status:'completed',evidence:'premature'}]})).rejects.toThrow('PLAN_TASK_DEPENDENCIES_PENDING');
    await run.call({...checkpoint,steps:[{id:'1.1.1',status:'completed',evidence:'Login test'}]});
    expect(run.stopInstruction()).toBeDefined();
    await run.call({...checkpoint,remaining:'',steps:[{id:'1.1.2',status:'completed',evidence:'Token test'}]});
    expect(run.stopInstruction()).toBeUndefined();
    expect(run.snapshot().steps.find(s=>s.id==='1.1')?.status).toBe('completed');
    expect(run.snapshot().steps.find(s=>s.id==='1')?.status).toBe('pending');
    expect(planProgress(run.snapshot())).toEqual({done:2,total:4});
  });

  it('round-trips large Markdown trees and pages tool output instead of limiting task count', async () => {
    const steps = [{id:'1',title:'Root'}, ...Array.from({length:120},(_,i)=>({id:'1.'+(i+1),title:'Task '+(i+1)})),
      {id:'2',title:'Deep'}, ...Array.from({length:20},(_,i)=>({id:'2'+'.1'.repeat(i+1),title:'Nested '+i}))];
    const tree = {...parseProposedPlan(JSON.stringify({steps,successCriteria:['Done']}),draftPlan('Large project')),projectPlanId:randomUUID()};
    const markdown = renderPlanMarkdown(tree);
    expect(parsePlanMarkdown(markdown).steps).toHaveLength(142);
    const run = new PlanRun(tree,async()=>{});
    expect((await run.call({operation:'status',offset:100,limit:50})).steps).toHaveLength(42);
    const root = await mkdtemp(path.join(os.tmpdir(),'tomny-tree-plan-'));
    directories.push(root);
    const store = new ProjectPlanStore();
    await store.save(root,tree);
    const dir = path.join(root,'.tomny','plans',tree.projectPlanId);
    expect(await readFile(path.join(dir,'plan.md'),'utf8')).toContain('Nested 19');
    expect((await store.read(root,tree.projectPlanId)).steps).toHaveLength(142);
    await writeFile(path.join(dir,'plan.md'),markdown.replace('Large project','Changed project'));
    await expect(store.assertDefinition(root,tree)).rejects.toThrow('PLAN_DEFINITION_CHANGED');
    await expect(store.save(root,tree)).rejects.toThrow('PLAN_DEFINITION_CHANGED');
  });

  it('checks dependencies for whole-plan progress and requires a real stop reason for unfinished scope', async () => {
    const initial = { ...plan(), steps: [
      { id: '1', title: 'Inspect', status: 'pending' as const },
      { id: '2', title: 'Validate', status: 'pending' as const, dependsOn: ['1'] },
    ] };
    const run = new PlanRun(initial, async () => {});
    await expect(run.call({ ...checkpoint, steps: [{ id: '2', status: 'completed', evidence: 'Test passed' }] })).rejects.toThrow('PLAN_TASK_DEPENDENCIES_PENDING');
    await run.call(checkpoint);
    expect(run.isFresh()).toBe(true);
    expect(run.stopInstruction()).toBeDefined();
    await run.call({ ...checkpoint, steps: [{ id: '2', status: 'completed', evidence: 'Test passed' }], remaining: '' });
    expect(run.stopInstruction()).toBeUndefined();
  });

  it('refuses fabricated task ids, completed tasks without evidence and failed persistence', async () => {
    const run = new PlanRun(plan(), async () => { throw new Error('disk full'); });
    await expect(run.call({...checkpoint, steps:[{id:'99',status:'completed',evidence:'ok'}]})).rejects.toThrow('PLAN_STEP_INVALID');
    await expect(run.call({...checkpoint, steps:[{id:'1',status:'completed'}]})).rejects.toThrow('PLAN_EVIDENCE_REQUIRED');
    await expect(run.call(checkpoint)).rejects.toThrow('disk full');
    expect(run.isFresh()).toBe(false);
    expect(run.snapshot().steps[0].status).toBe('pending');
    await run.seal();
    await expect(run.call(checkpoint)).rejects.toThrow('PLAN_RUN_CLOSED');
  });
  it('persists plans in the project and reopens progress with bounded resume context', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(),'tomny-project-plan-'));
    directories.push(root);
    const store = new ProjectPlanStore();
    const initial = plan();
    await store.save(root, initial);
    const run = new PlanRun(initial, next => store.save(root,next));
    await run.call(checkpoint);
    const restarted = new ProjectPlanStore();
    const saved = await restarted.read(root,initial.projectPlanId);
    expect((await restarted.list(root)).map(item=>item.projectPlanId)).toEqual([initial.projectPlanId]);
    expect(saved.steps[0].status).toBe('completed');
    expect(saved.checkpoint?.remaining).toBe('Validate login');
    expect(renderExecutionPrompt(saved)).toContain('Last checkpoint: Inspected login');
    expect(JSON.parse(await readFile(path.join(root,'.tomny','plans',initial.projectPlanId,'state.json'),'utf8')).checkpoint.summary).toBe('Inspected login');
    await expect(restarted.read(root,'../escape')).rejects.toThrow('PLAN_ID_INVALID');
    const denied = new ProjectPlanStore(async()=>true);
    await expect(denied.save(root,initial)).rejects.toThrow('PLAN_PATH_BLOCKED');
    expect(await denied.list(root)).toEqual([]);
  });
});
