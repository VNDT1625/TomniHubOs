import {randomUUID} from 'node:crypto';
import {contextRefs,contextFingerprint,resolveJobContext} from './job-context.mjs';
import {headlessEligible,executeHeadless} from '../runtime/worker-client.mjs';
import {eventFingerprint,dispatchEventJob} from './event-headless.mjs';
import {lockCancellation,cancellationRequested} from './job-cancellation.mjs';
import {partialWriter} from './job-partial.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export function textConfig(env=process.env,{headlessOnly=false}={}){
  // Explicitly operator-funded, bounded pilot. No managed credit or VM provisioning.
  if(env.TOMNY_TEXT_PILOT_ENABLED!=='true')return null;
  const origin=new URL(env.TOMNY_TEXT_API_ORIGIN);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||origin.port)throw Error('Invalid text API origin');
  const model=env.TOMNY_TEXT_MODEL||'';
  const key=env.TOMNY_TEXT_API_KEY||'';
  const owners=(env.TOMNY_TEXT_PILOT_ACCOUNTS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
  const daily=Number(env.TOMNY_TEXT_DAILY_CALLS);
  if(!/^[a-zA-Z0-9._:/-]{1,120}$/.test(model)||(!headlessOnly&&!key)||!owners.length||owners.some(x=>!uuid.test(x))||!Number.isSafeInteger(daily)||daily<1||daily>1000)throw Error('Incomplete bounded text pilot configuration');
  return {origin:origin.origin,model,key:headlessOnly?null:key,owners:new Set(owners),daily,headlessOnly};
}
export function canText(cfg,owner){return Boolean(cfg?.owners.has(owner.toLowerCase()));}
export function jobInput(input,cfg,owner,now=Date.now(),runtime=null){
  if(!uuid.test(input.requestId||'')||!['reminder','text','headless'].includes(input.kind)||typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>4000)fail(400,'Invalid job');
  const due=input.dueAt==null?now:Date.parse(input.dueAt);
  if(!Number.isFinite(due)||due<now-60000||due>now+30*86400000)fail(400,'Invalid schedule');
  if(input.kind==='text'||input.kind==='headless'){
    if(input.kind==='headless'&&!headlessEligible(runtime,cfg,owner))fail(403,'Headless runtime unavailable');
    if(!canText(cfg,owner))fail(403,'Text pilot unavailable');
    if(input.confirmEgress!==true)fail(400,'Confirm sending text to the configured AI provider');
    if(due>now+60000)fail(400,'Scheduled AI runs are disabled');
  }
  return {requestId:input.requestId,kind:input.kind,prompt:input.prompt.trim(),dueAt:new Date(Math.max(now,due)).toISOString(),model:input.kind==='reminder'?null:cfg.model};
}
export function publicJob(row){
  return {id:row.id,kind:row.kind,prompt:row.prompt,state:row.state==='running'&&row.cancel_requested?'cancel_requested':row.state,cancelRequested:Boolean(row.cancel_requested),...(row.state==='running'&&!row.cancel_requested&&typeof row.partial_result==='string'?{partialResult:row.partial_result}:{}),dueAt:row.due_at,model:row.model,result:row.result,createdAt:row.created_at,finishedAt:row.finished_at,...(row.dispatch_mode==='event'?{usage:{elapsedMs:row.runtime_elapsed_ms??null,inputTokens:row.input_tokens??null,outputTokens:row.output_tokens??null}}:{})};
}
export async function callText(cfg,prompt,request=fetch,{signal}={}){
  signal?.throwIfAborted();
  const response=await request(cfg.origin+'/v1/chat/completions',{method:'POST',headers:{authorization:'Bearer '+cfg.key,'content-type':'application/json'},body:JSON.stringify({model:cfg.model,messages:[{role:'user',content:prompt}],max_tokens:512,stream:false}),redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(45000)]):AbortSignal.timeout(45000)});
  if(!response.ok)throw Error('Provider request unsuccessful');
  if(!response.body)throw Error('Missing provider response');
  const reader=response.body.getReader();let n=0;const chunks=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>256*1024)throw Error('Provider response too large');chunks.push(Buffer.from(value));}}
  catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const result=data.choices?.[0]?.message?.content;
  if(typeof result!=='string'||!result.trim())throw Error('No text response');
  return result.slice(0,12000);
}
export async function intelligenceRoute({path,method,owner,db,req,res,body,send,transaction,cfg,runtime=null,event=null,dispatch=dispatchEventJob}){
    if(path==='/v1/cloud-jobs/request-id'&&method==='GET'){send(res,200,{id:randomUUID()});return true;}
    if(path==='/v1/headless/status'&&method==='GET'){send(res,200,{configured:headlessEligible(runtime,cfg,owner),mode:'text-only',operatorFunded:true});return true;}
    // Read-only aggregate from operator-owned pilot view; no grant/hold rows exposed.
  if(path==='/v1/headless/allowance'&&method==='GET'){
    if(!event||!headlessEligible(runtime,cfg,owner)){send(res,200,{configured:false});return true;}
    const q=await db.query('SELECT state,remaining_seconds,reserved_seconds,active_tasks,ends_at FROM hub_compute_allowance WHERE owner_id=$1',[owner]);
    if(!q.rowCount){send(res,200,{configured:false});return true;}
    const a=q.rows[0];
    if(!['trial-available','trial','subscription','exhausted'].includes(a.state)||![a.remaining_seconds,a.reserved_seconds,a.active_tasks].every(v=>Number.isSafeInteger(v)&&v>=0))fail(503,'Allowance unavailable');
    send(res,200,{configured:true,state:a.state,remainingSeconds:a.remaining_seconds,reservedSeconds:a.reserved_seconds,activeTasks:a.active_tasks,endsAt:a.ends_at??null});return true;
  }
  if(path==='/v1/intelligence/models'&&method==='GET'){
    send(res,200,{items:canText(cfg,owner)?[{id:cfg.model,kind:'text',maxOutputTokens:512,operatorFunded:true}]:[],managedCompute:false});return true;
  }
  if(path==='/v1/cloud-jobs'&&method==='POST'){
        const input=await body(req);
    if(event&&(input.kind!=='headless'||!headlessEligible(runtime,cfg,owner)||runtime.authMode!=='cloud-run'||input.confirmEgress!==true))fail(403,'Event pilot accepts only explicitly confirmed headless text jobs');
        if(!uuid.test(input.requestId||'')||typeof input.prompt!=='string')fail(400,'Invalid request ID or prompt');
    if(input.conversationId!=null&&(input.kind!=='headless'||!uuid.test(input.conversationId)))fail(400,'Invalid conversation');
    const refs=contextRefs(input),fingerprint=refs.length?contextFingerprint(input.prompt.trim(),refs):null;
    const row=await transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
      const old=await client.query('SELECT * FROM hub_cloud_jobs WHERE owner_id=$1 AND request_id=$2',[owner,input.requestId]);
      if(old.rowCount){
        const e=old.rows[0];if(e.kind!==input.kind||(e.conversation_id??null)!==(input.conversationId??null)||(fingerprint!==null||e.context_fingerprint!=null?fingerprint!==e.context_fingerprint:e.prompt!==input.prompt.trim())||(input.dueAt!=null&&(!Number.isFinite(Date.parse(input.dueAt))||Math.abs(Date.parse(input.dueAt)-Date.parse(e.due_at))>60000)))fail(409,'Request ID conflict');
                if(event&&(e.dispatch_mode!=='event'||e.execution_fingerprint!==eventFingerprint(cfg,runtime)))fail(409,'Execution configuration changed; review original job');
                if(event)await dispatch(event,e);
                if(e.state==='running')e.cancel_requested=await cancellationRequested(client,e.id,owner);
        return e;
      }
      const i=jobInput(input,cfg,owner,Date.now(),runtime);
      const count=await client.query("SELECT count(*)::int AS n FROM hub_cloud_jobs WHERE owner_id=$1 AND state IN ('queued','running')",[owner]);
      if(count.rows[0].n>=(event?1:20))fail(409,'Active job limit reached');
      const total=await client.query('SELECT count(*)::int AS n FROM hub_cloud_jobs WHERE owner_id=$1',[owner]);
      if(total.rows[0].n>=1000)fail(409,'Job history limit reached');
            const prompt=await resolveJobContext(client,owner,i.prompt,refs);
            if(event&&refs.length)fail(400,'Event pilot accepts only explicit draft text');
      const result=event?await client.query("INSERT INTO hub_cloud_jobs(id,owner_id,request_id,kind,prompt,model,state,due_at,context_fingerprint,conversation_id,dispatch_mode,execution_fingerprint) VALUES($1,$2,$3,$4,$5,$6,'queued',$7,$8,$9,'event',$10) RETURNING *",[randomUUID(),owner,i.requestId,i.kind,prompt,i.model,i.dueAt,fingerprint,input.conversationId??null,eventFingerprint(cfg,runtime)]):await client.query("INSERT INTO hub_cloud_jobs(id,owner_id,request_id,kind,prompt,model,state,due_at,context_fingerprint,conversation_id) VALUES($1,$2,$3,$4,$5,$6,'queued',$7,$8,$9) RETURNING *",[randomUUID(),owner,i.requestId,i.kind,prompt,i.model,i.dueAt,fingerprint,input.conversationId??null]);
            if(event)await dispatch(event,result.rows[0]);
      return result.rows[0];
        });

    send(res,202,publicJob(row));return true;
  }
    const headlessList=path.match(/^\/v1\/headless\/jobs\/([0-9a-f-]{36})$/i);
  if(headlessList&&uuid.test(headlessList[1])&&method==='GET'){
    const q=await db.query("SELECT j.*,EXISTS(SELECT 1 FROM hub_job_cancel_requests c WHERE c.job_id=j.id AND c.owner_id=j.owner_id) AS cancel_requested FROM hub_cloud_jobs j WHERE j.owner_id=$1 AND j.conversation_id=$2 AND j.kind='headless' ORDER BY j.created_at DESC LIMIT 30",[owner,headlessList[1]]);
    send(res,200,{items:q.rows.map(publicJob)});return true;
  }
  if(path==='/v1/cloud-jobs'&&method==='GET'){
    const rows=await db.query('SELECT j.*,EXISTS(SELECT 1 FROM hub_job_cancel_requests c WHERE c.job_id=j.id AND c.owner_id=j.owner_id) AS cancel_requested FROM hub_cloud_jobs j WHERE j.owner_id=$1 ORDER BY j.created_at DESC LIMIT 100',[owner]);
    send(res,200,{items:rows.rows.map(publicJob)});return true;
  }
  const match=path.match(/^\/v1\/cloud-jobs\/([0-9a-f-]+)(?:\/(cancel))?$/i);
  if(match&&uuid.test(match[1])){
        if(method==='GET'&&!match[2]){const q=await db.query('SELECT j.*,EXISTS(SELECT 1 FROM hub_job_cancel_requests c WHERE c.job_id=j.id AND c.owner_id=j.owner_id) AS cancel_requested FROM hub_cloud_jobs j WHERE j.owner_id=$1 AND j.id=$2',[owner,match[1]]);if(!q.rowCount)fail(404,'Job not found');send(res,200,publicJob(q.rows[0]));return true;}
    if(method==='POST'&&match[2]){
            const outcome=await transaction(async c=>{
        await lockCancellation(c,match[1]);
        const q=await c.query("UPDATE hub_cloud_jobs SET state='cancelled',finished_at=now() WHERE owner_id=$1 AND id=$2 AND state='queued' RETURNING id",[owner,match[1]]);
        if(q.rowCount)return 'cancelled';
        const found=await c.query('SELECT state FROM hub_cloud_jobs WHERE owner_id=$1 AND id=$2',[owner,match[1]]);
        if(!found.rowCount)fail(404,'Job not found');
        const state=found.rows[0].state;
        if(state==='cancelled')return state;
        if(state!=='running')fail(409,'Job already terminal');
        await c.query('INSERT INTO hub_job_cancel_requests(job_id,owner_id) VALUES($1,$2) ON CONFLICT(job_id) DO NOTHING',[match[1],owner]);
        return 'cancel_requested';
      });
      send(res,outcome==='cancel_requested'?202:200,{ok:true,state:outcome});return true;
    }
    if(method==='DELETE'&&!match[2]){
      const q=await db.query("DELETE FROM hub_cloud_jobs WHERE owner_id=$1 AND id=$2 AND state NOT IN ('queued','running') AND NOT EXISTS(SELECT 1 FROM hub_workflow_steps WHERE job_id=hub_cloud_jobs.id) RETURNING id",[owner,match[1]]);
      if(!q.rowCount)fail(409,'Only terminal jobs can be deleted');send(res,200,{ok:true});return true;
    }
  }
  if(path==='/v1/notifications'&&method==='GET'){
    const q=await db.query('SELECT id,job_id,message,created_at,read_at FROM hub_notifications WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 100',[owner]);
    send(res,200,{items:q.rows});return true;
  }
  if(path==='/v1/notifications/read-all'&&method==='POST'){
    await db.query('UPDATE hub_notifications SET read_at=now() WHERE owner_id=$1 AND read_at IS NULL',[owner]);send(res,200,{ok:true});return true;
  }
  return false;
}
async function notify(client,row,message){
  await client.query('INSERT INTO hub_notifications(id,owner_id,job_id,message) VALUES($1,$2,$3,$4) ON CONFLICT(job_id) DO NOTHING',[randomUUID(),row.owner_id,row.id,message]);
}
export async function tickJobs({db,transaction,cfg,runtime=null,request=fetch,watch=null,streamPartials=false}){
  // Never replay an interrupted paid provider call: its external outcome may be unknown.
  await transaction(async c=>{
    const stale=await c.query("UPDATE hub_cloud_jobs SET state='uncertain',finished_at=now() WHERE dispatch_mode='polling' AND state='running' AND started_at<now()-interval '3 minutes' RETURNING id,owner_id");
    for(const row of stale.rows)await notify(c,row,'An interrupted AI job needs manual review.');
  });
  const job=await transaction(async c=>{
    const q=await c.query("SELECT * FROM hub_cloud_jobs WHERE dispatch_mode='polling' AND state='queued' AND due_at<=now() ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED");
    if(!q.rowCount)return null;
    const row=q.rows[0];
    if(row.kind==='reminder'){
      await c.query("UPDATE hub_cloud_jobs SET state='completed',result=prompt,finished_at=now() WHERE id=$1",[row.id]);await notify(c,row,'Reminder is due.');return null;
    }
    if(!canText(cfg,row.owner_id)||row.model!==cfg.model||row.kind==='headless'&&!headlessEligible(runtime,cfg,row.owner_id)){
      await c.query("UPDATE hub_cloud_jobs SET state='failed',finished_at=now() WHERE id=$1",[row.id]);await notify(c,row,'AI pilot unavailable.');return null;
    }
    const reserved=await c.query("INSERT INTO hub_cloud_usage(day,calls) VALUES((now() AT TIME ZONE 'UTC')::date,1) ON CONFLICT(day) DO UPDATE SET calls=hub_cloud_usage.calls+1 WHERE hub_cloud_usage.calls<$1 RETURNING calls",[cfg.daily]);
    if(!reserved.rowCount){
      await c.query("UPDATE hub_cloud_jobs SET state='failed',finished_at=now() WHERE id=$1",[row.id]);await notify(c,row,'Daily pilot limit reached.');return null;
    }
    await c.query("UPDATE hub_cloud_jobs SET state='running',started_at=now() WHERE id=$1",[row.id]);return row;
  });
  if(!job)return;
    let result=null,state='completed',monitor;
  try{
    monitor=watch?await watch(job):null;
    monitor?.signal.throwIfAborted();
    result=job.kind==='headless'?await executeHeadless(runtime,cfg,job.prompt,request,undefined,{signal:monitor?.signal,...(streamPartials?{onPartial:partialWriter(transaction,job)}:{})}):await callText(cfg,job.prompt,request,{signal:monitor?.signal});
  }catch{state='uncertain';}finally{monitor?.stop();}
  await transaction(async c=>{
    await lockCancellation(c,job.id);
    if(await cancellationRequested(c,job.id,job.owner_id)){state='cancelled';result=null;}
    const q=await c.query("UPDATE hub_cloud_jobs SET state=$2,result=$3,finished_at=now() WHERE id=$1 AND state='running' RETURNING id",[job.id,state,result]);
    if(q.rowCount)await notify(c,job,state==='completed'?'AI text job completed.':state==='cancelled'?'Cloud job cancelled; external provider usage may still apply.':'AI request outcome uncertain. No automatic retry.');
  });
}
