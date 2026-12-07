import {resumeVerifiedDownload,RANGE_CHUNK,type RangePort} from '../../src/services/hubRangeDownload';
import {createJobEventParser,applyJobEvent,startJobLiveUpdates} from '../../src/services/hubJobStream';
import {prefetchOffline,hubPrefetchTasks} from '../../src/services/hubPrefetch';
import * as hub from '../../src/services/hubCloud';
import {createHash} from 'node:crypto';
const id='11111111-1111-4111-8111-111111111111',jobId='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';
const hash=async(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
describe('resumable Range download',()=>{
 const full=new Uint8Array(RANGE_CHUNK+37).map((_,i)=>i%251);
 let stored:Uint8Array|null=null;
 const read=jest.fn(async()=>stored),write=jest.fn(async(b:Uint8Array)=>{stored=b.slice();}),clear=jest.fn(async()=>{stored=null;});
 const get=jest.fn<ReturnType<RangePort['get']>,Parameters<RangePort['get']>>();
 const port={read,write,clear,get,hash};
 let sha:string;
 beforeEach(async()=>{
  stored=null;sha=await hash(full);jest.clearAllMocks();get.mockReset().mockImplementation(async(start,end,etag)=>({status:206,etag,range:'bytes '+start+'-'+end+'/'+full.length,bytes:full.slice(start,end+1)}));
 });
 it('resumes from the last persisted bytes after failure and checks final SHA-256',async()=>{
  get.mockImplementationOnce(async(start,end,etag)=>({status:206,etag,range:'bytes '+start+'-'+end+'/'+full.length,bytes:full.slice(start,end+1)})).mockRejectedValueOnce(Error('offline'));
  await expect(resumeVerifiedDownload(full.length,sha,port)).rejects.toThrow('offline');
  expect(stored?.length).toBe(RANGE_CHUNK);
  const progress=jest.fn();expect(await hash(await resumeVerifiedDownload(full.length,sha,port,progress))).toBe(sha);
  expect(get.mock.calls[2]).toEqual([RANGE_CHUNK,full.length-1,'"'+sha+'"']);
  expect(progress.mock.calls.map(c=>c[0])).toEqual([RANGE_CHUNK,full.length]);
 });
 it('rejects mismatched ETag, content-range and byte count before saving',async()=>{
  get.mockResolvedValueOnce({status:206,etag:'"bad"',range:'bytes 0-1/2',bytes:new Uint8Array(2)});
  await expect(resumeVerifiedDownload(full.length,sha,port)).rejects.toThrow('Invalid partial');
  get.mockResolvedValueOnce({status:206,etag:'"'+sha+'"',range:'bytes 0-1/2',bytes:new Uint8Array(2)});
  await expect(resumeVerifiedDownload(full.length,sha,port)).rejects.toThrow('Invalid partial');
  expect(write).not.toHaveBeenCalled();
 });
 it('handles 200 fallback without appending and verifies full response',async()=>{
  stored=full.slice(0,10);get.mockResolvedValueOnce({status:200,etag:'"'+sha+'"',bytes:full});
  expect(await hash(await resumeVerifiedDownload(full.length,sha,port))).toBe(sha);
  expect(write.mock.calls[0][0]).toBe(full);
 });
 it('clears corrupted partial bytes on final checksum mismatch',async()=>{
  stored=new Uint8Array(RANGE_CHUNK);
  await expect(resumeVerifiedDownload(full.length,sha,port)).rejects.toThrow('checksum mismatch');
  expect(clear).toHaveBeenCalled();expect(stored).toBeNull();
 });
 it('does not contact Cloud when the complete saved file verifies',async()=>{
  stored=full.slice();expect(await hash(await resumeVerifiedDownload(full.length,sha,port))).toBe(sha);expect(get).not.toHaveBeenCalled();
 });
 it('stops before requesting another chunk on storage failure',async()=>{
  write.mockRejectedValueOnce(Error('disk full'));
  await expect(resumeVerifiedDownload(full.length,sha,port)).rejects.toThrow('disk full');expect(get).toHaveBeenCalledTimes(1);
 });
});
const frame=(sequence:number,state='running',conversationId=id,result?:string)=>'id: '+sequence+'\nevent: job\ndata: '+JSON.stringify({conversationId,jobId,state,...(result===undefined?{}:{partialResult:result})})+'\n\n';
describe('job event parsing and real-time updates',()=>{
 it('handles fragmented frames, heartbeat, CRLF and duplicate/out-of-order cursors',()=>{
  const p=createJobEventParser(id);const f=frame(2);
  expect(p.push(': heartbeat\n\n'+f.slice(0,23))).toEqual([]);
  expect(p.push(f.slice(23))).toMatchObject([{sequence:2,state:'running'}]);
  expect(p.push(frame(2)+frame(1)+frame(3,'completed',id,'kết quả').replace(/\n/g,'\r\n'))).toMatchObject([{sequence:3,partialResult:'kết quả'}]);
  expect(p.cursor()).toBe(3);
 });
 it('rejects wrong conversation, malformed JSON and oversized frames',()=>{
  const p=createJobEventParser(id);
  expect(p.push(frame(1,'running',other)+'id: 2\nevent: job\ndata: {bad}\n\n')).toEqual([]);
  expect(p.cursor()).toBe(0);expect(()=>p.push('x'.repeat(520001))).toThrow('too large');
 });
 it('never regresses a terminal job or replaces full results with a shorter snapshot',()=>{
  const jobs=[{id:jobId,kind:'headless' as const,state:'completed',prompt:'hi',dueAt:'',result:'full result'}];
  expect(applyJobEvent(jobs,{sequence:1,conversationId:id,jobId,state:'running'})).toEqual(jobs);
  expect(applyJobEvent(jobs,{sequence:2,conversationId:id,jobId,state:'completed',partialResult:'full'})).toEqual(jobs);
  expect(applyJobEvent([{...jobs[0],state:'running',result:null}],{sequence:3,conversationId:id,jobId,state:'completed',partialResult:'answer'})[0]).toMatchObject({state:'completed',result:'answer'});
 });
 it('reconnects with Last-Event-ID cursor and drops duplicate events',async()=>{
  jest.useFakeTimers();
  const makeResponse=(data:string)=>{
   let first=true;return {status:200,headers:{get:()=> 'text/event-stream'},body:{getReader:()=>({read:async()=>first?(first=false,{done:false,value:new TextEncoder().encode(data)}):{done:true},cancel:async()=>{},releaseLock:()=>{}})}};
  };
  const connect=jest.fn().mockImplementationOnce(async()=>makeResponse(frame(1))).mockImplementationOnce(async()=>makeResponse(frame(1)+frame(2,'completed',id,'ok')));
  const onEvent=jest.fn(),poll=jest.fn().mockResolvedValue(undefined);
  const live=startJobLiveUpdates({conversationId:id,connect,poll,onEvent,onMode:jest.fn(),retryMs:10,pollMs:100});
  try{
   await jest.advanceTimersByTimeAsync(12);
   expect(connect.mock.calls.slice(0,2).map(c=>c[1])).toEqual([0,1]);
   expect(onEvent.mock.calls.map(c=>c[0].sequence)).toEqual([1,2]);
  }finally{live.stop();jest.useRealTimers();}
 });
 it('falls back to polling when SSE unavailable and stops after cancellation',async()=>{
  jest.useFakeTimers();
  const connect=jest.fn().mockResolvedValue({status:404,headers:{get:()=>null},body:null}),poll=jest.fn().mockResolvedValue(undefined),onMode=jest.fn();
  const live=startJobLiveUpdates({conversationId:id,connect,poll,onEvent:jest.fn(),onMode,retryMs:10,pollMs:20,probeMs:100});
  try{
   await jest.advanceTimersByTimeAsync(60);
   expect(onMode).toHaveBeenCalledWith('polling');expect(poll.mock.calls.length).toBeGreaterThan(1);
   live.stop();const n=connect.mock.calls.length;await jest.advanceTimersByTimeAsync(200);expect(connect).toHaveBeenCalledTimes(n);
  }finally{live.stop();jest.useRealTimers();}
 });
 it('signals authentication failure and never emits an unauthorized payload',async()=>{
  jest.useFakeTimers();
  const onAuth=jest.fn(),onEvent=jest.fn();
  const live=startJobLiveUpdates({conversationId:id,connect:async()=>({status:401,headers:{get:()=>null},body:null}),poll:async()=>{},onEvent,onMode:jest.fn(),onAuth});
  try{await jest.advanceTimersByTimeAsync(1);expect(onAuth).toHaveBeenCalledTimes(1);expect(onEvent).not.toHaveBeenCalled();}finally{live.stop();jest.useRealTimers();}
 });
});
describe('offline prefetch',()=>{
 it('loads independent sections despite one failing and saves only successful results',async()=>{
  const save=jest.fn().mockResolvedValue(undefined),onSection=jest.fn();
  const result=await prefetchOffline('owner',[{section:'jobs',load:async()=>['job']},{section:'notices',load:async()=>{throw Error('unavailable');}},{section:'objects',load:async()=>['file']}],{active:()=>true,save,onSection});
  expect(result.completed.sort()).toEqual(['jobs','objects']);expect(result.failed).toEqual(['notices']);
  expect(save.mock.calls.map(c=>c[1]).sort()).toEqual(['jobs','objects']);
 });
 it('discards an in-flight response after account switch or cancellation',async()=>{
  let active=true;const save=jest.fn().mockResolvedValue(undefined),onSection=jest.fn();
  const result=await prefetchOffline('owner',[{section:'jobs',load:async()=>{active=false;return ['old account'];}}],{active:()=>active,save,onSection});
  expect(result.completed).toEqual([]);expect(save).not.toHaveBeenCalled();expect(onSection).not.toHaveBeenCalled();
 });
 it('projects known job fields and excludes unexpected sensitive fields',async()=>{
  const list=jest.spyOn(hub,'hubCloudJobs').mockResolvedValue([{id:jobId,kind:'text',prompt:'task',state:'completed',dueAt:'',result:'ok',credential:'should not persist'} as never]);
  try{
   const tasks=hubPrefetchTasks('synthetic');
   const data=await tasks.find(t=>t.section==='jobs')!.load();
   expect(data).toEqual([{id:jobId,kind:'text',prompt:'task',state:'completed',dueAt:'',result:'ok'}]);
   expect(tasks.map(t=>t.section)).toEqual(expect.arrayContaining(['notes','memory','knowledge','catalog','objects','workflows']));
  }finally{list.mockRestore();}
 });
});
