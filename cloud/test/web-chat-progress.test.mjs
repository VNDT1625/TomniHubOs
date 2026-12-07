import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveRefresh,jobProgress,permissionEvents,loadPermissionHistory,requestCloudCancel,cancellationMessage} from '../web/chat-workspace.js';
import {localAgentAccountRoute} from '../src/local-agent-channel.mjs';
const id='33333333-3333-4333-8333-333333333333',device='44444444-4444-4444-8444-444444444444',owner='11111111-1111-4111-8111-111111111111';
function clock(){
 const timers=new Map();let seq=0;
 return {timers,schedule:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq},unschedule:id=>timers.delete(id),delay:()=>[...timers.values()][0]?.ms,async tick(){const [key,{fn}]=timers.entries().next().value;timers.delete(key);await fn();}};
}
test('adaptive polling doubles on unchanged and error, caps at 30s and resets on progress',async()=>{
 const c=clock();let outcome={changed:false};
 const live=createLiveRefresh({...c,interval:2000,maxInterval:30000,shouldRefresh:()=>true,refresh:async()=>outcome});
 live.start();assert.equal(c.delay(),2000);
 for(const ms of [4000,8000,16000,30000,30000]){await c.tick();assert.equal(c.delay(),ms);}
 outcome={failed:true};await c.tick();assert.equal(c.delay(),30000);
 outcome={changed:true};await c.tick();assert.equal(c.delay(),2000);live.stop();assert.equal(c.timers.size,0);
});
test('offline stops scheduled reads; wake resumes at base; logout invalidates old timer',async()=>{
 const c=clock();let online=true,calls=0;
 const live=createLiveRefresh({...c,interval:2000,shouldRefresh:()=>online,refresh:async()=>{calls++;return {changed:false}}});
 live.start();const old=[...c.timers.values()][0].fn;
 online=false;live.sync();assert.equal(c.timers.size,0);
 online=true;live.wake();assert.equal(c.delay(),2000);
 live.stop();await old();assert.equal(calls,0);assert.equal(c.timers.size,0);
});
test('progress uses actual state and only server-provided partial or final output',()=>{
 assert.deepEqual(jobProgress({state:'running'}),{label:'Running · awaiting server output',active:true,output:null,partial:false});
 assert.equal(jobProgress({state:'queued'}).active,true);
 assert.deepEqual(jobProgress({state:'running',partialResult:'abc'}),{label:'Running · awaiting server output',active:true,output:'abc',partial:true});
 assert.equal(jobProgress({state:'completed',partial_result:'old',result:'final'}).output,'final');
 assert.equal(jobProgress({state:'cancel_requested'}).active,true);
 assert.equal(jobProgress({state:'cancelled'}).active,false);
});
test('permission history only derives actual grant/revoke/expiry timestamps',()=>{
 const now=Date.parse('2026-12-07T12:00:00Z'),created_at='2026-12-06T10:00:00Z',expires_at='2026-12-07T10:00:00Z';
 const base={id,device_id:device,name:'PC',created_at,expires_at};
 assert.deepEqual(permissionEvents([base],now).map(e=>e.kind),['expired','granted']);
 assert.deepEqual(permissionEvents([{...base,revoked_at:'2026-12-06T11:00:00Z'}],now).map(e=>e.kind),['revoked','granted']);
 assert.deepEqual(permissionEvents([{...base,device_revoked_at:'2026-12-06T11:00:00Z'}],now).map(e=>e.kind),['device revoked','granted']);
 assert.deepEqual(permissionEvents([{...base,expires_at:'2026-12-08T10:00:00Z'}],now).map(e=>e.kind),['granted']);
 assert.deepEqual(permissionEvents([{id:'invalid'}],now),[]);
});
test('permission history unavailable is distinct from empty, auth failures propagate',async()=>{
 assert.deepEqual(await loadPermissionHistory(async path=>{assert.equal(path,'/v1/local-agent/permission-history');return {items:[]}}),{available:true,events:[]});
 assert.deepEqual(await loadPermissionHistory(async()=>{throw Object.assign(Error('disabled'),{status:503})}),{available:false,events:[]});
 await assert.rejects(loadPermissionHistory(async()=>{throw Object.assign(Error('unauthorized'),{status:401})}),{status:401});
});
test('history backend reads bounded owner-scoped channel metadata without audit grants or secrets',async()=>{
 let result;const row={id,device_id:device,name:'PC',created_at:'2026-12-06',expires_at:'2026-12-07',revoked_at:null,device_revoked_at:null,credential_hash:'do-not-expose',session_id:'private'};
 const args={path:'/v1/local-agent/permission-history',method:'GET',owner,enabled:true,db:{query:async(sql,params)=>{
  assert.match(sql,/c.owner_id=\$1/);assert.match(sql,/d.owner_id=c.owner_id/);assert.match(sql,/LIMIT 100/);
  assert.doesNotMatch(sql,/credential_hash|session_id|hub_local_agent_audit|SELECT \*/i);
  assert.deepEqual(params,[owner]);return {rows:[row]};
 }},send:(_res,status,body)=>{result={status,body}}};
 assert.equal(await localAgentAccountRoute(args),true);assert.equal(result.status,200);
 assert.deepEqual(Object.keys(result.body.items[0]).sort(),['id','device_id','name','created_at','expires_at','revoked_at','device_revoked_at'].sort());
 await assert.rejects(localAgentAccountRoute({...args,enabled:false}),{status:503});
});
test('new Cloud cancellation contract: accepted intent is not terminal cancellation',async()=>{
 const result=await requestCloudCancel(async(_path,method)=>method==='POST'?{ok:true,state:'cancel_requested'}:{id,state:'cancel_requested'},{id,target:'cloud',state:'running'});
 assert.match(cancellationMessage(result),/stop is not confirmed/);
 assert.equal(jobProgress(result.job).active,true);
});
