import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {assertDisposableDatabaseUrl} from './disposable-database-url.mjs';
import {workspaceRoute} from '../src/workspace.mjs';
import {intelligenceRoute,tickJobs} from '../src/intelligence.mjs';
import {processEventJob,eventFingerprint} from '../src/event-headless.mjs';
import {issueSubscriptionPeriod,reserveComputeSeconds} from '../src/compute-entitlements.mjs';
import {tickSchedules,operationsRoute} from '../src/operations.mjs';
import {filesRoute} from '../src/files.mjs';
import {syncRoute} from '../src/sync.mjs';
import {assignmentRoute,deviceInboxRoute} from '../src/device-inbox.mjs';
const url=process.env.TOMNY_CLOUD_TEST_DATABASE_URL;
test('real PostgreSQL schema, tenant queries, conflict, worker and recurring reminder',{skip:!url,timeout:30000},async()=>{
         assertDisposableDatabaseUrl(url);
  const pool=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:5000});
 const db=await pool.connect(),schema='cloud_test_'+randomUUID().replaceAll('-','');
 const owner=randomUUID(),other=randomUUID(),id=randomUUID();
 const transaction=async fn=>{await db.query('BEGIN');try{const result=await fn(db);await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}};
 try{
  await db.query('CREATE SCHEMA '+schema);
  await db.query('SET search_path TO '+schema);
  for(const file of ['001_devices.sql','002_workspace_tasks.sql','003_cloud_jobs.sql',
    '004_cloud_files.sql','005_operations.sql','006_device_inbox.sql','007_fishing.sql',
    '008_object_storage.sql','009_connectors.sql','010_workflows.sql','011_push.sql',
    '012_job_context.sql',
    '013_oauth_mcp.sql',
    '015_headless_jobs.sql',
    '017_event_headless.sql','018_compute_entitlements.sql',
    '019_runtime_recovery_local_channel.sql','020_reminder_cancel.sql','021_job_stream.sql','022_stream_push.sql'])await db.query(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
  const invoke=async(route,path,method,input={},actor=owner)=>{
   let result;await route({path:path.split('?')[0],method,owner:actor,db,req:{url:path},res:{},body:async()=>input,send:(res,status,value)=>{result={status,value};},transaction,fail:(status,message)=>{throw Object.assign(Error(message),{status});},cfg:null,workerConfigured:true,admins:new Set()});return result;
  };
  const record={kind:'knowledge',id,revision:0,content:'private searchable content'};
  assert.equal((await invoke(workspaceRoute,'/v1/workspace/records','PUT',record)).value.revision,1);
  await assert.rejects(invoke(workspaceRoute,'/v1/workspace/records','PUT',record),{status:409});
  assert.equal((await invoke(workspaceRoute,'/v1/workspace/records','GET',{},other)).value.items.length,0);
  assert.equal((await invoke(workspaceRoute,'/v1/workspace/records','GET')).value.items.length,1);
  const job={requestId:randomUUID(),kind:'reminder',prompt:'test'};
  const a=await invoke(intelligenceRoute,'/v1/cloud-jobs','POST',job);
  assert.equal((await invoke(intelligenceRoute,'/v1/cloud-jobs','POST',job)).value.id,a.value.id);
  await tickJobs({db,transaction,cfg:null});
  assert.equal((await invoke(intelligenceRoute,'/v1/cloud-jobs','GET')).value.items[0].state,'completed');
  assert.equal((await invoke(intelligenceRoute,'/v1/notifications','GET')).value.items.length,1);
  await invoke(operationsRoute,'/v1/schedules','POST',{message:'repeat',intervalMinutes:60,nextAt:new Date().toISOString()});
  await tickSchedules({transaction});
  assert.equal((await invoke(intelligenceRoute,'/v1/notifications','GET')).value.items.length,2);
  assert.equal((await invoke(intelligenceRoute,'/v1/notifications','GET',{},other)).value.items.length,0);
  const file=await invoke(filesRoute,'/v1/workspace/files','POST',{name:'test.txt',mime:'text/plain',base64:'dGVzdA=='});
  assert.equal(file.status,201);
    await assert.rejects(invoke(filesRoute,'/v1/workspace/files/'+file.value.id,'DELETE',{},other),{status:404});
  const device=randomUUID(),otherDevice=randomUUID(),credential='a'.repeat(43);
  const digest=createHash('sha256').update(credential).digest('hex');
  await db.query("INSERT INTO hub_devices(id,owner_id,name,platform,credential_hash) VALUES($1,$2,'Desktop','desktop',$3),($4,$5,'Other','desktop',$6)",[device,owner,digest,otherDevice,other,'b'.repeat(64)]);
  const assignment={requestId:randomUUID(),deviceId:device,title:'offline task'};
  const submitted=await invoke(assignmentRoute,'/v1/device-assignments','POST',assignment);
  assert.equal(submitted.value.state,'queued');
  assert.equal((await invoke(assignmentRoute,'/v1/device-assignments','POST',assignment)).value.id,submitted.value.id);
  await assert.rejects(invoke(assignmentRoute,'/v1/device-assignments','POST',{...assignment,requestId:randomUUID(),deviceId:otherDevice}),{status:404});
  const inbox='/v1/agent-connect/devices/'+device+'/inbox';
  const inboxCall=async(path,method,input={})=>{
    let result;await deviceInboxRoute({path,method,credential,db,req:{},res:{},body:async()=>input,send:(r,s,v)=>{result=v;},transaction});return result;
  };
  assert.equal((await inboxCall(inbox,'GET')).items.length,1);
  const taskPath=inbox+'/'+submitted.value.id;
  await assert.rejects(inboxCall(taskPath+'/complete','POST',{result:'premature'}),{status:409});
  assert.equal((await inboxCall(taskPath+'/accept','POST')).state,'accepted');
  assert.equal((await inboxCall(taskPath+'/complete','POST',{result:'done'})).state,'completed');
  assert.equal((await inboxCall(inbox,'GET')).items.length,0);
  assert.equal((await invoke(assignmentRoute,'/v1/device-assignments','GET')).value.items[0].result,'done');
  const snap=await invoke(syncRoute,'/v1/workspace/snapshot?kind=knowledge','GET');
  assert.equal(snap.value.items.length,1);
  await invoke(workspaceRoute,'/v1/workspace/records','DELETE',record.id?{kind:record.kind,id:record.id,revision:1}:{});
  assert.equal((await invoke(syncRoute,'/v1/workspace/snapshot?kind=knowledge','GET')).value.items.length,0);
    const pilot={origin:'https://model.example.com',model:'test-model',owners:new Set([owner]),daily:2},runtime={origin:'https://runtime-abc.run.app',authMode:'cloud-run',owner,serviceKey:'test-only'},event={};
   const eventInput={kind:'headless',requestId:randomUUID(),conversationId:randomUUID(),prompt:'event-test',confirmEgress:true};
   let receipt,dispatches=0,calls=0;
   const submit=()=>intelligenceRoute({path:'/v1/cloud-jobs',method:'POST',owner,db,transaction,cfg:pilot,runtime,event,body:async()=>eventInput,dispatch:async(_,row)=>{assert.equal(row.execution_fingerprint,eventFingerprint(pilot,runtime));dispatches++;},send:(r,s,v)=>{receipt=v;}});
   await submit();const eventId=receipt.id;await submit();assert.equal(receipt.id,eventId);assert.equal(dispatches,2);
   await tickJobs({db,transaction,cfg:null});assert.equal((await db.query('SELECT state FROM hub_cloud_jobs WHERE id=$1',[eventId])).rows[0].state,'queued');
      await db.query("INSERT INTO hub_compute_plans(id,monthly_compute_seconds,trial_compute_seconds,trial_days,max_task_seconds,max_concurrent_tasks) VALUES('test-plan',100,20,30,20,1)");
   const options={transaction,cfg:pilot,runtime,jobId:eventId,action:'run',entitlements:{trialPlan:'test-plan'},execute:async(...args)=>{calls++;assert.equal(args[5].maxSeconds,20);return {text:'event result',elapsedMs:12000,usage:{inputTokens:12,outputTokens:4}};}};
   await processEventJob(options);await processEventJob(options);assert.equal(calls,1);
   const done=(await db.query('SELECT state,result,input_tokens,output_tokens FROM hub_cloud_jobs WHERE id=$1',[eventId])).rows[0];
      assert.deepEqual(done,{state:'completed',result:'event result',input_tokens:12,output_tokens:4});
   const hold=(await db.query('SELECT reserved_seconds,charged_seconds,state FROM hub_compute_holds WHERE job_id=$1',[eventId])).rows[0];
   assert.deepEqual(hold,{reserved_seconds:20,charged_seconds:12,state:'settled'});
   assert.equal(await transaction(c=>reserveComputeSeconds(c,{owner,jobId:randomUUID(),policy:{trialPlan:'test-plan'}})),null);
   const month=new Date().toISOString().slice(0,7);
   const grant=await transaction(c=>issueSubscriptionPeriod(c,{owner,planId:'test-plan',month}));
   assert.equal(grant.seconds,100);
   assert.equal((await transaction(c=>issueSubscriptionPeriod(c,{owner,planId:'test-plan',month}))).id,grant.id);
  }finally{
  await db.query('RESET search_path');
  await db.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
  db.release();await pool.end();
 }
});
