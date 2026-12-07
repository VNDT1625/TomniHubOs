import test from 'node:test';
import assert from 'node:assert/strict';
import {intelligenceRoute} from '../src/intelligence.mjs';
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const cfg={origin:'https://model.invalid',model:'test-model',owners:new Set([owner]),daily:20},runtime={origin:'https://runtime-test.run.app',authMode:'cloud-run',owner,serviceKey:'synthetic'};
async function run(user,row,event={}){
 let reads=0,result;
 const db={query:async(sql,args)=>{reads++;assert.match(sql,/FROM hub_compute_allowance WHERE owner_id=\$1/);assert.deepEqual(args,[user]);return {rowCount:row?1:0,rows:row?[row]:[]};}};
 await intelligenceRoute({path:'/v1/headless/allowance',method:'GET',owner:user,db,req:{},res:{},send:(r,status,value)=>result={status,value},cfg,runtime,event});
 return {reads,...result};
}
test('allowance exposes only aggregate counters of authenticated eligible owner',async()=>{
 const r=await run(owner,{state:'trial',remaining_seconds:3599,reserved_seconds:20,active_tasks:1,ends_at:'2026-12-31T00:00:00Z',secret:'never expose'});
 assert.deepEqual(r,{reads:1,status:200,value:{configured:true,state:'trial',remainingSeconds:3599,reservedSeconds:20,activeTasks:1,endsAt:'2026-12-31T00:00:00Z'}});
});
test('nonpilot, disabled, and not activated return unavailable without leaking counters',async()=>{
 assert.deepEqual(await run(other,null),{reads:0,status:200,value:{configured:false}});
 assert.deepEqual(await run(owner,null,null),{reads:0,status:200,value:{configured:false}});
 assert.deepEqual(await run(owner,null),{reads:1,status:200,value:{configured:false}});
});
test('invalid or negative counters fail closed',async()=>{
 await assert.rejects(run(owner,{state:'trial',remaining_seconds:-1,reserved_seconds:0,active_tasks:0}),{status:503});
});
