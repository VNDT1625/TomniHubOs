import {afterEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
vi.mock('electron',()=>({app:{getPath:()=>tmpdir()},safeStorage:{isEncryptionAvailable:()=>false}}));
import {createCloudDeviceService} from '../../../packages/desktop/src/process/services/security/accountSession/cloudDeviceService';
import type {AccountSessionService} from '../../../packages/desktop/src/process/services/security/accountSession/accountSessionService';
import {createSystemEgressAuthority} from '../../../packages/desktop/src/process/services/security/systemEgressAuthority';
const owner='11111111-1111-1111-1111-111111111111',device='22222222-2222-2222-2222-222222222222',origin='https://cloud.example.com';
const dirs:string[]=[];
afterEach(async()=>{vi.unstubAllGlobals();for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
describe('Cloud device enrollment',()=>{
 it('only admits fixed official domain and device routes',()=>{
  vi.stubGlobal('__TOMNY_CLOUD_SERVICE_ORIGIN__',origin);
  const a=createSystemEgressAuthority();
  expect(a.authorize({egressClass:'cloud-device',destination:origin+'/v1/agent-connect/devices/'+device+'/heartbeat'}).decision).toBe('allow');
     expect(a.authorize({egressClass:'cloud-device',destination:origin+'/v1/agent-connect/devices/'+device+'/inbox'}).decision).toBe('allow');
      expect(a.authorize({egressClass:'cloud-device',destination:origin+'/v1/workspace/records?kind=note'}).decision).toBe('allow');
   expect(a.authorize({egressClass:'cloud-device',destination:origin+'/v1/workspace/records?kind=note&owner=other'}).decision).toBe('deny');
   for(const url of ['https://evil.example.com/v1/account',origin+'/v1/admin/overview',origin+'/v1/account?x=1'])expect(a.authorize({egressClass:'cloud-device',destination:url}).decision).toBe('deny');
 });
 it('enrolls explicitly, stores credential with protected codec, heartbeats, and revokes',async()=>{
  const rootDir=await mkdtemp(path.join(tmpdir(),'tomny-cloud-device-'));dirs.push(rootDir);
  const calls:string[]=[];let loggedIn=true;
  const accountSession={requireOnlineSession:()=>{if(!loggedIn)throw Error('signed out');return {subjectId:owner,accessToken:'test-account-credential'};}} as unknown as AccountSessionService;
  const request=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
   const u=String(input);calls.push(u);expect(init?.redirect).toBe('error');
       if(u.endsWith('/v1/workspace/records?kind=note'))return Response.json({items:[{kind:'note',id:device,revision:1,content:'shared note'}]});
    if(u.endsWith('/v1/workspace/records')&&init?.method==='PUT'){const body=JSON.parse(String(init.body));expect(body.kind).toBe('note');return Response.json({id:body.id,revision:body.revision+1});}
    if(u.endsWith('/v1/account'))return Response.json({id:owner});
   if(u.endsWith('/v1/agent-connect/devices'))return Response.json({device:{id:device},credential:'a'.repeat(43)},{status:201});
       if(u.endsWith('/inbox'))return Response.json({items:[{id:owner,title:'offline task',state:'queued'}]});
    return Response.json({ok:true});
  });
  const service=createCloudDeviceService({accountSession,origin,rootDir,codec:{isAvailable:()=>true,encrypt:v=>Buffer.from(v).toString('base64'),decrypt:v=>Buffer.from(v,'base64').toString()},request:request as typeof fetch,allowDestination:()=>true});
  try{
   service.start();expect((await service.status()).enabled).toBe(false);expect(calls).toHaveLength(0);
   expect((await service.enable()).enabled).toBe(true);expect(calls).toHaveLength(3);
   expect((await service.status()).online).toBe(true);
       expect(await service.inbox()).toEqual([{id:owner,title:'offline task',state:'queued'}]);
    expect(await service.decide({id:owner,action:'accept'})).toEqual({ok:true});
    await expect(service.decide({id:owner,action:'complete',result:''})).rejects.toThrow();
        expect(await service.workspaceList('note')).toEqual([{kind:'note',id:device,revision:1,content:'shared note'}]);
    expect((await service.workspaceSave({kind:'note',id:device,revision:1,content:'edited'})).revision).toBe(2);
    expect(await service.workspaceDelete({kind:'note',id:device,revision:2})).toEqual({ok:true});
    await expect(service.workspaceSave({kind:'note',revision:0,content:''})).rejects.toThrow();
    expect((await service.disable()).enabled).toBe(false);
   expect(calls.at(-1)).toBe(origin+'/v1/agent-connect/devices/'+device);
   loggedIn=false;await expect(service.enable()).rejects.toThrow();
  }finally{service.stop();}
 });
});
