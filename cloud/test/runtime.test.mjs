import {test} from 'node:test';
import assert from 'node:assert/strict';
import {textConfig,canText,jobInput,callText,tickJobs,intelligenceRoute} from '../src/intelligence.mjs';
import {fileInput,filesRoute} from '../src/files.mjs';
import {rateLimiter} from '../src/rate-limit.mjs';
const owner='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222',id='33333333-3333-3333-3333-333333333333';
const cfg=textConfig({TOMNY_TEXT_PILOT_ENABLED:'true',TOMNY_TEXT_API_ORIGIN:'https://provider.example.com',TOMNY_TEXT_API_KEY:'test-only',TOMNY_TEXT_MODEL:'test-model',TOMNY_TEXT_PILOT_ACCOUNTS:owner,TOMNY_TEXT_DAILY_CALLS:'2'});
test('AI pilot disabled by default and restricted to approved accounts',()=>{
  assert.equal(textConfig({}),null);assert.equal(canText(cfg,owner),true);assert.equal(canText(cfg,other),false);
  assert.throws(()=>textConfig({TOMNY_TEXT_PILOT_ENABLED:'true',TOMNY_TEXT_API_ORIGIN:'http://provider.example.com'}));
  const input={requestId:id,kind:'text',prompt:'hello'};
  assert.throws(()=>jobInput(input,cfg,owner),{status:400});
  assert.throws(()=>jobInput({...input,confirmEgress:true},cfg,other),{status:403});
  assert.equal(jobInput({...input,confirmEgress:true},cfg,owner).model,'test-model');
  assert.throws(()=>jobInput({...input,confirmEgress:true,dueAt:new Date(Date.now()+120000).toISOString()},cfg,owner),{status:400});
  assert.equal(jobInput({...input,kind:'reminder'},null,owner).model,null);
});
test('AI call fixed model, no tools, bounded output, no redirects',async()=>{
  const result=await callText(cfg,'hello',async(url,options)=>{
    assert.equal(url,'https://provider.example.com/v1/chat/completions');assert.equal(options.redirect,'error');
    const body=JSON.parse(options.body);assert.equal(body.model,'test-model');assert.equal(body.max_tokens,512);assert.equal(body.tools,undefined);assert.deepEqual(body.messages,[{role:'user',content:'hello'}]);
    return Response.json({choices:[{message:{content:'result'}}]});
  });assert.equal(result,'result');
  await assert.rejects(callText(cfg,'hello',async()=>Response.json({choices:[]})),/No text/);
  await assert.rejects(callText(cfg,'hello',async()=>new Response('x'.repeat(262145))),/too large/);
});
function workerFixture(row,{budget=true}={}){
  const queries=[];const client={query:async(sql,params)=>{
    queries.push({sql,params});
    if(sql.includes("started_at<"))return {rows:[],rowCount:0};
    if(sql.includes('FOR UPDATE SKIP LOCKED'))return {rows:[row],rowCount:1};
    if(sql.includes('INSERT INTO hub_cloud_usage'))return {rows:budget?[{calls:1}]:[],rowCount:budget?1:0};
    return {rows:[{id}],rowCount:1};
  }};
  return {queries,transaction:fn=>fn(client)};
}
test('worker processes reminder without calling AI',async()=>{
  const f=workerFixture({id,owner_id:owner,kind:'reminder',prompt:'hello'});
  await tickJobs({...f,cfg:null,request:async()=>{throw Error('must not call provider');}});
  assert.ok(f.queries.some(q=>q.sql.includes("result=prompt")));
  assert.ok(f.queries.some(q=>q.sql.includes('INSERT INTO hub_notifications')));
});
test('worker fails closed before provider call when quota is exhausted',async()=>{
  const f=workerFixture({id,owner_id:owner,kind:'text',model:cfg.model,prompt:'hello'},{budget:false});let calls=0;
  await tickJobs({...f,cfg,request:async()=>{calls++;return Response.json({});}});
  assert.equal(calls,0);assert.ok(f.queries.some(q=>q.params?.includes('Daily pilot limit reached.')));
});
test('worker records uncertain result without retry on provider failure',async()=>{
  const f=workerFixture({id,owner_id:owner,kind:'text',model:cfg.model,prompt:'hello'});let calls=0;
  await tickJobs({...f,cfg,request:async()=>{calls++;throw Error('timeout');}});
  assert.equal(calls,1);assert.ok(f.queries.some(q=>q.params?.[1]==='uncertain'));
  assert.ok(f.queries.findIndex(q=>q.sql.includes('INSERT INTO hub_cloud_usage'))<f.queries.findIndex(q=>q.sql.includes("state='running',started_at")));
});
test('file validation enforces canonical base64 and size',()=>{
  const good={name:'hello.txt',mime:'text/plain',base64:Buffer.from('hello').toString('base64')};
  assert.equal(fileInput(good).bytes.toString(),'hello');
  for(const input of [{...good,name:'../x'},{...good,mime:'text/html'},{...good,base64:'YQ'},{...good,base64:Buffer.alloc(1048577).toString('base64')}])assert.throws(()=>fileInput(input),{status:400});
});
test('file and job queries use owner identity rather than supplied account',async()=>{
  const seen=[];const db={query:async(sql,params)=>{seen.push({sql,params});return {rows:[],rowCount:0};}};
  const common={owner,db,req:{},res:{},send:()=>{},body:async()=>({ownerId:other}),cfg:null};
  await filesRoute({...common,path:'/v1/workspace/files',method:'GET'});
  await intelligenceRoute({...common,path:'/v1/cloud-jobs',method:'GET'});
  await intelligenceRoute({...common,path:'/v1/notifications/read-all',method:'POST'});
  await assert.rejects(filesRoute({...common,path:'/v1/workspace/files/'+id,method:'DELETE'}),{status:404});
  assert.ok(seen.every(q=>q.sql.includes('owner_id')&&q.params.includes(owner)&&!q.params.includes(other)));
});
test('rate limiting bounded buckets and expiry',()=>{
  let t=0;const allow=rateLimiter({limit:2,windowMs:100,maxKeys:1,now:()=>t});
  assert.equal(allow('a'),true);assert.equal(allow('a'),true);assert.equal(allow('a'),false);assert.equal(allow('b'),false);
  t=101;assert.equal(allow('b'),true);
});
