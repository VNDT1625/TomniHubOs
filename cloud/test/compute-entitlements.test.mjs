import {test} from 'node:test';
import assert from 'node:assert/strict';
import {entitlementConfig,reservationSeconds,reserveComputeSeconds,settleComputeSeconds} from '../src/compute-entitlements.mjs';
const grant={id:'g',seconds:300,max_task_seconds:90,max_concurrent_tasks:1,ends_at:new Date(Date.now()+86400000).toISOString()};
test('plans are opt-in and no price/minutes hardcoded',()=>{
 assert.equal(entitlementConfig({}),null);
 assert.throws(()=>entitlementConfig({TOMNY_COMPUTE_ENTITLEMENTS_ENABLED:'true'}));
 assert.equal(entitlementConfig({TOMNY_COMPUTE_ENTITLEMENTS_ENABLED:'true',TOMNY_COMPUTE_TRIAL_PLAN:'trial.v2'}).trialPlan,'trial.v2');
});
test('reservation limited by balance, concurrency and expiry',()=>{
 assert.equal(reservationSeconds(grant,0,0),90);
 assert.equal(reservationSeconds(grant,287,0),13);
 assert.equal(reservationSeconds(grant,295,0),0);
 assert.equal(reservationSeconds(grant,0,1),0);
 assert.equal(reservationSeconds({...grant,ends_at:new Date(Date.now()-1000).toISOString()},0,0),0);
});
test('reserve under owner lock and never create another trial for prior owner',async()=>{
 const sqls=[];
 const c={query:async(sql,p)=>{sqls.push(sql);
 if(sql.includes('WHERE job_id='))return {rowCount:0};
 if(sql.includes('ORDER BY'))return {rowCount:1,rows:[grant]};
 if(sql.includes(' AS used'))return {rows:[{used:288}]};
 if(sql.includes(' AS active'))return {rows:[{active:0}]};
 return {rowCount:1,rows:[]};
 }};
 assert.equal((await reserveComputeSeconds(c,{owner:'o',jobId:'j',policy:{trialPlan:'t'}})).seconds,12);
 assert.match(sqls[0],/advisory_xact_lock/);
 const old={query:async sql=>sql.includes('SELECT id FROM')?{rowCount:1}: {rowCount:0,rows:[]}};
 assert.equal(await reserveComputeSeconds(old,{owner:'o',jobId:'j',policy:{trialPlan:'t'}}),null);
});
test('settle completion rounded up, uncertainty charges hold, no double settlement',async()=>{
 for(const [outcome,elapsed,expected,state] of [['completed',12501,13,'settled'],['uncertain',null,90,'uncertain'],['completed',90001,90,'uncertain'],['not-started',null,0,'settled']]){
 let h={state:'held',reserved_seconds:90};
 const c={query:async(sql,p)=>{
  if(sql.startsWith('SELECT *'))return {rowCount:1,rows:[h]};
  if(sql.startsWith('UPDATE')){h={...h,charged_seconds:p[1],state:p[2]};return {rows:[h]};}
  return {rows:[]};
 }};
 const r=await settleComputeSeconds(c,{owner:'o',jobId:'j',outcome,elapsedMs:elapsed});assert.equal(r.charged_seconds,expected);assert.equal(r.state,state);
 assert.equal((await settleComputeSeconds(c,{owner:'o',jobId:'j',outcome:'not-started'})).charged_seconds,expected);
 }
});
