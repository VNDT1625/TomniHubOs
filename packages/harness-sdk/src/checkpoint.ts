/** Host-owned checkpoint contract for explicit step plans. No arbitrary JS stack replay.
 * Persistent stores MUST atomically compare revision and save before side effects.
 * Only a trusted host may construct plans, invoke executors and reconcile receipts.
 */
export type CheckpointIdentity=Readonly<{runId:string;ownerId:string;sessionId:string;harnessDigest:string;planDigest:string}>;
export type CheckpointPlan=Readonly<{identity:CheckpointIdentity;steps:readonly string[]}>;
export type StepReceipt=Readonly<{stepId:string;receiptRef:string}>;
export type Checkpoint=Readonly<{schemaVersion:1;identity:CheckpointIdentity;steps:readonly string[];revision:number;nextIndex:number;state:'ready'|'running'|'completed';receipts:readonly StepReceipt[]}>;
export interface CheckpointStore{
 load(runId:string):Promise<Checkpoint|null>;
 compareAndSwap(runId:string,expectedRevision:number|null,next:Checkpoint):Promise<boolean>;
}
const id=/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
const runId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest=/^[a-f0-9]{64}$/;
export function validateCheckpoint(value:Checkpoint):void{
 if(!value||value.schemaVersion!==1||!value.identity||!runId.test(value.identity.runId)||!id.test(value.identity.ownerId)||!id.test(value.identity.sessionId)||!digest.test(value.identity.harnessDigest)||!digest.test(value.identity.planDigest))throw Error('CHECKPOINT_IDENTITY_INVALID');
 if(!Array.isArray(value.steps)||!value.steps.length||value.steps.length>128||value.steps.some(s=>typeof s!=='string'||!id.test(s))||new Set(value.steps).size!==value.steps.length)throw Error('CHECKPOINT_PLAN_INVALID');
 if(!Number.isSafeInteger(value.revision)||value.revision<0||value.revision>512||!Number.isSafeInteger(value.nextIndex)||value.nextIndex<0||value.nextIndex>value.steps.length||!['ready','running','completed'].includes(value.state)||(value.state==='completed')!==(value.nextIndex===value.steps.length))throw Error('CHECKPOINT_STATE_INVALID');
 if(!Array.isArray(value.receipts)||value.receipts.length!==value.nextIndex||value.receipts.some((r,i)=>!r||r.stepId!==value.steps[i]||typeof r.receiptRef!=='string'||!id.test(r.receiptRef)))throw Error('CHECKPOINT_RECEIPT_INVALID');
}
function initial(plan:CheckpointPlan):Checkpoint{
 const v:Checkpoint={schemaVersion:1,identity:{...plan.identity},steps:[...plan.steps],revision:0,nextIndex:0,state:'ready',receipts:[]};validateCheckpoint(v);return v;
}
function matches(value:Checkpoint,plan:CheckpointPlan){
 validateCheckpoint(value);const expected=initial(plan);
 const fields=['runId','ownerId','sessionId','harnessDigest','planDigest'] as const;
 if(fields.some(k=>value.identity[k]!==expected.identity[k])||value.steps.length!==expected.steps.length||value.steps.some((s,i)=>s!==expected.steps[i]))throw Error('CHECKPOINT_PLAN_CHANGED');
}
async function loadOrCreate(store:CheckpointStore,plan:CheckpointPlan){
 const first=initial(plan);
 let checkpoint=await store.load(plan.identity.runId);
 if(!checkpoint){if(await store.compareAndSwap(plan.identity.runId,null,first))checkpoint=first;else checkpoint=await store.load(plan.identity.runId);}
 if(!checkpoint)throw Error('CHECKPOINT_STORE_CONFLICT');matches(checkpoint,plan);return checkpoint;
}
async function save(store:CheckpointStore,prev:Checkpoint,next:Checkpoint){
 validateCheckpoint(next);if(!await store.compareAndSwap(prev.identity.runId,prev.revision,next))throw Error('CHECKPOINT_STORE_CONFLICT');return next;
}
export type StepContext=Readonly<{identity:CheckpointIdentity;stepId:string;operationId:string;receipts:readonly StepReceipt[];signal?:AbortSignal}>;
export type CheckpointRunResult=Readonly<{status:'completed'|'paused'|'uncertain';checkpoint:Checkpoint}>;
function context(v:Checkpoint,signal?:AbortSignal):StepContext{
 const stepId=v.steps[v.nextIndex];return {identity:{...v.identity},stepId,operationId:v.identity.runId+':'+stepId,receipts:v.receipts.map(x=>({...x})),signal};
}
function finished(v:Checkpoint,receiptRef:string):Checkpoint{
 if(typeof receiptRef!=='string'||!id.test(receiptRef))throw Error('CHECKPOINT_RECEIPT_INVALID');
 const nextIndex=v.nextIndex+1;
 return {...v,revision:v.revision+1,nextIndex,state:nextIndex===v.steps.length?'completed':'ready',receipts:[...v.receipts,{stepId:v.steps[v.nextIndex],receiptRef}]};
}
/** Stop only at a committed boundary; never replay a step left running by process loss.
 * ReceiptRef is a host-owned opaque ID, not content, secrets, or untrusted tool output.
 */
export async function runCheckpointedPlan({store,plan,execute,signal,maxSteps=128}:{store:CheckpointStore;plan:CheckpointPlan;execute:(ctx:StepContext)=>Promise<string>;signal?:AbortSignal;maxSteps?:number}):Promise<CheckpointRunResult>{
 if(!Number.isSafeInteger(maxSteps)||maxSteps<1||maxSteps>128)throw Error('CHECKPOINT_STEP_BUDGET');
 let v=await loadOrCreate(store,plan),count=0;
 for(;;){
  if(v.state==='completed')return {status:'completed',checkpoint:v};
  if(v.state==='running')return {status:'uncertain',checkpoint:v};
  if(signal?.aborted||count>=maxSteps)return {status:'paused',checkpoint:v};
  v=await save(store,v,{...v,revision:v.revision+1,state:'running'});
  // If interrupted after the durable running marker, even before a call, recovery
  // conservatively requires reconciliation. No retry of a potentially applied action.
  let receipt:string;
  try{signal?.throwIfAborted();receipt=await execute(context(v,signal));signal?.throwIfAborted();}
  catch{return {status:'uncertain',checkpoint:v};}
  // A failed commit leaves running marker; recovery reads it and blocks.
  v=await save(store,v,finished(v,receipt));count++;
 }
}
/** Host operator verifies evidence after the previous execution has been fenced/stopped.
 * A UI/agent cannot self-approve a receipt. No reset-to-ready or automatic replay.
 */
export async function reconcileCompletedStep({store,plan,verify}:{store:CheckpointStore;plan:CheckpointPlan;verify:(ctx:StepContext)=>Promise<{verified:true;receiptRef:string}|null>}):Promise<Checkpoint>{
 const v=await store.load(plan.identity.runId);if(!v)throw Error('CHECKPOINT_NOT_FOUND');matches(v,plan);
 if(v.state!=='running')throw Error('CHECKPOINT_NOT_UNCERTAIN');
 const receipt=await verify(context(v));if(!receipt||receipt.verified!==true)throw Error('CHECKPOINT_RECONCILIATION_REQUIRED');
 return save(store,v,finished(v,receipt.receiptRef));
}
