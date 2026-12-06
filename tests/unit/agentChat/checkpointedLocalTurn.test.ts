import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {ExperimentalCoreRuntime} from '../../../packages/desktop/src/process/experimentalCore/experimentalCoreRuntime';
import {executeCheckpointedLocalTurn} from '../../../packages/desktop/src/process/experimentalCore/checkpointedLocalTurn';
import {JsonCoreSessionStore} from '../../../packages/desktop/src/process/experimentalCore/sessionCheckpointStore';
import {JsonlDurableEventStore} from '../../../packages/desktop/src/process/services/agentChat/durability';
import type {CoreAdapter,CoreRunInput,DetectedCoreTarget} from '../../../packages/desktop/src/process/experimentalCore/adapters/coreAdapter';
import {FileCheckpointStore} from '../../../packages/harness-sdk/src/checkpoint-file-store';

vi.mock('@process/resource/resourceCoordinator',()=>({getResourceCoordinator:()=>undefined}));
describe('Local Agent Main runtime checkpoint',()=>{
 it('reopens actual runtime journal and returns the saved turn without another adapter call',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'tomny-runtime-recovery-'));
  const target:DetectedCoreTarget={id:'tomny',name:'Synthetic Core',protocol:'codex-app-server',candidates:[],args:[],detail:'test',runnable:true,detected:true,available:true,command:'mock'};
  const run=vi.fn(async(input:CoreRunInput)=>{input.emit({type:'delta',text:'verified result',mode:'append'});});
  const adapter:CoreAdapter={protocol:'codex-app-server',listModels:async()=>[{key:'test',modelId:'test',label:'Test',isDefault:true}],run,dispose:async()=>{}};
  const make=()=>new ExperimentalCoreRuntime(()=>{}, {detectTargets:async()=>[target],adapters:[adapter],sessionStore:new JsonCoreSessionStore(join(dir,'sessions.json')),eventStore:new JsonlDurableEventStore(join(dir,'events.jsonl'))});
  const input={ownerId:randomUUID(),requestId:randomUUID(),sessionId:randomUUID(),workspace:dir,prompt:'test only',modelKey:'test',signal:new AbortController().signal};
  const store=new FileCheckpointStore(join(dir,'checkpoints'));
  let runtime=make();
  try{
   const lostCommit={load:store.load.bind(store),compareAndSwap:async (...args:Parameters<typeof store.compareAndSwap>)=>{if(args[2].state==='completed')throw Error('simulated commit disconnect');return store.compareAndSwap(...args);}};
   await expect(executeCheckpointedLocalTurn(runtime,lostCommit,input,()=>{})).rejects.toThrow('simulated commit disconnect');
   expect((await store.load(input.requestId))?.state).toBe('running');
   await runtime.dispose();runtime=make();
   expect(await executeCheckpointedLocalTurn(runtime,store,input,()=>{})).toBe('verified result');
   expect(run).toHaveBeenCalledTimes(1);
   await expect(executeCheckpointedLocalTurn(runtime,store,{...input,prompt:'changed'},()=>{})).rejects.toThrow('CHECKPOINT_PLAN_CHANGED');
   await expect(executeCheckpointedLocalTurn(runtime,store,input,()=>{throw Error('denied');})).rejects.toThrow('denied');
   expect(run).toHaveBeenCalledTimes(1);
  }finally{await runtime.dispose();await rm(dir,{recursive:true,force:true});}
 },20000);
});
