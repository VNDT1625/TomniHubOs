import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workflowDefinition,nextSteps,workflowsRoute,tickWorkflows} from '../src/workflows.mjs';
import {pushConfig,isPushToken,sendPush,pushRoute,tickPush} from '../src/push.mjs';
import {storeRoute} from '../src/store.mjs';
const owner='11111111-1111-1111-1111-111111111111',id='22222222-2222-2222-2222-222222222222';
const cfg={owners:new Set([owner]),model:'test'};
const definition={title:'Test',steps:[{key:'a',prompt:'A',dependsOn:[]},{key:'b',prompt:'B',dependsOn:[]},{key:'c',prompt:'C',dependsOn:['a','b']}]};
test('workflow rejects cycles, missing dependencies and duplicate keys',()=>{
 assert.deepEqual(workflowDefinition(definition),definition);
 for(const steps of [[{key:'a',prompt:'x',dependsOn:['a']}],[{key:'a',prompt:'x',dependsOn:['missing']}],[definition.steps[0],definition.steps[0]]])assert.throws(()=>workflowDefinition({title:'x',steps}),{status:400});
});
test('independent steps ready; dependent step waits, then receives bounded results or skips on failure',()=>{
 const states=definition.steps.map(s=>({step_key:s.key,state:'waiting'}));
 assert.deepEqual(nextSteps(definition,states).map(s=>s.state),['ready','ready','waiting']);
 states[0]={step_key:'a',state:'completed',result:'first'};states[1]={step_key:'b',state:'completed',result:'second'};
 const step=nextSteps(definition,states)[0];assert.equal(step.state,'ready');assert.match(step.prompt,/first/);assert.match(step.prompt,/second/);
 states[1].state='failed';assert.equal(nextSteps(definition,states)[0].state,'skipped');
});
test('workflow creation requires enabled account and explicit consent',async()=>{
 const common={path:'/v1/workflows',method:'POST',owner,body:async()=>({...definition,requestId:id}),transaction:()=>{throw Error('unexpected transaction');}};
 await assert.rejects(workflowsRoute({...common,cfg:null}),{status:403});
 await assert.rejects(workflowsRoute({...common,cfg}),{status:400});
});
test('workflow worker enqueues independent steps only within shared job slots',async()=>{
 const calls=[];const c={query:async(sql,params)=>{calls.push({sql,params});
 if(sql.includes('FOR UPDATE SKIP LOCKED'))return {rowCount:1,rows:[{id,owner_id:owner,model:'test',definition}]};
 if(sql.startsWith('SELECT * FROM hub_workflow_steps'))return {rows:definition.steps.map(s=>({step_key:s.key,state:'waiting'}))};
 if(sql.includes('count(*)'))return {rows:[{total:4,active:19}]};return {rows:[]};}};
 await tickWorkflows({transaction:fn=>fn(c),cfg});
 assert.equal(calls.filter(q=>q.sql.startsWith('INSERT INTO hub_cloud_jobs')).length,1);
 assert.equal(calls.find(q=>q.sql.startsWith('INSERT INTO hub_cloud_jobs')).params[3],'A');
});
test('push disabled by default, requires opt-in and owned iOS device',async()=>{
 assert.equal(pushConfig({}),null);assert.throws(()=>pushConfig({TOMNY_PUSH_ENABLED:'true'}));
 const token='ExpoPushToken[abcdefghijkl]';assert.equal(isPushToken(token),true);
 const common={path:'/v1/push/devices/'+id,method:'POST',owner,cfg:{access:'test'},transaction:fn=>fn({query:async(sql,params)=>{assert.deepEqual(params,[id,owner]);return {rowCount:0};}})};
 await assert.rejects(pushRoute({...common,body:async()=>({token})}),{status:400});
 await assert.rejects(pushRoute({...common,body:async()=>({token,confirm:true})}),{status:404});
});
test('push uses generic notification content and fixed endpoint',async()=>{
 const result=await sendPush({access:'test'},'ExpoPushToken[abcdefghijkl]',async(url,options)=>{
 assert.equal(url,'https://exp.host/--/api/v2/push/send');assert.equal(options.redirect,'error');
 assert.deepEqual(JSON.parse(options.body),{to:'ExpoPushToken[abcdefghijkl]',title:'Tomny Cloud',body:'You have a new Cloud notification.',sound:'default'});
 return Response.json({data:{status:'ok'}});
 });assert.equal(result,'submitted');
});
test('push duplicate claim prevents second provider call',async()=>{
 let calls=0;const c={query:async(sql)=>sql.startsWith('SELECT')?{rowCount:1,rows:[{notification_id:id,device_id:owner,push_token:'ExpoPushToken[abcdefghijkl]'}]}:{rowCount:0}};
 await tickPush({transaction:fn=>fn(c),cfg:{access:'test'},request:async()=>{calls++;}});
 assert.equal(calls,0);
});
test('publisher staging proxy allows only POST staging route',()=>{
 assert.equal(storeRoute('POST','/publisher-artifacts/stage'),'/v1/publisher-artifacts/stage');
 assert.equal(storeRoute('GET','/publisher-artifacts/stage'),null);
});
