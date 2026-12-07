import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adminAccounts,scheduleInput,nextScheduleAt,tickSchedules,workerHealth,operationsRoute} from '../src/operations.mjs';
import {storeCheckout,storeRoute,trustedCheckoutUrl} from '../src/store.mjs';
import {recordInput} from '../src/workspace.mjs';
const owner='11111111-1111-1111-1111-111111111111',id='22222222-2222-2222-2222-222222222222';
test('admin role is explicit and denied before database queries',async()=>{
 assert.equal(adminAccounts({}).size,0);
 assert.throws(()=>adminAccounts({TOMNY_CLOUD_ADMIN_ACCOUNTS:'invalid'}));
 const admins=adminAccounts({TOMNY_CLOUD_ADMIN_ACCOUNTS:owner});
 assert.ok(admins.has(owner));
 await assert.rejects(operationsRoute({path:'/v1/admin/overview',method:'GET',owner:id,admins,db:{query:()=>{throw Error('unexpected query');}}}),{status:403});
});
test('recurring reminders skip missed intervals and validate minimum cadence',()=>{
 const now=Date.parse('2026-12-01T12:00:00Z');
 assert.equal(nextScheduleAt('2026-12-01T00:00:00Z',60,now),'2026-12-01T13:00:00.000Z');
 assert.equal(scheduleInput({message:' test ',intervalMinutes:60,nextAt:new Date(now).toISOString()},now).message,'test');
 assert.throws(()=>scheduleInput({message:'test',intervalMinutes:1,nextAt:new Date(now).toISOString()},now),{status:400});
});
test('recurring reminder transaction creates a notice and advances schedule',async()=>{
 const calls=[];const c={query:async(sql,params)=>{calls.push({sql,params});if(sql.includes('FOR UPDATE SKIP LOCKED'))return {rows:[{id,owner_id:owner,message:'reminder',next_at:new Date(Date.now()-3600000),interval_minutes:60}]};if(sql.includes('count(*)'))return {rows:[{n:1}]};if(sql.startsWith('INSERT INTO hub_cloud_jobs'))return {rowCount:1,rows:[{id:params[0]}]};return {rows:[]};}};
 await tickSchedules({transaction:fn=>fn(c)});
 assert.ok(calls.some(q=>q.sql.includes('INSERT INTO hub_cloud_jobs')&&q.params.includes(owner)));
 assert.ok(calls.some(q=>q.sql.includes('INSERT INTO hub_notifications')&&q.params.includes(owner)));
 assert.ok(calls.some(q=>q.sql.includes('UPDATE hub_schedules SET next_at')));
});
test('worker health checks observed heartbeat',async()=>{
 assert.equal(await workerHealth({query:async()=>({rows:[{online:false}]})}),false);
 assert.equal(await workerHealth({query:async()=>({rows:[{online:true}]})}),true);
});
test('explicit memory and knowledge records are supported',()=>{
 for(const kind of ['memory','knowledge','skill'])assert.equal(recordInput({kind,id,revision:0,content:'text'}).kind,kind);
});
test('checkout refuses unconfigured payment, changed price and missing confirmation',async()=>{
 const input={packageId:'test-package',version:'1.0.0',amountMinor:100,currency:'USD',idempotencyKey:id,confirm:true};
 const req=async(url,options)=>{assert.equal(options.method,'GET');return Response.json({items:[{package_id:'test-package',version:'1.0.0',offer_json:{price:{amountMinor:200,currency:'USD'}}}]});};
 const common={origin:'https://store.example.com',token:'test',input,checkoutOrigins:['https://pay.example.com'],request:req};
 await assert.rejects(storeCheckout({...common,checkoutOrigins:[]}),{status:503});
 await assert.rejects(storeCheckout({...common,input:{...input,confirm:false}}),{status:400});
 await assert.rejects(storeCheckout(common),{status:409});
});
test('checkout forwards authoritative price and permits only configured payment URL',async()=>{
 const input={packageId:'test-package',version:'1.0.0',amountMinor:200,currency:'USD',idempotencyKey:id,confirm:true};
 let posts=0;
 const result=await storeCheckout({origin:'https://store.example.com',token:'test',input,checkoutOrigins:['https://pay.example.com'],request:async(url,options)=>{
  if(options.method==='GET')return Response.json({items:[{package_id:input.packageId,version:input.version,offer_json:{price:{amountMinor:200,currency:'USD'}}}]});
  posts++;assert.deepEqual(JSON.parse(options.body),{packageId:input.packageId,version:input.version,amountMinor:200,currency:'USD',idempotencyKey:id});
  return Response.json({checkout:{url:'https://pay.example.com/order'}},{status:201});
 }});
 assert.equal(posts,1);assert.equal(result.value.url,'https://pay.example.com/order');
 assert.equal(trustedCheckoutUrl('https://evil.example.com/order',['https://pay.example.com']),null);
 assert.equal(storeRoute('POST','/reviews/'+id+'/approve'),'/v1/reviews/'+id+'/approve');
 assert.equal(storeRoute('POST','/reviews/../approve'),null);
});
