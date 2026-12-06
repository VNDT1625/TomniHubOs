import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {createLocalAgentChannel} from '../../../packages/desktop/src/process/services/security/accountSession/localAgentChannel';
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'tomny-local-channel-'));
 const owner=randomUUID(),device=randomUUID(),channel=randomUUID(),job=randomUUID(),requestId=randomUUID();
 let sessionId='',credentialHash='',loseFinish=true,wrongSession=false,finished=false;
 const execute=vi.fn(async(_input:{signal:AbortSignal})=>'safe answer');
 const call=vi.fn(async(route:string,_method:string,credential:string,raw?:unknown)=>{
  const body=raw as Record<string,unknown>|undefined;
  if(route==='/v1/local-agent/channels'){
   expect(credential).toBe('synthetic-account-access');
   if(!body)return {items:[]};
   expect(body.deviceId).toBe(device);sessionId=String(body.sessionId);credentialHash=String(body.credentialHash);
   return {id:channel,device_id:device,session_id:sessionId};
  }
  expect(credential).toMatch(/^tnj1_[A-Za-z0-9_-]{43}$/);
  expect(createHash('sha256').update(credential).digest('hex')).toBe(credentialHash);
  if(route.endsWith('/claim'))return {job:finished?null:{id:job,channel_id:channel,session_id:wrongSession?randomUUID():sessionId,owner_id:owner,request_id:requestId,prompt:'test',state:'running'}};
  if(route.endsWith('/finish')){if(loseFinish){loseFinish=false;throw Error('simulated lost connection');}finished=true;return {ok:true};}
  if(route.endsWith('/disable'))return {ok:true};
  throw Error('unexpected route');
 });
 const service=createLocalAgentChannel({root,session:()=>({subjectId:owner,accessToken:'synthetic-account-access'}),device:async()=>({id:device}),call,execute});
 return {root,service,execute,call,bad:()=>{wrongSession=true;}};
}
describe('Desktop scoped Local channel',()=>{
 it('retries receipt not execution when finish response is lost',async()=>{const f=await fixture();try{
  expect(f.service.enabled()).toBe(false);await f.service.poll();expect(f.call).not.toHaveBeenCalled();
  await f.service.enable();await expect(f.service.poll()).rejects.toThrow('simulated lost connection');
  await f.service.poll();expect(f.execute).toHaveBeenCalledTimes(1);
  await f.service.disable();expect(f.service.enabled()).toBe(false);await f.service.poll();expect(f.execute).toHaveBeenCalledTimes(1);
 }finally{f.service.stop();await rm(f.root,{recursive:true,force:true});}});
 it('rejects a claim for a different Agent session before running',async()=>{const f=await fixture();try{
  await f.service.enable();f.bad();await expect(f.service.poll()).rejects.toThrow('Invalid Local Agent claim');expect(f.execute).not.toHaveBeenCalled();
 }finally{f.service.stop();await rm(f.root,{recursive:true,force:true});}});
 it('switch off aborts a running request and prevents further claims',async()=>{const f=await fixture();try{
  let entered!:()=>void;const started=new Promise<void>(r=>entered=r);
  f.execute.mockImplementationOnce(async input=>{entered();await new Promise<void>(r=>input.signal.addEventListener('abort',()=>r(),{once:true}));return 'stopped';});
  await f.service.enable();const running=f.service.poll();await started;await f.service.disable();await running;
  expect(f.execute.mock.calls[0][0].signal.aborted).toBe(true);expect(f.service.enabled()).toBe(false);
  await f.service.poll();expect(f.execute).toHaveBeenCalledTimes(1);expect(f.call.mock.calls.filter(c=>c[0].endsWith('/finish'))).toHaveLength(0);
 }finally{f.service.stop();await rm(f.root,{recursive:true,force:true});}});
});
