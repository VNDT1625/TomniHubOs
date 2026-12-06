import {createLocalAgentChannel} from './localAgentChannel';
import {app} from 'electron';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {defaultAccountSessionVaultCodec,type AccountSessionVaultCodec} from './accountSessionVault';
import type {AccountSessionService} from './accountSessionService';
import {redactSensitiveText} from '@process/agentRuntime/agentMesh/security';
import type {CloudDeviceNativeStatus,CloudRecordKind,CloudWorkspaceRecord,CloudWorkspaceMutation,CloudWorkspaceDelete,CloudHeadlessRequest,CloudHeadlessResponse} from '@/common/types/platform/electron';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const workspaceKinds=new Set<CloudRecordKind>(['note','memory','knowledge','chat','settings','harness','skill']);
type RecordValue={id:string;credential:string};
export function createCloudDeviceService(options:{accountSession:AccountSessionService;origin:string|null;rootDir?:string;codec?:AccountSessionVaultCodec;request?:typeof fetch;allowDestination:(url:string)=>boolean}){
 const {accountSession,origin}=options,codec=options.codec??defaultAccountSessionVaultCodec,request=options.request??fetch;
 const root=options.rootDir??path.join(app.getPath('userData'),'cloud-device');
 let timer:ReturnType<typeof setInterval>|undefined,active=false,serial=Promise.resolve(),last:{id:string;time:number}|null=null;
 let controller:AbortController|undefined;
 function queue<T>(fn:()=>Promise<T>):Promise<T>{const next=serial.then(fn,fn);serial=next.then(()=>{},()=>{});return next;}
 function session(){const s=accountSession.requireOnlineSession();if(!uuid.test(s.subjectId))throw Error('Cloud requires a verified Supabase account');return s;}
 function file(subject:string){return path.join(root,createHash('sha256').update(origin+'|'+subject).digest('hex')+'.json');}
 async function load(subject:string):Promise<RecordValue|null>{
  let raw:string;try{raw=await readFile(file(subject),'utf8');}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}
  if(!codec.isAvailable()||raw.length>8192)throw Error('Cloud protected storage unavailable');
  const v=JSON.parse(codec.decrypt(raw));if(!uuid.test(v.id)||typeof v.credential!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(v.credential))throw Error('Invalid device record');return v;
 }
 async function save(subject:string,value:RecordValue){
  if(!codec.isAvailable())throw Error('Cloud protected storage unavailable');
  await mkdir(root,{recursive:true,mode:0o700});const target=file(subject),tmp=target+'.'+randomUUID()+'.tmp';
  try{await writeFile(tmp,codec.encrypt(JSON.stringify(value)),{mode:0o600,flag:'wx'});await rename(tmp,target);}finally{await rm(tmp,{force:true}).catch(()=>{});}
 }
 async function call(route:string,method:string,credential:string,input?:unknown,maxBytes=65536){
  if(!origin)throw Error('Cloud not configured');
  const url=origin+route;if(!options.allowDestination(url))throw Error('Cloud destination denied');
  const c=new AbortController();controller=c;
  try{
   const res=await request(url,{method,headers:{authorization:'Bearer '+credential,...(input===undefined?{}:{'content-type':'application/json'})},body:input===undefined?undefined:JSON.stringify(input),redirect:'error',signal:AbortSignal.any([c.signal,AbortSignal.timeout(10000)])});
   if(!res.ok)throw Object.assign(Error('Cloud request failed'),{status:res.status});
   const reader=res.body?.getReader();if(!reader)throw Error('Invalid Cloud response');let size=0;const chunks:Buffer[]=[];
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes)throw Error('Cloud response too large');chunks.push(Buffer.from(value));}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
   return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{if(controller===c)controller=undefined;}
 }
  const localAgent=createLocalAgentChannel({root:path.join(root,'local-agent'),session,device:load,call,execute:async input=>{
    const {executeLocalAgentTask}=await import('@process/experimentalCore/experimentalCoreBridge');
    return executeLocalAgentTask(input);
  }});
 async function status():Promise<CloudDeviceNativeStatus>{
  if(!origin)return {configured:false,enabled:false,online:false};
  try{const s=session(),record=await load(s.subjectId);return {configured:true,enabled:!!record,localAgentEnabled:localAgent.enabled(),online:!!record&&last?.id===record.id&&Date.now()-last.time<120000};}
  catch{return {configured:true,enabled:false,online:false};}
 }
 async function beat(){
  if(!active||!origin)return;
  const s=session(),record=await load(s.subjectId);if(!record||!active||session().subjectId!==s.subjectId)return;
  try{await call('/v1/agent-connect/devices/'+record.id+'/heartbeat','POST',record.credential,{});if(active&&session().subjectId===s.subjectId)last={id:record.id,time:Date.now()};}
  catch(e){last=null;if((e as {status?:number}).status===401)await rm(file(s.subjectId),{force:true});}
 }
 const safeBeat=()=>{void localAgent.poll().catch(()=>{});void queue(beat).catch(()=>{last=null;});};
 return {
       localAgentEnable:async()=>{await localAgent.enable();return status();},
   localAgentDisable:async()=>{await localAgent.disable();return status();},
   inbox:()=>queue(async()=>{
   const s=session(),record=await load(s.subjectId);if(!record)throw Error('Cloud device not enrolled');
   const data=await call('/v1/agent-connect/devices/'+record.id+'/inbox','GET',record.credential);
   if(session().subjectId!==s.subjectId||!Array.isArray(data.items)||data.items.length>50)throw Error('Invalid Cloud inbox');
   return data.items.filter((e:unknown)=>{if(!e||typeof e!=='object')return false;const v=e as Record<string,unknown>;return typeof v.id==='string'&&uuid.test(v.id)&&typeof v.title==='string'&&v.title.length<=200&&['queued','accepted'].includes(String(v.state));}).map((e:{id:string;title:string;state:'queued'|'accepted'})=>({id:e.id,title:e.title,state:e.state}));
  }),
  decide: (input:{id:string;action:'accept'|'decline'|'complete';result?:string})=>queue(async()=>{
   if(!uuid.test(input.id)||!['accept','decline','complete'].includes(input.action)||input.action==='complete'&&(typeof input.result!=='string'||!input.result.trim()||input.result.length>4000))throw Error('Invalid assignment decision');
   const s=session(),record=await load(s.subjectId);if(!record||session().subjectId!==s.subjectId)throw Error('Cloud device not enrolled');
   const data=await call('/v1/agent-connect/devices/'+record.id+'/inbox/'+input.id+'/'+input.action,'POST',record.credential,input.action==='complete'?{result:input.result}:{});
   if(session().subjectId!==s.subjectId||data.ok!==true)throw Error('Cloud decision failed');
   return {ok:true as const};
  }),
    workspaceList:(kind:CloudRecordKind)=>queue(async()=>{
   if(!workspaceKinds.has(kind))throw Error('Invalid workspace kind');
   const s=session();
   const data=await call('/v1/workspace/records?kind='+kind,'GET',s.accessToken,undefined,8*1024*1024);
   if(session().subjectId!==s.subjectId||!Array.isArray(data.items)||data.items.length>100)throw Error('Invalid workspace response');
   return data.items.map((v:unknown)=>{
    if(!v||typeof v!=='object')throw Error('Invalid workspace record');
    const x=v as Record<string,unknown>;
    if(x.kind!==kind||typeof x.id!=='string'||!uuid.test(x.id)||typeof x.revision!=='number'||!Number.isSafeInteger(x.revision)||x.revision<1||typeof x.content!=='string'||x.content.length>10000)throw Error('Invalid workspace record');
    return {kind,id:x.id,revision:x.revision,content:x.content};
   }) as CloudWorkspaceRecord[];
  }),
  workspaceSave:(input:CloudWorkspaceMutation)=>queue(async()=>{
   if(!input||!workspaceKinds.has(input.kind)||!Number.isSafeInteger(input.revision)||input.revision<0||input.revision>=2147483647||input.revision>0&&(!input.id||!uuid.test(input.id))||input.revision===0&&input.id!==undefined||typeof input.content!=='string'||!input.content.trim()||input.content.length>10000)throw Error('Invalid workspace mutation');
   const s=session(),id=input.id??randomUUID();
   const data=await call('/v1/workspace/records','PUT',s.accessToken,{kind:input.kind,id,revision:input.revision,content:input.content});
   if(session().subjectId!==s.subjectId||data.id!==id||data.revision!==input.revision+1)throw Error('Invalid workspace response');
   return {id,revision:data.revision as number};
  }),
  workspaceDelete:(input:CloudWorkspaceDelete)=>queue(async()=>{
   if(!input||!workspaceKinds.has(input.kind)||!uuid.test(input.id)||!Number.isSafeInteger(input.revision)||input.revision<1)throw Error('Invalid workspace deletion');
   const s=session(),data=await call('/v1/workspace/records','DELETE',s.accessToken,{kind:input.kind,id:input.id,revision:input.revision});
   if(session().subjectId!==s.subjectId||data.ok!==true)throw Error('Workspace deletion failed');
   return {ok:true as const};
  }),
    headless: (input:CloudHeadlessRequest)=>queue(async()=>{
   const s=session();
   if(!input||!uuid.test(input.conversationId)||!['status','list','submit','cancel'].includes(input.action))throw Error('Invalid Workspace request');
   let data;
   if(input.action==='status')data=await call('/v1/headless/status','GET',s.accessToken);
   else if(input.action==='list')data=await call('/v1/headless/jobs/'+input.conversationId,'GET',s.accessToken,undefined,4*1024*1024);
   else if(input.action==='submit'){
    if(!uuid.test(input.requestId)||typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>4000||input.confirm!==true)throw Error('Explicit Workspace consent required');
    const checked=redactSensitiveText(input.prompt);
    if(checked.findings.length||checked.text!==input.prompt)throw Error('WORKSPACE_SECRET_DETECTED');
    data=await call('/v1/cloud-jobs','POST',s.accessToken,{kind:'headless',conversationId:input.conversationId,requestId:input.requestId,prompt:input.prompt,confirmEgress:true});
      }else if(input.action==='cancel'){
    if(!uuid.test(input.jobId))throw Error('Invalid job ID');
    const list=await call('/v1/headless/jobs/'+input.conversationId,'GET',s.accessToken,undefined,4*1024*1024);
    if(!Array.isArray(list.items)||!list.items.some((j:{id:string;state:string})=>j.id===input.jobId&&j.state==='queued'))throw Error('Job cannot be cancelled');
    data=await call('/v1/cloud-jobs/'+input.jobId+'/cancel','POST',s.accessToken,{});
   }else throw Error('Invalid Workspace action');
   if(session().subjectId!==s.subjectId)throw Error('Account changed');
   return data as CloudHeadlessResponse;
  }),
  status:()=>queue(status),
  enable:()=>queue(async()=>{
   if(!origin||!codec.isAvailable())throw Error('Cloud not configured or protected storage unavailable');
   const s=session(),old=await load(s.subjectId);if(old)return status();
   const account=await call('/v1/account','GET',s.accessToken);if(account.id!==s.subjectId||session().subjectId!==s.subjectId)throw Error('Cloud account mismatch');
   const data=await call('/v1/agent-connect/devices','POST',s.accessToken,{name:'Tomny Desktop',platform:'desktop'});
   const value={id:data.device?.id,credential:data.credential};
   if(!uuid.test(value.id)||typeof value.credential!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(value.credential))throw Error('Invalid Cloud enrollment');
   if(session().subjectId!==s.subjectId)throw Error('Account changed');
   try{await save(s.subjectId,value);}catch(e){if(session().subjectId===s.subjectId)await call('/v1/agent-connect/devices/'+value.id,'DELETE',s.accessToken).catch(()=>{});throw e;}
   await beat();return status();
  }),
  disable:()=>queue(async()=>{
   localAgent.stop();
   const s=session(),record=await load(s.subjectId);if(record){if(session().subjectId!==s.subjectId)throw Error('Account changed');await call('/v1/agent-connect/devices/'+record.id,'DELETE',s.accessToken).catch(e=>{if((e as {status?:number}).status!==404)throw e;});await rm(file(s.subjectId),{force:true});}last=null;return status();
  }),
  start(){if(active)return;active=true;if(origin){safeBeat();timer=setInterval(safeBeat,45000);timer.unref?.();}},
  stop(){localAgent.stop();active=false;last=null;controller?.abort();if(timer)clearInterval(timer);timer=undefined;},
 };
}
