import {test} from 'node:test';
import assert from 'node:assert/strict';
import {eventConfig,eventFingerprint,taskSpec,dispatchEventJob,processEventJob} from '../src/event-headless.mjs';
import {intelligenceRoute,textConfig} from '../src/intelligence.mjs';
import {streamUsage} from '../runtime/stream-usage.mjs';
const owner='11111111-1111-1111-1111-111111111111',id='22222222-2222-2222-2222-222222222222',requestId='33333333-3333-3333-3333-333333333333';
const cfg={origin:'https://model.example.com',model:'test',owners:new Set([owner]),daily:2};
const runtime={origin:'https://runtime-abc.run.app',authMode:'cloud-run',owner,serviceKey:'test-only'};
const event=eventConfig({TOMNY_EVENT_HEADLESS_ENABLED:'true',TOMNY_TASKS_PROJECT:'test-project',TOMNY_TASKS_REGION:'asia-southeast1',TOMNY_TASKS_QUEUE:'test',TOMNY_TASKS_INVOKER:'dispatch@test-project.iam.gserviceaccount.com',TOMNY_EVENT_WORKER_ORIGIN:'https://worker-abc.run.app'});
const row=()=>({id,owner_id:owner,kind:'headless',dispatch_mode:'event',request_id:requestId,model:'test',prompt:'hello',state:'queued',created_at:new Date().toISOString(),due_at:new Date().toISOString(),execution_fingerprint:eventFingerprint(cfg,runtime)});
test('event mode defaults off and excludes polling',()=>{
 assert.equal(eventConfig({}),null);
 assert.throws(()=>eventConfig({TOMNY_EVENT_HEADLESS_ENABLED:'true',TOMNY_CLOUD_WORKER_ENABLED:'true'}));
 assert.equal(textConfig({TOMNY_TEXT_PILOT_ENABLED:'true',TOMNY_TEXT_API_ORIGIN:cfg.origin,TOMNY_TEXT_MODEL:'test',TOMNY_TEXT_PILOT_ACCOUNTS:owner,TOMNY_TEXT_DAILY_CALLS:'2'},{headlessOnly:true}).key,null);
});
test('named queue events contain only ID/action and fixed authenticated private target',async()=>{
 const job=row(),spec=taskSpec(event,job,'run');
 assert.equal(spec.httpRequest.oidcToken.audience,event.workerOrigin);
 assert.deepEqual(JSON.parse(Buffer.from(spec.httpRequest.body,'base64')),{jobId:id,action:'run'});
 const seen=[];
 await dispatchEventJob(event,job,{identity:async()=>'test',request:async(url,opts)=>{
  assert.equal(url,'https://cloudtasks.googleapis.com/v2/'+event.parent+'/tasks');
  assert.equal(opts.redirect,'error');
  seen.push(JSON.parse(opts.body).task.name);
  return new Response(null,{status:409});
 }});
 assert.deepEqual(seen,[event.parent+'/tasks/expire-'+id,event.parent+'/tasks/run-'+id]);
 await assert.rejects(dispatchEventJob(event,job,{identity:async()=>'test',request:async()=>new Response(null,{status:403})}),{status:503});
});
test('API acknowledges only after both events accepted within transaction; failure rolls back',async()=>{
 const job=row(),events=[];
 const c={query:async(sql)=>{
  if(sql.includes('request_id=$2'))return {rowCount:0,rows:[]};
  if(sql.includes('count(*)'))return {rows:[{n:0}]};
  if(sql.startsWith('INSERT INTO hub_cloud_jobs'))return {rows:[job]};
  return {rows:[]};
 }};
 const transaction=async fn=>{events.push('begin');try{const r=await fn(c);events.push('commit');return r;}catch(e){events.push('rollback');throw e;}};
 const opts={path:'/v1/cloud-jobs',method:'POST',owner,cfg,runtime,event,transaction,body:async()=>({kind:'headless',requestId,prompt:'hello',confirmEgress:true}),send:()=>events.push('ack')};
 await assert.rejects(intelligenceRoute({...opts,dispatch:async()=>{throw Error('queue down');}}));
 assert.deepEqual(events,['begin','rollback']);events.length=0;
 await intelligenceRoute({...opts,dispatch:async()=>events.push('dispatch')});
 assert.deepEqual(events,['begin','dispatch','commit','ack']);
});
test('redelivery never repeats paid execution; owner quota and metering persist',async()=>{
 const job=row();let calls=0,usage=null;
 const c={query:async(sql,p)=>{
  if(sql.startsWith('SELECT *'))return {rowCount:1,rows:[{...job}]};
  if(sql.startsWith('INSERT INTO hub_cloud_usage'))return {rowCount:1};
  if(sql.includes("SET state='running'")){job.state='running';job.started_at=new Date().toISOString();}
  if(sql.includes('runtime_elapsed_ms')){job.state=p[1];usage=p.slice(4);}
  return {rowCount:1,rows:[]};
 }};
 const options={transaction:fn=>fn(c),cfg,runtime,jobId:id,action:'run',execute:async()=>{calls++;return {text:'answer',usage:{inputTokens:300,outputTokens:40}};}};
 await processEventJob(options);await processEventJob(options);
 assert.equal(calls,1);assert.deepEqual(usage,[300,40]);
 job.state='running';job.started_at=new Date().toISOString();
 await assert.rejects(processEventJob(options),{status:503});
 assert.equal(calls,1);
});
test('watchdog marks unstarted/unknown jobs without provider call',async()=>{
 const job=row();let state;
 const c={query:async(sql,p)=>{
  if(sql.startsWith('SELECT *'))return {rowCount:1,rows:[job]};
  if(sql.startsWith('UPDATE'))state=p[1];
  return {rowCount:1,rows:[]};
 }};
 const o={transaction:fn=>fn(c),cfg,runtime,jobId:id,action:'expire',now:Date.now()+481000,execute:async()=>{throw Error('must never call');}};
 await processEventJob(o);assert.equal(state,'failed');job.state='running';
 await processEventJob(o);assert.equal(state,'uncertain');
});
test('SSE usage honors chunk splits, missing usage is unknown, not zero',()=>{
 const u=streamUsage();u.push(Buffer.from('data: {"usage":{"prompt_tokens":'));u.push(Buffer.from('123,"completion_tokens":45}}\n\ndata: [DONE]\n\n'));
 assert.deepEqual(u.finish(),{inputTokens:123,outputTokens:45});
 const empty=streamUsage();empty.push(Buffer.from('data: [DONE]\n'));assert.equal(empty.finish(),null);
});
