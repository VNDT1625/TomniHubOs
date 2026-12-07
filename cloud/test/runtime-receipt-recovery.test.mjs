import test from 'node:test';
import assert from 'node:assert/strict';
import {processEventJob,eventFingerprint} from '../src/event-headless.mjs';
const owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
const cfg={origin:'https://model.example.com',model:'test',owners:new Set([owner]),daily:2};
const runtime={origin:'https://runtime-abc.run.app',authMode:'cloud-run',owner,serviceKey:'synthetic'};
function fixture(){
 let job={id,owner_id:owner,kind:'headless',dispatch_mode:'event',model:'test',prompt:'hello',state:'queued',created_at:new Date().toISOString(),due_at:new Date().toISOString(),execution_fingerprint:eventFingerprint(cfg,runtime)},receipt=null,calls=0,usage=0,notices=0,failFinal=true,failReceipt=false;
 const transaction=async fn=>{
  const before=structuredClone({job,receipt,usage,notices});
  try{return await fn({query:async(sql,p)=>{
       if(sql.includes('pg_advisory_xact_lock'))return {rows:[]};
    if(sql.startsWith('SELECT job_id FROM hub_job_cancel_requests'))return {rowCount:0,rows:[]};
    if(sql.startsWith('SELECT * FROM hub_cloud_jobs'))return {rowCount:1,rows:[{...job}]};
   if(sql.startsWith('SELECT * FROM hub_runtime_receipts'))return {rowCount:receipt?1:0,rows:receipt?[receipt]:[]};
   if(sql.startsWith('SELECT state,owner_id'))return {rowCount:1,rows:[job]};
   if(sql.startsWith('INSERT INTO hub_cloud_usage')){usage++;return {rowCount:1};}
   if(sql.includes("SET state='running'")){job.state='running';job.started_at=new Date().toISOString();return {rowCount:1};}
   if(sql.startsWith('INSERT INTO hub_runtime_receipts')){if(failReceipt)throw Error('connection lost before receipt');receipt={job_id:p[0],owner_id:p[1],execution_fingerprint:p[2],state:p[3],result:p[4],elapsed_ms:p[5],charged_elapsed_ms:p[6],input_tokens:p[7],output_tokens:p[8]};return {rowCount:1};}
   if(sql.includes('runtime_elapsed_ms')){if(failFinal){failFinal=false;throw Error('connection lost during finalization');}if(job.state!=='running')return {rowCount:0};job.state=p[1];job.result=p[2];return {rowCount:1};}
   if(sql.startsWith('INSERT INTO hub_notifications')){notices++;return {rowCount:1};}
   if(sql.startsWith('UPDATE hub_cloud_jobs')){job.state=p[1];return {rowCount:1};}
   throw Error('Unexpected query');
  }});}catch(e){({job,receipt,usage,notices}=before);throw e;}
 };
 const options={transaction,cfg,runtime,jobId:id,action:'run',durableReceipts:true,execute:async()=>{calls++;return {text:'verified answer',elapsedMs:1200,usage:{inputTokens:8,outputTokens:4}};}};
 return {options,state:()=>({job,receipt,calls,usage,notices}),loseReceipt:()=>{failReceipt=true;}};
}
test('Cloud worker recovers durable receipt after database disconnect and settles without rerunning provider',async()=>{
 const f=fixture();
 await assert.rejects(processEventJob(f.options),/connection lost during finalization/);
 assert.equal(f.state().job.state,'running');assert.equal(f.state().receipt.result,'verified answer');assert.equal(f.state().calls,1);
 await processEventJob(f.options);await processEventJob(f.options);
 assert.equal(f.state().job.state,'completed');assert.equal(f.state().job.result,'verified answer');assert.equal(f.state().calls,1);assert.equal(f.state().usage,1);assert.equal(f.state().notices,1);
});
test('without durable receipt, interrupted run is never replayed even on watchdog',async()=>{
 const f=fixture();f.loseReceipt();
 await assert.rejects(processEventJob(f.options),/connection lost before receipt/);
 assert.equal(f.state().receipt,null);await assert.rejects(processEventJob(f.options),{status:503});
 await processEventJob({...f.options,action:'expire',now:Date.now()+481000});
 assert.equal(f.state().job.state,'uncertain');assert.equal(f.state().calls,1);
});
