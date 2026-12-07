import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import {operationsRoute,tickSchedules,occurrenceRequestId} from '../src/operations.mjs';
import {intelligenceRoute,publicJob,callText} from '../src/intelligence.mjs';
import {processEventJob,eventFingerprint} from '../src/event-headless.mjs';
import {watchCancellation,lockCancellation} from '../src/job-cancellation.mjs';
import {executeHeadlessReceipt} from '../runtime/worker-client.mjs';
import {installCancellationPolicy} from '../tools/pilot-role-policy.mjs';
const owner=randomUUID(),other=randomUUID(),id=randomUUID();
test('schedule request replay is owner-scoped, precedes cap/time check, and never resurrects deleted schedule',async()=>{
 const stored=new Map();let writes=0;
 const db={query:async(sql,p)=>{
  if(sql.includes('pg_advisory'))return {rows:[]};
  if(sql.startsWith('SELECT id,message')&&sql.includes('request_id=$2')){const row=stored.get(p.join('/'));return {rowCount:row?1:0,rows:row?[row]:[]};}
  if(sql.startsWith('SELECT count'))return {rows:[{n:0}]};
  if(sql.startsWith('INSERT')){writes++;const [id,owner,message,interval_minutes,next_at,requestId,request_fingerprint]=p;const row={id,message,interval_minutes,next_at,enabled:true,request_fingerprint,deleted_at:null};stored.set(owner+'/'+requestId,row);return {rows:[{id,message,interval_minutes,next_at,enabled:true}]};}
  if(sql.startsWith('UPDATE hub_schedules')){const row=[...stored.entries()].find(([k,v])=>k.startsWith(p[0]+'/')&&v.id===p[1])?.[1];if(row){row.enabled=false;row.deleted_at=new Date();}return {rowCount:row?1:0};}
  throw Error('Unexpected query');
 }};
 const input={requestId:randomUUID(),message:'fixture',intervalMinutes:60,nextAt:new Date().toISOString()};
 const invoke=async(actor,body,method='POST',path='/v1/schedules')=>{let output;await operationsRoute({path,method,owner:actor,body:async()=>body,workerConfigured:true,db,transaction:fn=>fn(db),send:(_r,status,value)=>output={status,value}});return output;};
 const first=await invoke(owner,input),again=await invoke(owner,input);
 assert.equal(first.status,201);assert.equal(again.status,200);assert.equal(first.value.id,again.value.id);assert.equal(writes,1);
 await assert.rejects(invoke(owner,{...input,message:'changed'}),{status:409});
 assert.notEqual((await invoke(other,input)).value.id,first.value.id);assert.equal(writes,2);
 await assert.rejects(invoke(other,{},'DELETE','/v1/schedules/'+first.value.id),{status:404});
 await invoke(owner,{},'DELETE','/v1/schedules/'+first.value.id);
 await assert.rejects(invoke(owner,input),{status:409});assert.equal(writes,2);
});
test('repeated occurrence inserts exactly one notification and advances schedule even after duplicate',async()=>{
 const row={id,owner_id:owner,next_at:new Date(Date.now()-3600000),interval_minutes:60,message:'fixture'};
 const ids=new Set();let notices=0,advances=0;
 const c={query:async(sql,p)=>{
  if(sql.includes('FOR UPDATE SKIP LOCKED'))return {rows:[row]};
  if(sql.includes('count(*)'))return {rows:[{n:1}]};
  if(sql.startsWith('INSERT INTO hub_cloud_jobs')){assert.match(sql,/ON CONFLICT\(owner_id,request_id\) DO NOTHING/);const seen=ids.has(p[2]);ids.add(p[2]);return {rowCount:seen?0:1};}
  if(sql.startsWith('INSERT INTO hub_notifications'))notices++;
  if(sql.startsWith('UPDATE hub_schedules SET next_at'))advances++;
  return {rows:[]};
 }};
 await tickSchedules({transaction:fn=>fn(c)});await tickSchedules({transaction:fn=>fn(c)});
 assert.equal(ids.size,1);assert.equal(notices,1);assert.equal(advances,2);
 assert.notEqual(occurrenceRequestId(row),occurrenceRequestId({...row,next_at:new Date(row.next_at.getTime()+3600000)}));
 assert.notEqual(occurrenceRequestId(row),occurrenceRequestId({...row,owner_id:other}));
});
test('cancellation request is idempotent and owner-scoped; terminal jobs cannot be overwritten',async()=>{
 let state='running',writes=0;const requested=new Set();
 const c={query:async(sql,p)=>{
  if(sql.includes('pg_advisory'))return {rows:[]};
  if(sql.startsWith('UPDATE'))return {rowCount:0};
  if(sql.startsWith('SELECT state'))return {rowCount:p[0]===owner?1:0,rows:[{state}]};
  if(sql.startsWith('INSERT')){assert.match(sql,/ON CONFLICT\(job_id\) DO NOTHING/);if(!requested.has(p[0]))writes++;requested.add(p[0]);return {rowCount:1};}
  throw Error('Unexpected query');
 }};
 const invoke=async actor=>{let output;await intelligenceRoute({path:'/v1/cloud-jobs/'+id+'/cancel',method:'POST',owner:actor,transaction:fn=>fn(c),send:(_r,status,value)=>output={status,value}});return output;};
 assert.equal((await invoke(owner)).status,202);assert.equal((await invoke(owner)).status,202);assert.equal(writes,1);
 await assert.rejects(invoke(other),{status:404});state='completed';await assert.rejects(invoke(owner),{status:409});
 state='cancelled';assert.equal((await invoke(owner)).status,200);
 assert.equal(publicJob({state:'running',cancel_requested:true}).state,'cancel_requested');
 assert.equal(publicJob({state:'uncertain',cancel_requested:true}).state,'uncertain');
});
test('active watcher checks owner and aborts once intent appears; no idle polling',async()=>{
 let reads=0;
 const db={query:async q=>{assert.deepEqual(q.values,[id,owner]);assert.equal(q.query_timeout,3000);return {rowCount:++reads>=2?1:0};}};
 const w=await watchCancellation(db,{id,owner_id:owner},{intervalMs:2});
 try{for(let i=0;i<50&&!w.signal.aborted;i++)await sleep(2);assert.equal(w.signal.aborted,true);assert.equal(w.requested(),true);}
 finally{w.stop();}
 const before=reads;await sleep(10);assert.equal(reads,before);
});
test('watcher aborts on read failure but does not report a cancellation request',async()=>{
 const w=await watchCancellation({query:async()=>{throw Error('DB down')}},{id,owner_id:owner});
 assert.equal(w.signal.aborted,true);assert.equal(w.requested(),false);w.stop();
});
test('both provider transports propagate abort and never start already-aborted work',async()=>{
 const ctl=new AbortController();ctl.abort();
 const cfg={origin:'https://fixture.invalid',key:'fixture',model:'fixture'};
 const runtime={origin:'https://fixture.invalid',serviceKey:'fixture',authMode:'service-key'};
 let requests=0;const req=async()=>{requests++;throw Error('unexpected')};
 await assert.rejects(callText(cfg,'fixture',req,{signal:ctl.signal}),{name:'AbortError'});
 await assert.rejects(executeHeadlessReceipt(runtime,cfg,'fixture',req,undefined,{signal:ctl.signal}),{name:'AbortError'});
 assert.equal(requests,0);
 for(const invoke of [request=>callText(cfg,'fixture',request,{signal:active.signal}),request=>executeHeadlessReceipt(runtime,cfg,'fixture',request,undefined,{signal:active.signal})]){
  var active=new AbortController();
  await assert.rejects(invoke(async(_url,opts)=>{active.abort();assert.equal(opts.signal.aborted,true);opts.signal.throwIfAborted();}),{name:'AbortError'});
 }
});
test('event worker discards result on cancellation and does not re-execute redelivery',async()=>{
 const cfg={origin:'https://fixture.invalid',model:'fixture',owners:new Set([owner]),daily:2},runtime={origin:'https://fixture.run.app',authMode:'cloud-run',owner};
 const job={id,owner_id:owner,kind:'headless',state:'queued',model:'fixture',created_at:new Date().toISOString(),due_at:new Date().toISOString(),execution_fingerprint:eventFingerprint(cfg,runtime)};
 let requested=false,executions=0,notices=0;
 const c={query:async(sql,p)=>{
  if(sql.includes('pg_advisory'))return {rows:[]};
  if(sql.startsWith('SELECT * FROM hub_cloud_jobs'))return {rowCount:1,rows:[{...job}]};
  if(sql.startsWith('SELECT job_id FROM hub_job_cancel_requests'))return {rowCount:requested?1:0,rows:requested?[{job_id:id}]:[]};
  if(sql.includes("SET state='running'"))job.state='running';
  if(sql.includes('runtime_elapsed_ms')){job.state=p[1];job.result=p[2];}
  if(sql.startsWith('INSERT INTO hub_notifications'))notices++;
  return {rowCount:1,rows:[]};
 }};
 const options={transaction:fn=>fn(c),cfg,runtime,jobId:id,action:'run',execute:async()=>{executions++;requested=true;return {text:'discard me',elapsedMs:500};}};
 await processEventJob(options);await processEventJob(options);
 assert.equal(job.state,'cancelled');assert.equal(job.result,null);assert.equal(executions,1);assert.equal(notices,1);
});
test('case variants use one cancellation lock namespace independent of owner locks',async()=>{
 let call;await lockCancellation({query:async(sql,params)=>call={sql,params}},id.toUpperCase());
 assert.match(call.sql,/pg_advisory_xact_lock\(20820,hashtext\(lower\(/);assert.deepEqual(call.params,[id.toUpperCase()]);
});
test('migration 020 is registered, additive and has a private cancellation table',()=>{
 const source=readFileSync(new URL('../src/migrate.mjs',import.meta.url),'utf8');
 const list=[...source.matchAll(/'([0-9]{3}_[a-z_]+\.sql)'/g)].map(m=>m[1]);
 assert.equal(list.length,20);assert.ok(list.includes('020_reminder_cancel.sql'));assert.ok(list.includes('021_job_stream.sql'));assert.equal(list.at(-1),'022_stream_push.sql');
 const sql=readFileSync(new URL('../migrations/020_reminder_cancel.sql',import.meta.url),'utf8');
 assert.match(sql,/UNIQUE INDEX.*\(owner_id,request_id\)/);assert.match(sql,/job_id uuid PRIMARY KEY REFERENCES hub_cloud_jobs\(id\) ON DELETE CASCADE/);
 assert.match(sql,/hub_job_cancel_requests ENABLE ROW LEVEL SECURITY/);assert.match(sql,/REVOKE ALL ON hub_job_cancel_requests FROM PUBLIC/);
});
test('event cancellation preserves exactly-once measured or conservative settlement',async()=>{
 for(const measured of [true,false]){
  const cfg={origin:'https://fixture.invalid',model:'fixture',owners:new Set([owner]),daily:2},runtime={origin:'https://fixture.run.app',authMode:'cloud-run',owner};
  const job={id,owner_id:owner,kind:'headless',state:'queued',model:'fixture',created_at:new Date().toISOString(),due_at:new Date().toISOString(),execution_fingerprint:eventFingerprint(cfg,runtime)};
  const grant={id:randomUUID(),seconds:60,max_task_seconds:20,max_concurrent_tasks:1,ends_at:new Date(Date.now()+60000).toISOString()};
    let hold=null,requested=false,calls=0,settlements=0;const order=[];
  const c={query:async(sql,p)=>{
   if(sql.includes('pg_advisory')){order.push(sql.includes('20820')?'cancel-lock':'owner-lock');return {rows:[]};}
   if(sql.startsWith('SELECT * FROM hub_cloud_jobs'))return {rowCount:1,rows:[{...job}]};
   if(sql.startsWith('SELECT job_id FROM hub_job_cancel_requests'))return {rowCount:requested?1:0,rows:requested?[{job_id:id}]:[]};
   if(sql.startsWith('SELECT * FROM hub_compute_holds'))return {rowCount:hold?1:0,rows:hold?[hold]:[]};
   if(sql.startsWith('SELECT * FROM hub_compute_grants'))return {rowCount:1,rows:[grant]};
   if(sql.includes('AS used FROM hub_compute_holds'))return {rows:[{used:0}]};
   if(sql.includes('AS active FROM hub_compute_holds'))return {rows:[{active:0}]};
   if(sql.startsWith('INSERT INTO hub_compute_holds')){hold={state:'held',reserved_seconds:p[3]};return {rowCount:1};}
   if(sql.startsWith('UPDATE hub_compute_holds')){assert.equal(hold.state,'held');settlements++;hold={...hold,charged_seconds:p[1],state:p[2]};return {rows:[hold]};}
   if(sql.includes("SET state='running'"))job.state='running';
      if(sql.includes('runtime_elapsed_ms')){order.push('finalize');job.state=p[1];job.result=p[2];}
   return {rowCount:1,rows:[]};
  }};
  const opts={transaction:fn=>fn(c),cfg,runtime,jobId:id,action:'run',entitlements:{trialPlan:'fixture'},execute:async()=>{calls++;requested=true;if(!measured)throw Error('aborted');return {text:'discard',elapsedMs:1500};}};
  await processEventJob(opts);await processEventJob(opts);
  assert.equal(job.state,'cancelled');assert.equal(job.result,null);assert.equal(calls,1);assert.equal(settlements,1);
    assert.equal(hold.charged_seconds,measured?2:20);assert.equal(hold.state,measured?'settled':'uncertain');
  assert.equal(order[order.indexOf('finalize')-1],'owner-lock');
 }
});
test('cancellation grants permit API intent only, worker read only; no broad roles',async()=>{
 const calls=[];await installCancellationPolicy({query:async sql=>calls.push(sql)},{schema:'fixture_schema',api:'fixture_api',worker:'fixture_worker'});
 assert.ok(calls.includes('GRANT SELECT,INSERT(job_id,owner_id) ON fixture_schema.hub_job_cancel_requests TO fixture_api'));
 assert.ok(calls.includes('GRANT SELECT ON fixture_schema.hub_job_cancel_requests TO fixture_worker'));
 assert.ok(calls.some(sql=>sql.includes("j.state='running'")&&sql.includes('j.owner_id=fixture_schema.hub_job_cancel_requests.owner_id')));
 assert.ok(!calls.some(sql=>/^GRANT.*\b(UPDATE|DELETE|ALL)\b/.test(sql)));
 await assert.rejects(installCancellationPolicy({query:async()=>{}},{schema:'bad;sql',api:'fixture_api',worker:'fixture_worker'}));
});
