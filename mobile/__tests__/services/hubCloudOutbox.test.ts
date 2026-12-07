import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import {hubReadPendingHeadless,hubSubmitPersistentHeadless,type PendingHeadless} from '../../src/services/hubCloud';
describe('persistent headless outbox',()=>{
 const values=new Map<string,string>();
 const get=jest.spyOn(axios,'get'),request=jest.spyOn(axios,'request');
 const getStored=jest.spyOn(SecureStore,'getItemAsync'),setStored=jest.spyOn(SecureStore,'setItemAsync'),del=jest.spyOn(SecureStore,'deleteItemAsync');
 const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
 const pending:PendingHeadless={identity:{requestId:'33333333-3333-4333-8333-333333333333',conversationId:'44444444-4444-4444-8444-444444444444'},prompt:'Synthetic draft'};
 const receipt={id:'55555555-5555-4555-8555-555555555555',kind:'headless',state:'queued'};
 const previous=[process.env.EXPO_PUBLIC_TOMNY_HUB_URL,process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL];
 beforeEach(()=>{
  process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL='https://auth.example.com';
  values.clear();get.mockReset().mockImplementation(async(_,opts)=>({data:{id:opts?.headers?.Authorization==='Bearer other'?other:owner}}));request.mockReset();
  getStored.mockReset().mockImplementation(async key=>values.get(key)??null);
  setStored.mockReset().mockImplementation(async(key,value)=>{values.set(key,value);});
  del.mockReset().mockImplementation(async key=>{values.delete(key);});
 });
 afterAll(()=>{for(const m of [get,request,getStored,setStored,del])m.mockRestore();const [a,b]=previous;if(a===undefined)delete process.env.EXPO_PUBLIC_TOMNY_HUB_URL;else process.env.EXPO_PUBLIC_TOMNY_HUB_URL=a;if(b===undefined)delete process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL;else process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL=b;});
 it('after lost reply, a reopened screen loads and retries the same persisted request',async()=>{
  request.mockRejectedValueOnce(Error('network lost')).mockResolvedValueOnce({data:receipt});
  await expect(hubSubmitPersistentHeadless('first session',pending)).rejects.toThrow();
  expect(values.size).toBe(1);expect(setStored).toHaveBeenCalledTimes(1);
  const recovered=await hubReadPendingHeadless('new session');expect(recovered).toEqual(pending);
  expect(await hubReadPendingHeadless('other')).toBeNull();
  await hubSubmitPersistentHeadless('new session',recovered!);
  expect(request.mock.calls[0][0]?.data).toEqual(request.mock.calls[1][0]?.data);expect(values.size).toBe(0);
 });
 it('does not send if secure persistence fails',async()=>{
  setStored.mockRejectedValueOnce(Error('disk error'));
  await expect(hubSubmitPersistentHeadless('first session',pending)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
 });
 it('does not replace an uncertain request with another id',async()=>{
  request.mockRejectedValueOnce(Error('lost'));
  await expect(hubSubmitPersistentHeadless('first session',pending)).rejects.toThrow();
  await expect(hubSubmitPersistentHeadless('new session',{...pending,identity:{...pending.identity,requestId:other}})).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
 });
   it('coalesces simultaneous identical retries and rejects a competing request',async()=>{
   let finish:(value:unknown)=>void=()=>{};
   request.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
   const first=hubSubmitPersistentHeadless('first session',pending);
   while(!request.mock.calls.length)await Promise.resolve();
   const second=hubSubmitPersistentHeadless('first session',pending);
   await expect(hubSubmitPersistentHeadless('first session',{...pending,prompt:'different'})).rejects.toThrow('Resolve existing');
   finish({data:receipt});
   expect(await first).toEqual(receipt);expect(await second).toEqual(receipt);
   expect(request).toHaveBeenCalledTimes(1);expect(values.size).toBe(0);
  });
   // Simulate a killed JavaScript process: reload the service module (new flight map)
 // while retaining only the fake device Keychain and server ledger.
 function restartedService():typeof import('../../src/services/hubCloud'){
  let fresh!:typeof import('../../src/services/hubCloud');
  jest.isolateModules(()=>{
   jest.doMock('axios',()=>axios);
   jest.doMock('expo-secure-store',()=>SecureStore);
   fresh=require('../../src/services/hubCloud');
  });
  jest.dontMock('axios');jest.dontMock('expo-secure-store');
  return fresh;
 }
 it('recovers after server commit + lost reply + process restart without creating a second job',async()=>{
  const ledger=new Map<string,{payload:unknown;receipt:typeof receipt}>();
  let creations=0;
  request.mockImplementation(async config=>{
   const payload=config.data as {requestId:string};
   expect(config.method).toBe('POST');
   expect(config.url).toBe('https://cloud.example.com/v1/cloud-jobs');
   const key=owner+':'+payload.requestId;
   const prior=ledger.get(key);
   if(prior){expect(payload).toEqual(prior.payload);return {data:prior.receipt};}
   expect([...values.values()].some(raw=>JSON.parse(raw).identity.requestId===payload.requestId)).toBe(true);
   creations++;ledger.set(key,{payload,receipt});
   throw Error('committed, but transport lost response');
  });
  await expect(hubSubmitPersistentHeadless('first session',pending)).rejects.toThrow('transport lost');
  expect(ledger.size).toBe(1);
  const restarted=restartedService();
  expect(restarted.hubSubmitPersistentHeadless).not.toBe(hubSubmitPersistentHeadless);
  const restored=await restarted.hubReadPendingHeadless('renewed session');
  expect(restored).toEqual(pending);
  expect(await restarted.hubReadPendingHeadless('other')).toBeNull();
  expect(await restarted.hubSubmitPersistentHeadless('renewed session',restored!)).toEqual(receipt);
  expect(creations).toBe(1);expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0][0]?.data).toEqual(request.mock.calls[1][0]?.data);
  expect(await restarted.hubReadPendingHeadless('renewed session')).toBeNull();
 });
 it('restarts after a verified receipt but failed Keychain cleanup using the identical request',async()=>{
  request.mockResolvedValue({data:receipt});del.mockRejectedValueOnce(Error('cleanup interrupted'));
  await expect(hubSubmitPersistentHeadless('first session',pending)).rejects.toThrow('cleanup interrupted');
  const restarted=restartedService();
  const restored=await restarted.hubReadPendingHeadless('renewed session');
  expect(restored).toEqual(pending);
  await expect(restarted.hubSubmitPersistentHeadless('renewed session',restored!)).resolves.toEqual(receipt);
  expect(request.mock.calls[0][0]?.data).toEqual(request.mock.calls[1][0]?.data);
  expect(values.size).toBe(0);
 });
 it('after restart rejects altered conversation and prompt under an uncertain ID before sending',async()=>{
  request.mockRejectedValueOnce(Error('offline'));
  await expect(hubSubmitPersistentHeadless('first session',pending)).rejects.toThrow('offline');
  const restarted=restartedService();
  await expect(restarted.hubSubmitPersistentHeadless('renewed session',{...pending,prompt:'changed'})).rejects.toThrow('Resolve existing');
  await expect(restarted.hubSubmitPersistentHeadless('renewed session',{...pending,identity:{...pending.identity,conversationId:other}})).rejects.toThrow('Resolve existing');
  expect(request).toHaveBeenCalledTimes(1);
  expect(await restarted.hubReadPendingHeadless('renewed session')).toEqual(pending);
 });
 it('invalid receipt leaves pending intact',async()=>{
  request.mockResolvedValueOnce({data:{id:'bad'}});
  await expect(hubSubmitPersistentHeadless('first session',pending)).rejects.toThrow();
  expect(await hubReadPendingHeadless('new session')).toEqual(pending);
 });
});
