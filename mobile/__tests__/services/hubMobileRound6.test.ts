import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import {prepareAction,readPendingActions,updatePendingAction,cancelPendingAction,submitPreparedAction,canEditPending} from '../../src/services/hubOutbox';
import {hubLogin,hubOfflineScope,hubOfflineOwner,hubSignOut,hubRestoreSession,enrollLocalHubDevice,readLocalHubDevice,clearLocalHubDevice,AndroidEnrollmentUnavailable} from '../../src/services/hubCloud';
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
