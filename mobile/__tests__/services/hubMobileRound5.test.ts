import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import {prepareAction,readPendingAction,updatePendingAction,cancelPendingAction,submitPreparedAction,canEditPending,type OfflineAction} from '../../src/services/hubOutbox';
import {readSecureRecord,writeSecureRecord,deleteSecureRecord} from '../../src/services/hubSecureRecord';
import {parseHubSection,notificationHubSection,hubNoticeRoute,ensureHubNotificationChannel,HUB_ANDROID_CHANNEL} from '../../src/services/hubDeepLink';
import {createHubTapQueue} from '../../src/services/hubPush';
import appConfig from '../../app.config';
import eas from '../../eas.json';
import * as fs from 'node:fs';
import * as path from 'node:path';
const id='11111111-1111-4111-8111-111111111111',otherId='22222222-2222-4222-8222-222222222222';
const scope='owner_a',other='owner_b',values=new Map<string,string>();
const write=jest.spyOn(SecureStore,'setItemAsync'),read=jest.spyOn(SecureStore,'getItemAsync'),remove=jest.spyOn(SecureStore,'deleteItemAsync'),post=jest.spyOn(axios,'post');
const env=process.env.EXPO_PUBLIC_TOMNY_HUB_URL;
const prompt:OfflineAction={kind:'text',prompt:'draft',context:[]};
beforeEach(()=>{
 values.clear();process.env.EXPO_PUBLIC_TOMNY_HUB_URL='https://cloud.example.com';
 write.mockReset().mockImplementation(async(k,v)=>{values.set(k,v);});
 read.mockReset().mockImplementation(async k=>values.get(k)??null);
 remove.mockReset().mockImplementation(async k=>{values.delete(k);});
 post.mockReset();
});
afterAll(()=>{for(const m of [write,read,remove,post])m.mockRestore();if(env===undefined)delete process.env.EXPO_PUBLIC_TOMNY_HUB_URL;else process.env.EXPO_PUBLIC_TOMNY_HUB_URL=env;});
describe('offline queue editing and cancellation',()=>{
 it('shows an unsent record, edits without changing ID, and cancels locally',async()=>{
  const p=await prepareAction(scope,prompt,id);expect(canEditPending(p)).toBe(true);
  const edited=await updatePendingAction(scope,id,{...prompt,prompt:'edited'});
  expect(edited.requestId).toBe(id);expect(await readPendingAction(scope)).toEqual(edited);
  await cancelPendingAction(scope,id);expect(await readPendingAction(scope)).toBeNull();expect(post).not.toHaveBeenCalled();
 });
 it('prevents cross-account editing and cancellation',async()=>{
  await prepareAction(scope,prompt,id);
  await expect(updatePendingAction(other,id,prompt)).rejects.toThrow('unsent');
  await expect(cancelPendingAction(other,id)).rejects.toThrow('unsent');
  expect(await readPendingAction(scope)).not.toBeNull();
 });
 it('persists attempted marker before POST and forbids editing or cancel after uncertain delivery',async()=>{
  await prepareAction(scope,prompt,id);
  post.mockRejectedValueOnce(Error('lost'));
  await expect(submitPreparedAction(scope,'fake',id)).rejects.toThrow();
  const p=(await readPendingAction(scope))!;
  expect(p.attempted).toBe(true);expect(canEditPending(p)).toBe(false);
  await expect(updatePendingAction(scope,id,prompt)).rejects.toThrow('unsent');
  await expect(cancelPendingAction(scope,id)).rejects.toThrow('unsent');
 });
 it('treats older records without attempt marker as uncertain',async()=>{
  values.set(scope+'_action_v1',JSON.stringify({requestId:id,action:prompt}));
  expect(canEditPending((await readPendingAction(scope))!)).toBe(false);
  await expect(cancelPendingAction(scope,id)).rejects.toThrow('unsent');
 });
 it('supports headless offline preparation and verifies job receipt',async()=>{
  const p=await prepareAction(scope,{kind:'headless',prompt:'task',conversationId:otherId},id);
  expect(p.attempted).toBe(false);expect(post).not.toHaveBeenCalled();
  post.mockResolvedValueOnce({data:{id:otherId,kind:'text'}});
  await expect(submitPreparedAction(scope,'fake',id)).rejects.toThrow('receipt');
  post.mockResolvedValueOnce({data:{id:otherId,kind:'headless'}});
  await submitPreparedAction(scope,'fake',id);
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(post.mock.calls[0][1]).toMatchObject({requestId:id,conversationId:otherId,kind:'headless'});
  expect(await readPendingAction(scope)).toBeNull();
 });
 it('does not permit changing action type under the original ID',async()=>{
  await prepareAction(scope,prompt,id);
  await expect(updatePendingAction(scope,id,{kind:'assignment',deviceId:otherId,title:'different'})).rejects.toThrow('Invalid edited');
 });
});
describe('secure chunked records',()=>{
 it('stores long Unicode records in bounded entries, and deletes all active data',async()=>{
  const long='😀漢'.repeat(1700);
  await writeSecureRecord('record',long);
  expect(await readSecureRecord('record')).toBe(long);
  expect(write.mock.calls.every(([,v])=>v.length<=480)).toBe(true);
  await deleteSecureRecord('record');expect(await readSecureRecord('record')).toBeNull();
  expect(values.size).toBe(0);
 });
 it('keeps last committed data when writing replacement fails',async()=>{
  await writeSecureRecord('record','old');write.mockRejectedValueOnce(Error('disk'));
  await expect(writeSecureRecord('record','new')).rejects.toThrow();
  expect(await readSecureRecord('record')).toBe('old');
 });
 it('migrates an older raw entry without resurrection after delete',async()=>{
  values.set('record','legacy');expect(await readSecureRecord('record')).toBe('legacy');
  await writeSecureRecord('record','new');expect(await readSecureRecord('record')).toBe('new');
  await deleteSecureRecord('record');expect(await readSecureRecord('record')).toBeNull();
 });
});
describe('Android configuration and safe notification links',()=>{
 it('configures internal APK and production app bundle, minimal permissions and no backup',()=>{
  const cfg=appConfig({config:{name:'Tomny',slug:'tomny'}} as never);
  expect(cfg.android?.allowBackup).toBe(false);
  expect(cfg.android?.permissions).toContain('android.permission.POST_NOTIFICATIONS');
  expect(cfg.android?.blockedPermissions).toContain('android.permission.RECORD_AUDIO');
  expect(cfg.android?.adaptiveIcon?.foregroundImage).toBeTruthy();
  expect(eas.build.development.android.buildType).toBe('apk');expect(eas.build.preview.android.buildType).toBe('apk');expect(eas.build.production.android.buildType).toBe('app-bundle');
 });
 it('includes a 96px RGBA notification icon and existing launcher icon',()=>{
  const cfg=appConfig({config:{name:'Tomny',slug:'tomny'}} as never);
  const notification=cfg.plugins?.find(p=>Array.isArray(p)&&p[0]==='expo-notifications') as [string,{icon:string;defaultChannel:string}];
  expect(notification[1].defaultChannel).toBe(HUB_ANDROID_CHANNEL);
  const icon=fs.readFileSync(path.resolve(__dirname,'../../',notification[1].icon));
  expect(icon.readUInt32BE(16)).toBe(96);expect(icon.readUInt32BE(20)).toBe(96);expect(icon[25]).toBe(6);
  expect(fs.existsSync(path.resolve(__dirname,'../../',cfg.android!.adaptiveIcon!.foregroundImage!))).toBe(true);
 });
 it('creates the Android channel without changing iOS',async()=>{
  const port={AndroidImportance:{DEFAULT:3},setNotificationChannelAsync:jest.fn().mockResolvedValue(undefined)};
  await ensureHubNotificationChannel('ios',port);expect(port.setNotificationChannelAsync).not.toHaveBeenCalled();
  await ensureHubNotificationChannel('android',port);expect(port.setNotificationChannelAsync).toHaveBeenCalledWith('tomny-cloud',{name:'Tomny Cloud',importance:3,showBadge:false});
 });
 it('only allows internal sections and falls back to inbox',()=>{
  expect(parseHubSection('files')).toBe('files');expect(parseHubSection(['files'])).toBe('inbox');
  expect(notificationHubSection({section:'https://evil.example'})).toBe('inbox');
  expect(hubNoticeRoute('n','assignments')).toEqual({pathname:'/hub-cloud',params:{inbox:'n',section:'assignments'}});
 });
 it('keeps a notification destination until acknowledged',()=>{
  const q=createHubTapQueue();
  const response={actionIdentifier:'default',notification:{request:{identifier:'n',content:{title:'Tomny Cloud',body:'You have a new Cloud notification.',data:{section:'workflows'}}}}};
  expect(q.receive(response,'default')).toBe(true);expect(q.section('n')).toBe('workflows');
  expect(q.receive(response,'default')).toBe(false);q.acknowledge('n');expect(q.section('n')).toBe('inbox');
 });
});
