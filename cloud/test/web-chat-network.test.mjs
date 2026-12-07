import test from 'node:test';
import assert from 'node:assert/strict';
import {localConnection,optionalLocalUnavailable,requestChatJson} from '../web/chat-workspace.js';
const channels=[{id:'channel',device_id:'desktop',name:'PC'}];
test('Local Agent uses actual server device_id and reports Desktop presence, not execution proof',()=>{
 for(const state of ['online','offline','unknown']){
  assert.equal(localConnection(channels,[{id:'desktop',status:state}],'channel').state,state);
 }
 assert.equal(localConnection(channels,[],'channel').state,'unknown');
 assert.equal(localConnection(channels,[],'channel',false).state,'unavailable');
 assert.equal(localConnection([],[],'channel').state,'unavailable');
 assert.equal(localConnection(channels,[],'missing').state,'select');
});
test('disabled or absent optional Local Agent route does not disable Cloud Chat',()=>{
 for(const status of [404,503])assert.equal(optionalLocalUnavailable({status}),true);
 for(const status of [401,403,429,500])assert.equal(optionalLocalUnavailable({status}),false);
 assert.equal(optionalLocalUnavailable(Error('offline')),false);
});
test('request forwards method and body exactly once, never retries mutations',async()=>{
 let calls=0;
 const result=await requestChatJson(async(path,options)=>{
  calls++;assert.equal(path,'/v1/cloud-jobs');assert.equal(options.method,'POST');
  assert.equal(options.body,'{"requestId":"same"}');assert(options.signal instanceof AbortSignal);
  return new Response('{"id":"job"}',{status:202});
 },'/v1/cloud-jobs',{method:'POST',body:'{"requestId":"same"}'});
 assert.equal(calls,1);assert.equal(result.id,'job');
});
test('network failure, abort and invalid JSON have actionable messages without automatic retries',async()=>{
 let calls=0;
 await assert.rejects(requestChatJson(async()=>{calls++;throw Error('offline')},'/v1/cloud-jobs',{method:'POST'}),/Network unavailable.*original request ID/);
 assert.equal(calls,1);
 await assert.rejects(requestChatJson(async()=>{throw new DOMException('timed out','TimeoutError')},'/v1/test'),/timed out/);
 await assert.rejects(requestChatJson(async()=>new Response('<html>bad</html>'),'/v1/test'),/Invalid server response/);
});
test('HTTP failures preserve status even when response body is not JSON',async()=>{
 for(const status of [401,409,429,503]){
  await assert.rejects(requestChatJson(async()=>new Response('error',{status}),'/v1/test'),e=>e.status===status);
 }
});
