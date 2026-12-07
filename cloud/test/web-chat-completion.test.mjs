import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {canRequestCloudCancel,requestCloudCancel,cancellationMessage,localDeviceRows,revokeLocalChannel,hasActiveJobs,screenStatus,screenLists,emptyScreenText} from '../web/chat-workspace.js';
const id='33333333-3333-4333-8333-333333333333',job={id,target:'cloud',state:'running'};
test('running cancellation calls actual API then reads authoritative job state',async()=>{
 const calls=[];
 const outcome=await requestCloudCancel(async(...args)=>{calls.push(args);return args[1]==='POST'?{ok:true}:{id,state:'running'}},job);
 assert.deepEqual(calls,[['/v1/cloud-jobs/'+id+'/cancel','POST',{}],['/v1/cloud-jobs/'+id]]);
 assert.match(cancellationMessage(outcome),/stop is not confirmed/);
 assert.equal(job.state,'running');
});
test('Cloud 409 retains running state; terminal race uses latest server state',async()=>{
 for(const state of ['running','completed','cancelled']){
  const outcome=await requestCloudCancel(async(_path,method)=>{if(method==='POST')throw Object.assign(Error('Conflict'),{status:409});return {id,state}},job);
  assert.equal(outcome.rejected,true);
  assert.equal(outcome.job.state,state);
  assert.match(cancellationMessage(outcome),state==='running'?/rejected/:state==='completed'?/completed/:/confirms task cancelled/);
 }
});
test('cancel does not retry network failure or accept invalid receipt',async()=>{
 let n=0;
 await assert.rejects(requestCloudCancel(async()=>{n++;throw Error('offline')},job),/offline/);
 assert.equal(n,1);
 await assert.rejects(requestCloudCancel(async()=>({ok:true}),job),/outcome unknown/);
 for(const state of ['completed','failed','cancelled','cancelling'])assert.equal(canRequestCloudCancel({...job,state}),false);
 assert.equal(canRequestCloudCancel({...job,target:'local-agent'}),false);
 assert.equal(canRequestCloudCancel({...job,id:'../bad'}),false);
 assert.equal(hasActiveJobs([{state:'cancel_requested'}]),true);
});
test('permission rows distinguish enrolled devices from explicitly approved channels',()=>{
 const devices=[{id:'pc',platform:'desktop'},{id:'phone',platform:'ios'},{id:'other',platform:'desktop'}],channel={id,device_id:'pc'};
 assert.deepEqual(localDeviceRows(devices,[channel]),[{device:devices[0],channel},{device:devices[2],channel:null}]);
});
test('channel revoke calls only narrow disable endpoint and checks server receipt',async()=>{
 const calls=[];await revokeLocalChannel(async(...args)=>{calls.push(args);return {ok:true}},id);
 assert.deepEqual(calls,[['/v1/local-agent/channels/'+id+'/disable','POST',{}]]);
 await assert.rejects(revokeLocalChannel(async()=>({ok:false}),id),/not confirmed/);
 await assert.rejects(revokeLocalChannel(async()=>assert.fail('invalid ID sent'),'../bad'),/Invalid/);
});
test('main screen state messages and empty list destinations are defined',async()=>{
 assert.match(screenStatus('loading'),/Loading/);
 assert.equal(screenStatus('error',Error('offline')),'offline');
 assert.equal(screenStatus('ready'),'');
 const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8');
 for(const id of Object.values(screenLists).flat()){
  assert(html.includes('id="'+id+'"'),id);
  assert.notEqual(emptyScreenText(id),'No items.');
 }
  for(const id of ['local-agent-access','local-agent-devices','local-agent-refresh','local-agent-status'])assert(html.includes('id="'+id+'"'));
 const platform=await readFile(new URL('../web/platform.js',import.meta.url),'utf8');
 const hub=await readFile(new URL('../web/hub.js',import.meta.url),'utf8');
 const store=await readFile(new URL('../web/screen-store.js',import.meta.url),'utf8');
 assert.match(store,/checkoutIds\.clear\(\);catalog=\[\]/);
 assert.match(platform,/epoch\+\+;busy=false/);
 assert.match(hub,/return requestChatJson\(fetch,url/);
});
