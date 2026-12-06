import {createHash} from 'node:crypto';
import {runCheckpointedPlan,reconcileCompletedStep,type CheckpointStore,type CheckpointPlan} from '../../../../harness-sdk/src/checkpoint';
import type {ExperimentalCoreRuntime,ExperimentalCoreEvent} from './experimentalCoreRuntime';

type Input={ownerId:string;requestId:string;sessionId:string;prompt:string;workspace:string;signal:AbortSignal;modelKey?:string};
const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
type CorePort=Pick<ExperimentalCoreRuntime,'executeToCompletion'|'replayEvents'|'listActiveRuns'>;

function terminalReceipt(events:ExperimentalCoreEvent[],input:Input){
 if(!events.length||events.some(e=>e.requestId!==input.requestId||e.sessionId!==input.sessionId||e.targetId!=='tomny'))return null;
 const terminal=events.filter(e=>['completed','error','cancelled'].includes(e.type));
 if(terminal.length!==1||terminal[0].type!=='completed'||events.at(-1)!==terminal[0])return null;
 if(!events.some(e=>e.type==='started'))return null;
 let text='';
 for(const e of events){if(e.type==='delta'&&typeof e.text==='string')text=e.mode==='replace'?e.text:text+e.text;}
 if(!text.trim())return null;
 return {text,receiptRef:'core-event:'+terminal[0].sequence};
}

/** Main-owned whole-turn boundary. Never resume an arbitrary tool/model instruction. */
export async function executeCheckpointedLocalTurn(runtime:CorePort,store:CheckpointStore,input:Input,authorize:()=>void):Promise<string>{
 authorize();input.signal.throwIfAborted();
 const plan:CheckpointPlan={identity:{runId:input.requestId,ownerId:input.ownerId,sessionId:input.sessionId,
  harnessDigest:sha(JSON.stringify(['local-agent-v1','tomny','read-only',input.modelKey??null])),
  planDigest:sha(JSON.stringify([input.prompt,input.workspace]))},steps:['core-turn']};
 const receipt=async()=>{
  if(runtime.listActiveRuns().some(r=>r.requestId===input.requestId))return null;
  const events=await runtime.replayEvents({requestId:input.requestId,sessionId:input.sessionId,limit:10000});
  return terminalReceipt(events,input);
 };
 const result=await runCheckpointedPlan({store,plan,signal:input.signal,execute:async()=>{
  authorize();input.signal.throwIfAborted();
  const previous=await runtime.replayEvents({requestId:input.requestId,limit:1});
  if(previous.length)throw Error('CORE_REQUEST_ALREADY_JOURNALED');
  const output=await runtime.executeToCompletion({requestId:input.requestId,sessionId:input.sessionId,prompt:input.prompt,workspace:input.workspace,signal:input.signal,
   targetId:'tomny',modelKey:input.modelKey,permissionMode:'read-only',contextIdentity:{surface:'chat',conversationId:input.sessionId,suppressPersonalContext:true}});
  if(output.requestId!==input.requestId||output.sessionId!==input.sessionId||output.targetId!=='tomny')throw Error('CORE_IDENTITY_CHANGED');
  const saved=await receipt();if(!saved)throw Error('CORE_RECEIPT_NOT_DURABLE');return saved.receiptRef;
 }});
 authorize();input.signal.throwIfAborted();
 if(result.status==='paused')throw Error('CORE_CHECKPOINT_PAUSED');
 if(result.status==='uncertain')await reconcileCompletedStep({store,plan,verify:async()=>{
  authorize();const saved=await receipt();return saved?{verified:true,receiptRef:saved.receiptRef}:null;
 }});
 const saved=await receipt();if(!saved)throw Error('CORE_RECEIPT_UNAVAILABLE');
 const state=await store.load(input.requestId);
 if(state?.state!=='completed'||state.receipts[0]?.receiptRef!==saved.receiptRef)throw Error('CORE_RECEIPT_MISMATCH');
 authorize();input.signal.throwIfAborted();return saved.text;
}
