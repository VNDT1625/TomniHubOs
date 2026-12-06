import {describe,it,expect,vi,afterEach} from 'vitest';
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {runCheckpointedPlan,reconcileCompletedStep,type CheckpointPlan} from '../../../packages/harness-sdk/src/checkpoint';
import {FileCheckpointStore} from '../../../packages/harness-sdk/src/checkpoint-file-store';
const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
async function setup(){
 const dir=await mkdtemp(join(tmpdir(),'tomny-checkpoint-'));dirs.push(dir);
 const plan:CheckpointPlan={identity:{runId:randomUUID(),ownerId:'owner-test',sessionId:'session-test',harnessDigest:'a'.repeat(64),planDigest:'b'.repeat(64)},steps:['read','act','summarize']};
 return {dir,plan,store:new FileCheckpointStore(dir)};
}
describe('durable harness checkpoint',()=>{
 it('reopens after a paused boundary and skips completed steps',async()=>{
  const {dir,plan,store}=await setup();const execute=vi.fn(async({stepId})=>'receipt-'+stepId);
  const first=await runCheckpointedPlan({store,plan,execute,maxSteps:1});
  expect(first.status).toBe('paused');expect(first.checkpoint.nextIndex).toBe(1);
  const resumed=await runCheckpointedPlan({store:new FileCheckpointStore(dir),plan,execute});
  expect(resumed.status).toBe('completed');expect(execute.mock.calls.map(c=>c[0].stepId)).toEqual(['read','act','summarize']);
  const again=await runCheckpointedPlan({store,plan,execute});expect(again.status).toBe('completed');expect(execute).toHaveBeenCalledTimes(3);
 });
 it('never repeats a side effect after uncertain result; requires verified receipt',async()=>{
  const {dir,plan,store}=await setup();const execute=vi.fn(async()=>{throw Error('lost reply');});
  const first=await runCheckpointedPlan({store,plan,execute});expect(first.status).toBe('uncertain');
  const reopened=new FileCheckpointStore(dir);
  expect((await runCheckpointedPlan({store:reopened,plan,execute})).status).toBe('uncertain');expect(execute).toHaveBeenCalledTimes(1);
  await expect(reconcileCompletedStep({store:reopened,plan,verify:async()=>null})).rejects.toThrow('CHECKPOINT_RECONCILIATION_REQUIRED');
  const verified=await reconcileCompletedStep({store:reopened,plan,verify:async()=>({verified:true,receiptRef:'verified-1'})});
  expect(verified.nextIndex).toBe(1);
  const later=vi.fn(async({stepId})=>'receipt-'+stepId);
  expect((await runCheckpointedPlan({store:reopened,plan,execute:later})).status).toBe('completed');
  expect(later.mock.calls.map(c=>c[0].stepId)).toEqual(['act','summarize']);
 });
 it('prevents duplicate concurrent claims across independent stores',async()=>{
  const {dir,plan,store}=await setup();
  let release!:()=>void;const blocked=new Promise<void>(ok=>{release=ok;});let entered!:()=>void;const enteredP=new Promise<void>(ok=>{entered=ok;});
  const execute=vi.fn(async()=>{entered();await blocked;return 'receipt';});
  const first=runCheckpointedPlan({store,plan,execute,maxSteps:1});await enteredP;
  try{expect((await runCheckpointedPlan({store:new FileCheckpointStore(dir),plan,execute})).status).toBe('uncertain');expect(execute).toHaveBeenCalledTimes(1);}finally{release();}
  expect((await first).status).toBe('paused');
 });
 it('rejects changed owner, session, package revision or step order',async()=>{
  const {plan,store}=await setup();const execute=vi.fn(async()=> 'receipt');
  await runCheckpointedPlan({store,plan,execute,maxSteps:1});
  for(const identity of [{...plan.identity,ownerId:'other'},{...plan.identity,sessionId:'new'},{...plan.identity,harnessDigest:'c'.repeat(64)}]){
   await expect(runCheckpointedPlan({store,plan:{...plan,identity},execute})).rejects.toThrow('CHECKPOINT_PLAN_CHANGED');
  }
  await expect(runCheckpointedPlan({store,plan:{...plan,steps:['act','read']},execute})).rejects.toThrow('CHECKPOINT_PLAN_CHANGED');expect(execute).toHaveBeenCalledTimes(1);
 });
 it('fails closed on corrupt latest revision',async()=>{
  const {dir,plan,store}=await setup();const path=join(dir,plan.identity.runId);
  await mkdir(path,{recursive:true});await writeFile(join(path,'0000.json'),'broken');
  const execute=vi.fn(async()=> 'receipt');await expect(runCheckpointedPlan({store,plan,execute})).rejects.toThrow();expect(execute).not.toHaveBeenCalled();
 });
 it('pauses before any side effect on cancellation',async()=>{
  const {plan,store}=await setup();const signal=AbortSignal.abort();const execute=vi.fn(async()=> 'receipt');
  expect((await runCheckpointedPlan({store,plan,execute,signal})).status).toBe('paused');expect(execute).not.toHaveBeenCalled();
 });
});
