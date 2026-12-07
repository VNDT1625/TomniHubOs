import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runtimeConfig,headlessEligible,executeHeadless} from '../runtime/worker-client.mjs';
import {jobInput,intelligenceRoute,tickJobs} from '../src/intelligence.mjs';
const owner='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222',id='33333333-3333-3333-3333-333333333333';
const cfg={owners:new Set([owner]),model:'test',daily:1};
const runtime={origin:'https://runtime.example.com',serviceKey:'test-only',owner};
const input={requestId:id,kind:'headless',prompt:'hello',confirmEgress:true};
test('headless is off by default and restricted to one explicit pilot account',()=>{
 assert.equal(runtimeConfig({}),null);
 assert.equal(headlessEligible(runtime,cfg,owner),true);
 assert.equal(headlessEligible(runtime,{...cfg,owners:new Set([other,owner])},other),false);
 assert.throws(()=>jobInput(input,cfg,owner),{status:403});
 assert.throws(()=>jobInput({...input,confirmEgress:false},cfg,owner,Date.now(),runtime),{status:400});
 assert.equal(jobInput(input,cfg,owner,Date.now(),runtime).kind,'headless');
});
test('runtime transport is fixed, no provider credentials or local paths forwarded',async()=>{
 const result=await executeHeadless(runtime,{...cfg,key:'upstream-private'},'hello',async(url,opts)=>{
 assert.equal(url,runtime.origin+'/v1/run');assert.equal(opts.redirect,'error');
 assert.deepEqual(JSON.parse(opts.body),{prompt:'hello',model:'test'});
 return Response.json({coreHealthy:true,text:'answer'});
 });
 assert.equal(result,'answer');
 await assert.rejects(executeHeadless(runtime,cfg,'hello',async()=>Response.json({coreHealthy:false,text:'fake'})));
});
test('conversation list uses verified owner and exact conversation ID',async()=>{
 let sent;
 await intelligenceRoute({path:'/v1/headless/jobs/'+id,method:'GET',owner,db:{query:async(sql,params)=>{assert.deepEqual(params,[owner,id]);assert.match(sql,/kind='headless'/);return {rows:[]};}},send:(r,s,v)=>sent=v});
 assert.deepEqual(sent,{items:[]});
});
test('worker uses real runtime route only after reserving common daily quota',async()=>{
 let requests=0,finished;
 const c={query:async(sql,params)=>{
  if(sql.startsWith("UPDATE hub_cloud_jobs SET state='uncertain'"))return {rows:[]};
  if(sql.startsWith('SELECT * FROM hub_cloud_jobs'))return {rowCount:1,rows:[{id,owner_id:owner,kind:'headless',model:'test',prompt:'hello'}]};
  if(sql.startsWith('INSERT INTO hub_cloud_usage'))return {rowCount:1};
  if(sql.startsWith('UPDATE hub_cloud_jobs SET state=$2'))finished=params;
  return {rowCount:1,rows:[]};
 }};
 await tickJobs({transaction:fn=>fn(c),cfg,runtime,request:async(url)=>{requests++;assert.equal(url,runtime.origin+'/v1/run');return Response.json({coreHealthy:true,text:'answer'});}});
 assert.equal(requests,1);assert.deepEqual(finished,[id,'completed','answer']);
});
