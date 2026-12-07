import test from 'node:test';
import assert from 'node:assert/strict';
import {canCancelJob,cancelQueuedJob,hasActiveJobs,createLiveRefresh} from '../web/chat-workspace.js';
import {intelligenceRoute} from '../src/intelligence.mjs';
const id='33333333-3333-4333-8333-333333333333';
const owner='11111111-1111-4111-8111-111111111111';
test('only queued Cloud jobs expose cancel; running and terminal jobs do not send a request',async()=>{
  const calls=[],api=async(...args)=>{calls.push(args);return {ok:true}};
  for(const state of ['running','completed','failed','cancelled','uncertain']){
    assert.equal(canCancelJob({target:'cloud',state,id}),false);
    await assert.rejects(cancelQueuedJob(api,{target:'cloud',state,id}),/Only queued/);
  }
  assert.equal(canCancelJob({target:'local-agent',state:'queued',id}),false);
  await cancelQueuedJob(api,{target:'cloud',state:'queued',id});
  assert.deepEqual(calls,[['/v1/cloud-jobs/'+id+'/cancel','POST',{}]]);
});
test('backend running cancellation records intent, queued cancellation is immediate, and both constrain owner',async()=>{
  let state='running',requested=false,result;
  const db={query:async(sql,params)=>{
    if(sql.includes('pg_advisory_xact_lock')){assert.deepEqual(params,[id]);return {rows:[]};}
    if(sql.startsWith('UPDATE')){assert.match(sql,/owner_id=\$1 AND id=\$2 AND state='queued'/);assert.deepEqual(params,[owner,id]);if(state==='queued'){state='cancelled';return {rowCount:1}}return {rowCount:0};}
    if(sql.startsWith('SELECT state')){assert.deepEqual(params,[owner,id]);return {rowCount:1,rows:[{state}]};}
    assert.match(sql,/INSERT INTO hub_job_cancel_requests.*ON CONFLICT/);assert.deepEqual(params,[id,owner]);requested=true;return {rowCount:1};
  }};
  const args={path:'/v1/cloud-jobs/'+id+'/cancel',method:'POST',owner,db,transaction:fn=>fn(db),send:(_res,status,body)=>{result={status,body}}};
  await intelligenceRoute(args);assert.equal(state,'running');assert.equal(requested,true);
  assert.deepEqual(result,{status:202,body:{ok:true,state:'cancel_requested'}});
  state='queued';await intelligenceRoute(args);
  assert.deepEqual(result,{status:200,body:{ok:true,state:'cancelled'}});
  assert.equal(state,'cancelled');
});
function clock(){
  let seq=0;const timers=new Map();
  return {timers,schedule:(fn,ms)=>{assert(ms>=5000&&ms<=30000);timers.set(++seq,fn);return seq},unschedule:id=>timers.delete(id),tick:async()=>{const [id,fn]=timers.entries().next().value;timers.delete(id);await fn()}};
}
test('active task history refreshes without overlap and stops after terminal result',async()=>{
  const c=clock();let jobs=[{state:'running'}],calls=0,finish;
  const live=createLiveRefresh({...c,shouldRefresh:()=>hasActiveJobs(jobs),refresh:()=>{calls++;return new Promise(resolve=>{finish=resolve})}});
  live.start();live.sync();assert.equal(c.timers.size,1);
  const pending=c.tick();live.sync();assert.equal(c.timers.size,0);assert.equal(calls,1);
  jobs=[{state:'completed',result:'done'}];finish();await pending;
  assert.equal(c.timers.size,0);
  jobs=[{state:'queued'}];live.sync();assert.equal(c.timers.size,1);
  live.stop();assert.equal(c.timers.size,0);
});
test('read failure retries without submitting jobs; logout stops scheduled refresh',async()=>{
  const c=clock();let calls=0;
  const live=createLiveRefresh({...c,shouldRefresh:()=>true,refresh:async()=>{calls++;throw Error('offline')}});
  live.start();await c.tick();assert.equal(calls,1);assert.equal(c.timers.size,1);
  live.stop();live.sync();assert.equal(c.timers.size,0);
  live.start();await c.tick();assert.equal(calls,2);live.stop();
});
test('active state includes Desktop inbox and Agent work; terminal states stay idle',()=>{
  for(const state of ['queued','running','accepted','claimed'])assert.equal(hasActiveJobs([{state}]),true);
  assert.equal(hasActiveJobs(['completed','failed','cancelled','uncertain'].map(state=>({state}))),false);
  assert.equal(hasActiveJobs([]),false);
});
