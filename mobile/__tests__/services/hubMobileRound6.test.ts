import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import {prepareAction,readPendingActions,updatePendingAction,cancelPendingAction,submitPreparedAction,canEditPending} from '../../src/services/hubOutbox';
import {hubLogin,hubOfflineScope,hubOfflineOwner,hubSignOut,hubRestoreSession,hubWithSession,enrollLocalHubDevice,readLocalHubDevice,clearLocalHubDevice,AndroidEnrollmentUnavailable} from '../../src/services/hubCloud';
import {saveOfflineSection,readOfflineSection,readOfflineSnapshot} from '../../src/services/hubOfflineCache';
import {protectUploadStaging} from '../../src/services/hubBackupPolicy';
import * as fs from 'node:fs';
import * as path from 'node:path';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',c='33333333-3333-4333-8333-333333333333';
const scope='owner_a',other='owner_b';
const store=new Map<string,string>();
const write=jest.spyOn(SecureStore,'setItemAsync'),read=jest.spyOn(SecureStore,'getItemAsync'),del=jest.spyOn(SecureStore,'deleteItemAsync'),post=jest.spyOn(axios,'post'),get=jest.spyOn(axios,'get');
const envKeys=['EXPO_PUBLIC_TOMNY_HUB_URL','EXPO_PUBLIC_TOMNY_SUPABASE_URL','EXPO_PUBLIC_TOMNY_SUPABASE_ANON_KEY'] as const;
const previous=envKeys.map(k=>process.env[k]);
beforeEach(()=>{
 process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';
 process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL='https://auth.example.com';
 process.env.EXPO_PUBLIC_TOMNY_SUPABASE_ANON_KEY='public-test';
 store.clear();post.mockReset();get.mockReset();
 write.mockReset().mockImplementation(async(k,v)=>{store.set(k,v);});
 read.mockReset().mockImplementation(async k=>store.get(k)??null);
 del.mockReset().mockImplementation(async k=>{store.delete(k);});
});
afterAll(()=>{for(const m of [write,read,del,post,get])m.mockRestore();envKeys.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i];});});
const textAction=(prompt:string)=>({kind:'text' as const,prompt,context:[]});
const authResponse={data:{access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600}};
describe('multi-item durable queue',()=>{
 function restartQueue():typeof import('../../src/services/hubOutbox'){
  let fresh!:typeof import('../../src/services/hubOutbox');
  jest.isolateModules(()=>{
   jest.doMock('axios',()=>axios);
   jest.doMock('expo-secure-store',()=>SecureStore);
   fresh=require('../../src/services/hubOutbox');
  });
  jest.dontMock('axios');jest.dontMock('expo-secure-store');
  return fresh;
 }
 it('recovers multiple items after a committed schedule loses its reply and the process restarts',async()=>{
  const schedule={kind:'schedule' as const,message:'daily synthetic reminder',intervalMinutes:1440,nextAt:'2026-12-08T00:00:00Z'};
  await prepareAction(scope,schedule,a);
  await prepareAction(scope,textAction('independent draft'),b);
  const ledger=new Map<string,unknown>();
  let creations=0;
  post.mockImplementation(async(_url,payload,config)=>{
   const key=(payload as {requestId:string}).requestId;
   expect(config?.headers?.['Idempotency-Key']).toBe(key);
   if(ledger.has(key)){expect(payload).toEqual(ledger.get(key));return {data:{id:c}};}
   creations++;ledger.set(key,payload);
   throw Error('committed; reply lost');
  });
  await expect(submitPreparedAction(scope,'synthetic',a)).rejects.toThrow('reply lost');
  const fresh=restartQueue();
  expect(fresh.submitPreparedAction).not.toBe(submitPreparedAction);
  const restored=await fresh.readPendingActions(scope);
  expect(restored.map(p=>[p.requestId,p.attempted])).toEqual([[a,true],[b,false]]);
  await expect(fresh.cancelPendingAction(scope,a)).rejects.toThrow('unsent');
  await fresh.updatePendingAction(scope,b,textAction('edited after restart'));
  await fresh.submitPreparedAction(scope,'synthetic',a);
  expect(creations).toBe(1);expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0][1]).toEqual(post.mock.calls[1][1]);
  expect(await fresh.readPendingActions(scope)).toEqual([{requestId:b,action:textAction('edited after restart'),attempted:false}]);
  expect(await fresh.readPendingActions(other)).toEqual([]);
 });
 it('keeps committed queue entries if publishing a new index is interrupted',async()=>{
  await prepareAction(scope,textAction('first'),a);
  const marker=scope+'_action_v1_index_v2_record_v2';
  const existing=store.get(marker);
  write.mockImplementation(async(k,v)=>{if(k===marker)throw Error('index write interrupted');store.set(k,v);});
  await expect(prepareAction(scope,textAction('not committed'),b)).rejects.toThrow('index write interrupted');
  expect(store.get(marker)).toBe(existing);
  const fresh=restartQueue();
  expect((await fresh.readPendingActions(scope)).map(p=>p.requestId)).toEqual([a]);
  expect(post).not.toHaveBeenCalled();
  write.mockImplementation(async(k,v)=>{store.set(k,v);});
  await fresh.prepareAction(scope,textAction('retry'),b);
  expect((await fresh.readPendingActions(scope)).map(p=>p.requestId)).toEqual([a,b]);
 });
 it('does not send if persisting the attempted marker fails; other items survive restart',async()=>{
  await prepareAction(scope,textAction('first'),a);
  await prepareAction(scope,textAction('second'),b);
  const marker=scope+'_action_v1_item_'+a+'_record_v2';
  write.mockImplementation(async(k,v)=>{if(k===marker)throw Error('attempt marker interrupted');store.set(k,v);});
  await expect(submitPreparedAction(scope,'synthetic',a)).rejects.toThrow('attempt marker interrupted');
  expect(post).not.toHaveBeenCalled();
  const fresh=restartQueue();
  expect((await fresh.readPendingActions(scope)).map(p=>[p.requestId,p.attempted])).toEqual([[a,false],[b,false]]);
  write.mockImplementation(async(k,v)=>{store.set(k,v);});
  await fresh.cancelPendingAction(scope,a);
  expect((await fresh.readPendingActions(scope)).map(p=>p.requestId)).toEqual([b]);
 });
   it('persists capped backoff through repeated transport failures, rate limiting and restart',async()=>{
   const time=jest.spyOn(Date,'now').mockReturnValue(100000);
   try{
    await prepareAction(scope,textAction('flaky connection'),a);
    post.mockRejectedValueOnce({isAxiosError:true}).mockRejectedValueOnce({isAxiosError:true,response:{status:429,headers:{'retry-after':'10'}}}).mockResolvedValueOnce({data:{id:c}});
    await expect(submitPreparedAction(scope,'synthetic',a)).rejects.toMatchObject({isAxiosError:true});
    const fresh=restartQueue();
    expect((await fresh.readPendingActions(scope))[0].retry).toEqual({failures:1,notBefore:102000,review:false});
    await expect(fresh.submitPreparedAction(scope,'synthetic',a)).rejects.toThrow('Retry in 2 seconds');
    expect(post).toHaveBeenCalledTimes(1);
    time.mockReturnValue(102000);
    await expect(fresh.submitPreparedAction(scope,'synthetic',a)).rejects.toMatchObject({response:{status:429}});
    expect((await fresh.readPendingActions(scope))[0].retry).toEqual({failures:2,notBefore:112000,review:false});
    time.mockReturnValue(111999);
    await expect(fresh.submitPreparedAction(scope,'synthetic',a)).rejects.toThrow('Retry in');
    expect(post).toHaveBeenCalledTimes(2);
    time.mockReturnValue(112000);
    await fresh.submitPreparedAction(scope,'synthetic',a);
    expect(post.mock.calls.map(c=>c[1])).toEqual(Array(3).fill(post.mock.calls[0][1]));
    expect(await fresh.readPendingActions(scope)).toEqual([]);
   }finally{time.mockRestore();}
  });
  it('holds a definitively rejected item for review without blocking other queued work',async()=>{
   await prepareAction(scope,textAction('conflict'),a);await prepareAction(scope,textAction('independent'),b);
   post.mockRejectedValueOnce({isAxiosError:true,response:{status:409}}).mockResolvedValueOnce({data:{id:c}});
   await expect(submitPreparedAction(scope,'synthetic',a)).rejects.toMatchObject({response:{status:409}});
   const fresh=restartQueue();
   expect((await fresh.readPendingActions(scope))[0]).toMatchObject({requestId:a,attempted:true,retry:{review:true}});
   await expect(fresh.submitPreparedAction(scope,'synthetic',a)).rejects.toThrow('review Cloud history');
   await fresh.submitPreparedAction(scope,'synthetic',b);
   expect(post).toHaveBeenCalledTimes(2);
   expect((await fresh.readPendingActions(scope)).map(p=>p.requestId)).toEqual([a]);
  });
  it('corrupt queue index fails closed without deleting data or sending requests',async()=>{
   await prepareAction(scope,textAction('preserve'),a);
   await prepareAction(other,textAction('other owner'),b);
   const marker=scope+'_action_v1_index_v2_record_v2';
   store.set(marker,'{"slot":"x","count":1}');
   const before=new Map(store);
   const fresh=restartQueue();
   await expect(fresh.readPendingActions(scope)).rejects.toThrow('Invalid secure record manifest');
   await expect(fresh.prepareAction(scope,textAction('new'),c)).rejects.toThrow();
   await expect(fresh.submitPreparedAction(scope,'synthetic',a)).rejects.toThrow();
   expect(post).not.toHaveBeenCalled();expect(store).toEqual(before);
   expect((await fresh.readPendingActions(other)).map(p=>p.requestId)).toEqual([b]);
  });
  it('a corrupted item cannot send, but a different intact indexed item can finish',async()=>{
   await prepareAction(scope,textAction('damaged'),a);await prepareAction(scope,textAction('intact'),b);
   const marker=scope+'_action_v1_item_'+a+'_record_v2';
   const slot=JSON.parse(store.get(marker)!).slot;
   store.delete(scope+'_action_v1_item_'+a+'_record_'+slot+'_0');
   await expect(readPendingActions(scope)).rejects.toThrow('Incomplete secure record');
   await expect(submitPreparedAction(scope,'synthetic',a)).rejects.toThrow('Incomplete secure record');
   post.mockResolvedValueOnce({data:{id:c}});
   await submitPreparedAction(scope,'synthetic',b);
   expect(post).toHaveBeenCalledTimes(1);expect(post.mock.calls[0][1]).toMatchObject({requestId:b});
   expect(store.has(marker)).toBe(true); // preserve corrupt record for reconciliation
  });
  it('expired token during retry refreshes once without automatic replay, then uses the same ID with the renewed token',async()=>{
   await prepareAction(scope,textAction('retry auth'),a);
   post.mockRejectedValueOnce({isAxiosError:true,response:{status:401}}).mockResolvedValueOnce({data:{id:c}});
   const current={accessToken:'synthetic-old',expiresAt:Date.now()+3600000};
   const renewed={accessToken:'synthetic-new',expiresAt:Date.now()+3600000};
   const refresh=jest.fn().mockResolvedValue(renewed),update=jest.fn();
   await expect(hubWithSession(current,refresh,update,token=>submitPreparedAction(scope,token,a))).rejects.toThrow('retry the action explicitly');
   expect(refresh).toHaveBeenCalledTimes(1);expect(update).toHaveBeenCalledWith(renewed);
   expect(post).toHaveBeenCalledTimes(1);expect((await readPendingActions(scope))[0]).toMatchObject({requestId:a,attempted:true});
   await hubWithSession(renewed,refresh,update,token=>submitPreparedAction(scope,token,a));
   expect(post.mock.calls[0][1]).toEqual(post.mock.calls[1][1]);
   expect(post.mock.calls[1][2]?.headers).toMatchObject({Authorization:'Bearer synthetic-new','Idempotency-Key':a});
   expect(await readPendingActions(scope)).toEqual([]);
  });
  it('persists multiple actions independently and preserves ordering',async()=>{
  await Promise.all([prepareAction(scope,textAction('one'),a),prepareAction(scope,textAction('two'),b),prepareAction(scope,textAction('three'),c)]);
  expect((await readPendingActions(scope)).map(p=>p.requestId)).toEqual([a,b,c]);
  await updatePendingAction(scope,b,textAction('edited'));
  await cancelPendingAction(scope,a);
  expect((await readPendingActions(scope)).map(p=>p.action)).toEqual([textAction('edited'),textAction('three')]);
  expect(await readPendingActions(other)).toEqual([]);expect(post).not.toHaveBeenCalled();
 });
 it('failed first item does not block editing or sending another',async()=>{
  await prepareAction(scope,textAction('one'),a);await prepareAction(scope,textAction('two'),b);
  post.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce({data:{id:c}});
  await expect(submitPreparedAction(scope,'synthetic',a)).rejects.toThrow();
  await updatePendingAction(scope,b,textAction('edited'));
  await submitPreparedAction(scope,'synthetic',b);
  const remaining=await readPendingActions(scope);
  expect(remaining.map(p=>p.requestId)).toEqual([a]);expect(canEditPending(remaining[0])).toBe(false);
  expect(post.mock.calls[1][1]).toMatchObject({requestId:b,prompt:'edited'});
 });
 it('serializes different simultaneous sends while coalescing identical requests',async()=>{
  await prepareAction(scope,textAction('one'),a);await prepareAction(scope,textAction('two'),b);
  post.mockResolvedValue({data:{id:c}});
  await Promise.all([submitPreparedAction(scope,'synthetic',a),submitPreparedAction(scope,'synthetic',a),submitPreparedAction(scope,'synthetic',b)]);
  expect(post.mock.calls.map(call=>(call[1] as {requestId:string}).requestId)).toEqual([a,b]);
  expect(await readPendingActions(scope)).toEqual([]);
 });
 it('migrates single legacy action and does not resurrect it after completion',async()=>{
  store.set(scope+'_action_v1',JSON.stringify({requestId:a,action:textAction('legacy')}));
  expect((await readPendingActions(scope)).map(p=>p.requestId)).toEqual([a]);
  await prepareAction(scope,textAction('new'),b);
  post.mockResolvedValue({data:{id:c}});
  await submitPreparedAction(scope,'synthetic',a);await cancelPendingAction(scope,b);
  expect(await readPendingActions(scope)).toEqual([]);
 });
 it('keeps original schedule ID and exact date even after uncertain receipt',async()=>{
  await prepareAction(scope,{kind:'schedule',message:'daily',intervalMinutes:1440,nextAt:'2026-12-08T00:00:00Z'},a);
  post.mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce({data:{id:b}});
  await expect(submitPreparedAction(scope,'synthetic',a)).rejects.toThrow();
  await submitPreparedAction(scope,'synthetic',a);
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(post.mock.calls[1][1]).toMatchObject({requestId:a,nextAt:'2026-12-08T00:00:00Z'});
  expect(get).not.toHaveBeenCalled();
 });
});
describe('offline account scope and cached views',()=>{
 it('loads a previously verified owner without network or access credential',async()=>{
  post.mockResolvedValueOnce(authResponse);await hubLogin('test@example.com','fake');
  get.mockResolvedValueOnce({data:{id:a}});
  const owner=await hubOfflineScope('synthetic-access');
  get.mockClear();post.mockClear();
  expect(await hubOfflineOwner()).toBe(owner);
  expect(get).not.toHaveBeenCalled();expect(post).not.toHaveBeenCalled();
  expect([...store.values()]).not.toContain('synthetic-access');
 });
 it('does not expose previous owner after new sign-in or sign-out',async()=>{
  post.mockResolvedValue(authResponse);get.mockResolvedValueOnce({data:{id:a}}).mockResolvedValueOnce({data:{id:b}});
  await hubLogin('first@example.com','fake');const first=await hubOfflineScope('synthetic-access');
  await hubLogin('second@example.com','fake');expect(await hubOfflineOwner()).toBeNull();
  const second=await hubOfflineScope('synthetic-access');expect(second).not.toBe(first);
  await hubSignOut('');expect(await hubOfflineOwner()).toBeNull();
 });
 it('isolates auth and hub origins and removes owner after definitive revocation',async()=>{
  post.mockResolvedValueOnce(authResponse);get.mockResolvedValueOnce({data:{id:a}});
  await hubLogin('test@example.com','fake');await hubOfflineScope('synthetic-access');
  process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL='https://other.example.com';
  expect(await hubOfflineOwner()).toBeNull();
  process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL='https://auth.example.com';
  post.mockRejectedValueOnce({isAxiosError:true,response:{status:401}});
  expect(await hubRestoreSession()).toBeNull();expect(await hubOfflineOwner()).toBeNull();
 });
 it('restores account-scoped view sections without network and preserves queued actions',async()=>{
  const jobs=[{id:a,prompt:'saved task'}];
  await saveOfflineSection(scope,'jobs',jobs);await saveOfflineSection(scope,'headless',true);
  await prepareAction(scope,textAction('queued'),b);
  expect(await readOfflineSnapshot(scope)).toMatchObject({jobs,headless:true});
  expect(await readOfflineSection(other,'jobs')).toBeUndefined();
  expect((await readPendingActions(scope))[0].requestId).toBe(b);
  expect(post).not.toHaveBeenCalled();expect(get).not.toHaveBeenCalled();
 });
 it('bounds oversized cached lists without overwriting other sections',async()=>{
  await saveOfflineSection(scope,'notices',[{id:a,message:'notice'}]);
  await saveOfflineSection(scope,'jobs',Array.from({length:200},(_,i)=>({id:i,prompt:'x'.repeat(2000)})));
  const jobs=await readOfflineSection(scope,'jobs') as unknown[];
  expect(jobs.length).toBeGreaterThan(0);expect(jobs.length).toBeLessThan(100);
  expect(await readOfflineSection(scope,'notices')).toEqual([{id:a,message:'notice'}]);
 });
});
describe('Android enrollment and iOS backup exclusion',()=>{
 it('registers Android with actual platform, stores platform-specific credential and clears it',async()=>{
  get.mockResolvedValue({data:{id:a}});post.mockResolvedValueOnce({data:{device:{id:b,platform:'android'},credential:'synthetic-device'}});
  const enrolled=await enrollLocalHubDevice('synthetic-access','android');
  expect(post.mock.calls[0][1]).toEqual({name:'Tomny Android',platform:'android'});
  expect(await readLocalHubDevice('synthetic-access','ios')).toBeNull();
  expect(await readLocalHubDevice('synthetic-access','android')).toEqual(enrolled);
  await clearLocalHubDevice('synthetic-access','android');expect(await readLocalHubDevice('synthetic-access','android')).toBeNull();
 });
 it('reports unsupported Android contract without impersonating iOS or persisting credentials',async()=>{
  get.mockResolvedValue({data:{id:a}});post.mockRejectedValueOnce({isAxiosError:true,response:{status:400}});
  await expect(enrollLocalHubDevice('synthetic-access','android')).rejects.toBeInstanceOf(AndroidEnrollmentUnavailable);
  expect(post).toHaveBeenCalledTimes(1);expect(store.size).toBe(0);
 });
 it('requires native backup exclusion on iOS and never calls it on Android',async()=>{
  const protect=jest.fn().mockResolvedValue(true);
  await protectUploadStaging('android',{excludeUploadDirectoryFromBackup:protect});
  expect(protect).not.toHaveBeenCalled();
  await protectUploadStaging('ios',{excludeUploadDirectoryFromBackup:protect});expect(protect).toHaveBeenCalledTimes(1);
  await expect(protectUploadStaging('ios',null)).rejects.toThrow('backup protection unavailable');
  protect.mockResolvedValueOnce(false);
  await expect(protectUploadStaging('ios',{excludeUploadDirectoryFromBackup:protect})).rejects.toThrow('backup protection unavailable');
 });
 it('ships an Apple local Expo module that marks only the private upload directory excluded',()=>{
  const root=path.resolve(__dirname,'../../modules/tomny-storage');
  const config=JSON.parse(fs.readFileSync(path.join(root,'expo-module.config.json'),'utf8'));
  const swift=fs.readFileSync(path.join(root,'ios/TomnyStorageModule.swift'),'utf8');
  expect(config.apple.modules).toEqual(['TomnyStorageModule']);
  expect(swift).toContain('appendingPathComponent("tomny-upload-v1"');
  expect(swift).toContain('values.isExcludedFromBackup = true');
 });
});
