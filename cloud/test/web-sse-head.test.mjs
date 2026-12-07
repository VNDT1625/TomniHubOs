import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotFrames} from '../src/job-stream.mjs';
import {createJobStream,createJobEventParser} from '../web/chat-workspace.js';
const conversation='aabbccdd-1111-4111-8111-111111111111',job='33333333-3333-4333-8333-333333333333';
test('Cloud canonical UUID and snapshot cursor match uppercase Web conversation route',()=>{
 const events=[],parser=createJobEventParser(conversation.toUpperCase(),e=>events.push(e),5);
 const rows=[{sequence:5,state:'running',partial_result:'old'},{sequence:6,state:'running',partial_result:'Xin chào'},{sequence:7,state:'cancel_requested'}].map(r=>({...r,job_id:job,conversation_id:conversation}));
 const {frames,cursor}=snapshotFrames(rows,conversation,5);
 parser.push(': connected\n\n'+frames.map(f=>f.text).join('')+': heartbeat\n\n');
 assert.equal(cursor,7);assert.equal(parser.cursor(),7);
 assert.deepEqual(events.map(x=>[x.sequence,x.state,x.partialResult]),[[6,'running','Xin chào'],[7,'cancel_requested',undefined]]);
});
test('Cloud 429 capacity limit falls back to polling and reconnects with increasing delay',async()=>{
 const timers=new Map(),requests=[],modes=[];let seq=0;
 const tick=()=>new Promise(r=>setImmediate(r));
 const stream=createJobStream({onEvent:()=>assert.fail('unexpected event'),onMode:m=>modes.push(m),schedule:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq},unschedule:id=>timers.delete(id),request:async(path,opts)=>{requests.push({path,opts});return new Response('',{status:429});}});
 stream.sync(conversation.toUpperCase(),'fixture',true);await tick();
 assert.equal(requests[0].path,'/v1/headless/jobs/'+conversation+'/events');
 for(const delay of [2000,4000,8000]){
  const entry=[...timers].find(([,v])=>v.ms===delay);assert(entry);timers.delete(entry[0]);entry[1].fn();await tick();assert.equal(stream.mode(),'polling');
 }
 assert.equal(requests.length,4);assert(modes.includes('polling'));stream.stop();assert.equal(timers.size,0);
});
