import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotFrames} from '../src/job-stream.mjs';
import {createJobEventParser,createJobSnapshots,createJobStream,shouldRefreshChat,jobProgress} from '../web/chat-workspace.js';
const conversation='11111111-1111-4111-8111-111111111111',id='33333333-3333-4333-8333-333333333333';
const job={id,target:'cloud',state:'queued',result:null};
test('actual Cloud frames feed Web parser and cumulative partial snapshots without duplication',()=>{
 const store=createJobSnapshots(),events=[];
 const parser=createJobEventParser(conversation,event=>{events.push(event);store.accept(event,[job]);});
 const rows=[{sequence:1,state:'running',partial_result:'Xin'},{sequence:2,state:'running',partial_result:'Xin chào'},{sequence:3,state:'completed',result:'Xin chào bạn'}].map(r=>({...r,job_id:id,conversation_id:conversation}));
 const {frames}=snapshotFrames(rows,conversation,0);
 parser.push(': connected\n\n'+frames[0].text);
 assert.equal(store.view(job).job.state,'running');assert.equal(jobProgress(store.view(job).job).output,'Xin');
 parser.push(frames[1].text+frames[1].text);assert.equal(jobProgress(store.view(job).job).output,'Xin chào');
 parser.push(frames[2].text);assert.equal(store.view(job).terminalPreview,true);
 assert.equal(jobProgress(store.view(job).job).output,'Xin chào bạn');assert.equal(job.state,'queued');
 const final={...job,state:'completed',result:'Authoritative full result'};
 store.reconcile([final]);assert.equal(store.size(),0);assert.equal(jobProgress(store.view(final).job).output,final.result);assert.equal(events.length,3);
});
test('status-only cancellation retains partial, never regresses GET or terminal state',()=>{
 const store=createJobSnapshots(),running={...job,state:'running'};
 assert(store.accept({jobId:id,sequence:1,state:'running',partialResult:'visible'},[running]));
 assert(store.accept({jobId:id,sequence:2,state:'cancel_requested'},[running]));
 assert.equal(store.view(running).job.partialResult,'visible');
 assert.equal(store.accept({jobId:id,sequence:3,state:'running',partialResult:'stale'},[running]),false);
 assert(store.accept({jobId:id,sequence:4,state:'cancelled'},[running]));
 assert.equal(store.view(running).terminalPreview,true);
 assert.equal(store.accept({jobId:id,sequence:5,state:'completed'},[running]),false);
 const authoritative={...running,state:'completed',result:'actual'};
 assert.equal(store.view(authoritative).job.result,'actual');
 store.reconcile([]);assert.equal(store.size(),0);
});
test('unknown job and non-cloud receipt never receive streamed text; newer GET state wins',()=>{
 const store=createJobSnapshots();
 assert(!store.accept({jobId:id,sequence:1,state:'running'},[]));
 assert(!store.accept({jobId:id,sequence:1,state:'running'},[{...job,target:'local-agent'}]));
 assert(store.accept({jobId:id,sequence:2,state:'running',partialResult:'partial'},[job]));
 assert.equal(store.view({...job,state:'cancel_requested'}).job.state,'cancel_requested');
 store.clear();assert.equal(store.size(),0);
});
test('account quota or pending metadata keeps polling across idle conversations; offline and logout stop',()=>{
 const base={hasSession:true,sessionExpired:false,online:true,history:[],localView:false,networkReady:true,allowance:{activeTasks:0}};
 assert.equal(shouldRefreshChat(base),false);
 assert(shouldRefreshChat({...base,allowance:{activeTasks:1}}));assert(shouldRefreshChat({...base,pending:{requestId:id}}));
 assert.equal(shouldRefreshChat({...base,online:false,allowance:{activeTasks:1}}),false);
 assert.equal(shouldRefreshChat({...base,sessionExpired:true,pending:{}}),false);
});
test('credential switch aborts old stream even on same conversation; 403 falls back without retries',async()=>{
 const requests=[],timers=new Map();let seq=0;
 const stream=createJobStream({onEvent:()=>assert.fail(),schedule:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq},unschedule:id=>timers.delete(id),request:async(_path,options)=>{requests.push(options);return new Response('',{status:403});}});
 stream.sync(conversation,'fixture-a',true);await new Promise(r=>setImmediate(r));
 assert.equal(stream.mode(),'polling');assert.equal(timers.size,0);
 stream.sync(conversation,'fixture-b',true);await new Promise(r=>setImmediate(r));
 assert.equal(requests.length,2);assert.equal(requests[1].headers.Authorization,'Bearer fixture-b');stream.stop();
});
