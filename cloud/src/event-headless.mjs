// Event-only, single account text pilot. No scheduler/polling process.
import {createHash,randomUUID} from 'node:crypto';
import {headlessEligible,executeHeadlessReceipt,canonicalRunOrigin} from '../runtime/worker-client.mjs';
import {reserveComputeSeconds,settleComputeSeconds} from './compute-entitlements.mjs';
import {lockCancellation,cancellationRequested} from './job-cancellation.mjs';
import {partialWriter} from './job-partial.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const terminal=new Set(['completed','failed','cancelled','uncertain']);
export function eventConfig(env=process.env,{workerOnly=false}={}){
 if(env.TOMNY_EVENT_HEADLESS_ENABLED!=='true')return null;
 if(env.TOMNY_CLOUD_WORKER_ENABLED==='true')throw Error('Event and polling modes must not coexist');
 const project=env.TOMNY_TASKS_PROJECT,region=env.TOMNY_TASKS_REGION,queue=env.TOMNY_TASKS_QUEUE,invoker=env.TOMNY_TASKS_INVOKER;
 if(!/^[a-z][a-z0-9-]{4,29}$/.test(project||'')||region!=='asia-southeast1'||!(/^[a-zA-Z0-9-]{1,80}$/).test(queue||'')||!(/^[a-z][a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/).test(invoker||'')||!invoker.endsWith('@'+project+'.iam.gserviceaccount.com'))throw Error('Invalid event queue config');
 const workerOrigin=env.TOMNY_EVENT_WORKER_ORIGIN;
 if(!workerOnly&&canonicalRunOrigin(workerOrigin)!==workerOrigin)throw Error('Canonical private worker origin required');
 return {project,region,queue,invoker,workerOrigin,parent:'projects/'+project+'/locations/'+region+'/queues/'+queue};
}
export const eventFingerprint=(cfg,runtime)=>createHash('sha256').update(JSON.stringify([cfg.origin,cfg.model,runtime.origin,runtime.authMode,runtime.owner])).digest('hex');
async function accessToken(){
 const {GoogleAuth}=await import('google-auth-library');
 const client=await new GoogleAuth({scopes:['https://www.googleapis.com/auth/cloud-platform']}).getClient();
 const {token}=await client.getAccessToken();
 if(!token)throw Error('Cloud Tasks identity unavailable');
 return token;
}
export function taskSpec(event,job,action){
 if(!uuid.test(job.id)||!['run','expire'].includes(action))fail(400,'Invalid task');
 const created=Date.parse(job.created_at);
 if(!Number.isFinite(created))fail(400,'Invalid job timestamp');
 return {name:event.parent+'/tasks/'+action+'-'+job.id,dispatchDeadline:'175s',scheduleTime:new Date(action==='expire'?created+8*60000:Math.max(created+5000,Date.parse(job.due_at))).toISOString(),httpRequest:{httpMethod:'POST',url:event.workerOrigin+'/internal/headless',headers:{'Content-Type':'application/json'},body:Buffer.from(JSON.stringify({jobId:job.id,action})).toString('base64'),oidcToken:{serviceAccountEmail:event.invoker,audience:event.workerOrigin}}};
}
// Called inside owner-locked DB transaction before COMMIT. Both tasks must
// be accepted before 202. Rollback leaves harmless orphan events; a run
// delivered before commit retries missing rows. No background reconciler.
export async function dispatchEventJob(event,job,{request=fetch,identity=accessToken}={}){
 if(terminal.has(job.state)||job.state==='running')return;
 if(job.dispatch_mode!=='event'||Date.now()-Date.parse(job.created_at)>240000)fail(409,'Dispatch expired; review job status');
 let timer;
 try{
  const token=await Promise.race([identity(),new Promise((_,no)=>{timer=setTimeout(()=>no(Error('Identity timeout')),8000);})]);
  if(typeof token!=='string'||!token||token.length>8192)throw Error('Invalid queue identity');
  for(const action of ['expire','run']){
   const response=await request('https://cloudtasks.googleapis.com/v2/'+event.parent+'/tasks',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({task:taskSpec(event,job,action)}),redirect:'error',signal:AbortSignal.timeout(8000)});
   // Named task conflict means accepted before (including retained completed names).
   if(!response.ok&&response.status!==409){await response.body?.cancel();throw Error('Task dispatch unavailable');}
   await response.body?.cancel();
  }
 }catch{fail(503,'Task dispatch uncertain; retry same request ID');}finally{clearTimeout(timer);}
}
async function notify(c,row,message){
 await c.query('INSERT INTO hub_notifications(id,owner_id,job_id,message) VALUES($1,$2,$3,$4) ON CONFLICT(job_id) DO NOTHING',[randomUUID(),row.owner_id,row.id,message]);
}
// Task retries do not repeat provider calls. A crashed running job remains uncertain.
// A per-job watchdog runs once after 8 min, never polls while idle.
export async function processEventJob({transaction,cfg,runtime,jobId,action,execute=executeHeadlessReceipt,now=Date.now(),entitlements=null,durableReceipts=false,watch=null,streamPartials=false}){
 if(!uuid.test(jobId||'')||!['run','expire'].includes(action))fail(400,'Invalid event');
  const claimed=await transaction(async c=>{
  await lockCancellation(c,jobId);
  const q=await c.query("SELECT * FROM hub_cloud_jobs WHERE id=$1 AND dispatch_mode='event' AND kind='headless' FOR UPDATE",[jobId]);
  if(!q.rowCount){if(action==='run')fail(503,'Job not committed or no longer present');return null;}
  const row=q.rows[0];if(terminal.has(row.state))return null;
   // A committed receipt is authoritative even if final settlement lost its connection.
   if(durableReceipts&&row.state==='running'){
    const saved=await c.query('SELECT * FROM hub_runtime_receipts WHERE job_id=$1 AND owner_id=$2 AND execution_fingerprint=$3',[row.id,row.owner_id,row.execution_fingerprint]);
    if(saved.rowCount)return {...row,saved:saved.rows[0]};
   }
  const age=now-Date.parse(row.created_at);
  const finish=async(state,message)=>{if(entitlements)await settleComputeSeconds(c,{owner:row.owner_id,jobId:row.id,outcome:row.state==='running'?'uncertain':'not-started'});await c.query('UPDATE hub_cloud_jobs SET state=$2,finished_at=now() WHERE id=$1',[row.id,state]);await notify(c,row,message);};
  if(action==='expire'){
   if(age<480000)fail(503,'Watchdog not due');
   await finish(row.state==='running'?'uncertain':'failed','Cloud job exceeded dispatch deadline; no automatic AI retry.');return null;
  }
  if(row.state==='running'){
   if(now-Date.parse(row.started_at)<180000)fail(503,'Original execution may still be active');
   await finish('uncertain','Interrupted execution requires manual review.');return null;
  }
  if(age>240000||!headlessEligible(runtime,cfg,row.owner_id)||row.model!==cfg.model||row.execution_fingerprint!==eventFingerprint(cfg,runtime)){
   await finish('failed','Cloud pilot configuration or dispatch expired.');return null;
  }
  if(Date.parse(row.due_at)>now)fail(503,'Job not due');
    const hold=entitlements?await reserveComputeSeconds(c,{owner:row.owner_id,jobId:row.id,policy:entitlements,now}):null;
  if(entitlements&&!hold){await finish('failed','Cloud compute allowance exhausted.');return null;}
  const reserved=await c.query("INSERT INTO hub_cloud_usage(day,calls) VALUES((now() AT TIME ZONE 'UTC')::date,1) ON CONFLICT(day) DO UPDATE SET calls=hub_cloud_usage.calls+1 WHERE hub_cloud_usage.calls<$1 RETURNING calls",[cfg.daily]);
  if(!reserved.rowCount){await finish('failed','Daily pilot limit reached.');return null;}
  await c.query("UPDATE hub_cloud_jobs SET state='running',started_at=now() WHERE id=$1",[row.id]);return {...row,hold};
 });
 if(!claimed)return;
 const start=Date.now();let state='completed',receipt=null,elapsed;
 if(claimed.saved){
  const saved=claimed.saved;state=saved.state;elapsed=saved.elapsed_ms;
  receipt={text:saved.result,elapsedMs:saved.charged_elapsed_ms,usage:{inputTokens:saved.input_tokens,outputTokens:saved.output_tokens}};
 }else{
    let monitor;
  try{
   monitor=watch?await watch(claimed):null;
   monitor?.signal.throwIfAborted();
   receipt=await execute(runtime,cfg,claimed.prompt,undefined,undefined,{...(claimed.hold?{maxSeconds:claimed.hold.seconds}:{}),...(monitor?{signal:monitor.signal}:{}),...(streamPartials?{onPartial:partialWriter(transaction,claimed)}:{})});
  }catch{state='uncertain';}finally{monitor?.stop();}
  elapsed=Math.min(2147483647,Math.max(0,Date.now()-start));
  if(durableReceipts)await transaction(async c=>{
   const row=await c.query('SELECT state,owner_id,execution_fingerprint FROM hub_cloud_jobs WHERE id=$1 FOR UPDATE',[claimed.id]);
   if(!row.rowCount||row.rows[0].state!=='running'||row.rows[0].owner_id!==claimed.owner_id||row.rows[0].execution_fingerprint!==claimed.execution_fingerprint)fail(409,'Execution no longer owns the job');
   await c.query('INSERT INTO hub_runtime_receipts(job_id,owner_id,execution_fingerprint,state,result,elapsed_ms,charged_elapsed_ms,input_tokens,output_tokens) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(job_id) DO NOTHING',[claimed.id,claimed.owner_id,claimed.execution_fingerprint,state,receipt?.text??null,elapsed,receipt?.elapsedMs??null,receipt?.usage?.inputTokens??null,receipt?.usage?.outputTokens??null]);
  });
 }
  await transaction(async c=>{
  await lockCancellation(c,claimed.id);
  const cancelled=await cancellationRequested(c,claimed.id,claimed.owner_id);
    const finalState=cancelled?'cancelled':state;
  // Acquire the owner lock before the stream trigger's conversation lock.
  if(entitlements)await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[claimed.owner_id]);
  const q=await c.query("UPDATE hub_cloud_jobs SET state=$2,result=$3,finished_at=now(),runtime_elapsed_ms=$4,input_tokens=$5,output_tokens=$6 WHERE id=$1 AND state='running' RETURNING id",[claimed.id,finalState,cancelled?null:receipt?.text??null,elapsed,receipt?.usage?.inputTokens??null,receipt?.usage?.outputTokens??null]);
  // Cancellation never refunds work whose provider outcome is uncertain.
  if(q.rowCount&&entitlements)await settleComputeSeconds(c,{owner:claimed.owner_id,jobId:claimed.id,outcome:state,elapsedMs:receipt?.elapsedMs});
  if(q.rowCount)await notify(c,claimed,cancelled?'Cloud job cancelled; external provider usage may still apply.':state==='completed'?'Cloud text job completed.':'Cloud outcome uncertain. No automatic retry.');
 });
}
