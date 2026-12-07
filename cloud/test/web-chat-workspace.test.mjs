import test from 'node:test';
import assert from 'node:assert/strict';
import {newConversation,parseConversation,pendingRequest,saveConversation,stageRequest,dispatchPending,acknowledgePending} from '../web/chat-workspace.js';
const conv='11111111-1111-4111-8111-111111111111',req='22222222-2222-4222-8222-222222222222',job='33333333-3333-4333-8333-333333333333',device='44444444-4444-4444-8444-444444444444';
function fixture(){
 const records=new Map(),requests=new Map(),calls=[];let lost=false,failAck=false;
 const api=async(path,method,payload)=>{
  calls.push({path,method,payload});
  if(path==='/v1/workspace/records'){
   const old=records.get(payload.id);assert.equal(payload.revision,old?.revision??0);
   if(failAck&&JSON.parse(payload.content).pending===null)throw Error('save unavailable');
   const record={...payload,revision:payload.revision+1};records.set(record.id,record);return {id:record.id,revision:record.revision};
  }
  if(path==='/v1/cloud-jobs'||path==='/v1/device-assignments'||path==='/v1/local-agent/jobs'){
   assert(records.has(conv));const stored=parseConversation(records.get(conv));
   assert.equal(stored.data.pending.requestId,payload.requestId);
   if(requests.has(payload.requestId))assert.deepEqual(requests.get(payload.requestId),payload);
   else requests.set(payload.requestId,payload);
   if(lost){lost=false;throw Error('uncertain response');}return {id:job,state:'queued'};
  }
  throw Error('Unexpected path');
 };
 return {api,records,requests,calls,lose:()=>{lost=true},failAck:()=>{failAck=true},restoreAck:()=>{failAck=false}};
}
test('Cloud pending survives reload, response lost and retry uses exact identity',async()=>{
 const f=fixture();let c=await saveConversation(f.api,newConversation(conv,'Work'));
 c=await stageRequest(f.api,c,pendingRequest('cloud',' task ',req));f.lose();
 await assert.rejects(dispatchPending(f.api,c));
 c=parseConversation(f.records.get(conv));assert(c.data.pending);
 const receipt=await dispatchPending(f.api,c);
 c=await acknowledgePending(f.api,c,receipt);
 assert.equal(c.data.pending,null);assert.equal(f.requests.size,1);
 assert.deepEqual(f.requests.get(req),{requestId:req,conversationId:conv,kind:'headless',prompt:'task',confirmEgress:true});
});
test('Local is an explicit manual assignment, ack save failure is safe to retry',async()=>{
 const f=fixture();let c=await saveConversation(f.api,newConversation(conv));
 c=await stageRequest(f.api,c,pendingRequest('local','manual task',req,device));
 const receipt=await dispatchPending(f.api,c);f.failAck();
 await assert.rejects(acknowledgePending(f.api,c,receipt));
 c=parseConversation(f.records.get(conv));assert(c.data.pending);f.restoreAck();
 c=await acknowledgePending(f.api,c,await dispatchPending(f.api,c));
 assert.deepEqual(c.data.assignments,[job]);assert.equal(f.requests.size,1);assert.equal(f.requests.get(req).deviceId,device);
 assert.equal(f.calls.filter(x=>x.path==='/v1/cloud-jobs').length,0);
});
test('approved Local Agent outbox retries same request, never manual inbox',async()=>{
 const f=fixture();let c=await saveConversation(f.api,newConversation(conv));
 c=await stageRequest(f.api,c,pendingRequest('local-agent','run task',req,device));f.lose();
 await assert.rejects(dispatchPending(f.api,c));c=parseConversation(f.records.get(conv));
 c=await acknowledgePending(f.api,c,await dispatchPending(f.api,c));
 assert.equal(c.data.pending,null);assert.equal(f.requests.size,1);
 assert.deepEqual(f.requests.get(req),{requestId:req,conversationId:conv,channelId:device,prompt:'run task'});
 assert.equal(f.calls.filter(x=>x.path==='/v1/device-assignments').length,0);
});
test('invalid records/identities and overlapping pending requests fail closed',async()=>{
 assert.equal(parseConversation({kind:'chat',id:conv,revision:1,content:'legacy chat'}),null);
 assert.throws(()=>pendingRequest('cloud','x','bad'));
 assert.throws(()=>pendingRequest('local','x'.repeat(201),req,device));
 assert.throws(()=>pendingRequest('local','task',req));
 const f=fixture();let c=await saveConversation(f.api,newConversation(conv));
 c=await stageRequest(f.api,c,pendingRequest('cloud','first',req));
 await assert.rejects(stageRequest(f.api,c,pendingRequest('cloud','second',job)));
});
