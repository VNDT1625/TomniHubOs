import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
import type {HubContextRef} from './hubCloud';
import {readSecureRecord,writeSecureRecord,deleteSecureRecord} from './hubSecureRecord';

export type OfflineAction =
    | {kind:'text';prompt:string;context:HubContextRef[]}
  | {kind:'headless';prompt:string;conversationId:string}
  | {kind:'reminder';prompt:string;dueAt:string}
  | {kind:'workflow';title:string;prompts:[string,string,string]}
    | {kind:'assignment';deviceId:string;title:string}
  | {kind:'schedule';message:string;intervalMinutes:number;nextAt:string};
export type RetryState={failures:number;notBefore:number;review:boolean};
export type PendingAction={requestId:string;action:OfflineAction;attempted?:boolean;retry?:RetryState};
export class QueueRetryBlocked extends Error {
  constructor(message:string){super(message);this.name='QueueRetryBlocked';}
}
function validRetry(value:unknown):value is RetryState{
  if(!value||typeof value!=='object')return false;
  const v=value as RetryState;
  return Number.isSafeInteger(v.failures)&&v.failures>=1&&v.failures<=6&&Number.isSafeInteger(v.notBefore)&&v.notBefore>=0&&typeof v.review==='boolean';
}
// Explicit retries only; definitive conflicts require reconciliation.
export function nextQueueRetry(p:PendingAction,error:unknown,now=Date.now()):RetryState|undefined{
  if(!axios.isAxiosError(error))return undefined;
  const status=error.response?.status;
  if(status===401)return undefined;
  const failures=Math.min(6,(p.retry?.failures??0)+1);
  if(status===undefined||status===408||status===429||status>=500){
    const raw=error.response?.headers?.['retry-after'];
    const seconds=typeof raw==='string'&&/^\d+$/.test(raw)?Math.min(300,Number(raw)):0;
    return {failures,notBefore:now+Math.max(Math.min(60000,2000*2**(failures-1)),seconds*1000),review:false};
  }
  if(status>=400&&status<500)return {failures,notBefore:0,review:true};
  return undefined;
}
// Older records did not mark all POST attempts; treat missing marker as uncertain.
export function canEditPending(p:PendingAction){return p.attempted===false;}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const options={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
const queue=new Map<string,Promise<unknown>>();
function serial<T>(key:string,run:()=>Promise<T>):Promise<T>{
  const previous=queue.get(key)??Promise.resolve();
  const result=previous.then(run,run);
  const tail=result.catch(()=>{});
  queue.set(key,tail);
  void tail.then(()=>{if(queue.get(key)===tail)queue.delete(key);});
  return result;
}
function bounded(x:unknown,max:number):x is string{return typeof x==='string'&&!!x.trim()&&x.length<=max;}
function valid(a:OfflineAction):boolean{
  if(!a||typeof a!=='object')return false;
  switch(a.kind){
    case 'text':return bounded(a.prompt,4000)&&Array.isArray(a.context)&&a.context.length<=3&&a.context.every(c=>c&&typeof c.id==='string'&&uuid.test(c.id)&&['note','memory','knowledge'].includes(c.kind)&&Number.isSafeInteger(c.revision)&&c.revision>=0);
        case 'headless':return bounded(a.prompt,4000)&&typeof a.conversationId==='string'&&uuid.test(a.conversationId);
    case 'reminder':return bounded(a.prompt,4000)&&typeof a.dueAt==='string'&&Number.isFinite(Date.parse(a.dueAt));
    case 'workflow':return bounded(a.title,120)&&Array.isArray(a.prompts)&&a.prompts.length===3&&a.prompts.every(p=>bounded(p,1800));
        case 'assignment':return bounded(a.title,200)&&typeof a.deviceId==='string'&&uuid.test(a.deviceId);
    case 'schedule':return bounded(a.message,4000)&&Number.isSafeInteger(a.intervalMinutes)&&a.intervalMinutes>=15&&a.intervalMinutes<=43200&&typeof a.nextAt==='string'&&Number.isFinite(Date.parse(a.nextAt));
    default:return false;
  }
}
async function read(key:string):Promise<PendingAction|null>{
  const raw=await readSecureRecord(key);
  if(raw===null)return null;
  const p=JSON.parse(raw);
  if(!p||typeof p.requestId!=='string'||!uuid.test(p.requestId)||!valid(p.action)||(p.attempted!==undefined&&typeof p.attempted!=='boolean')||(p.retry!==undefined&&(!validRetry(p.retry)||p.attempted!==true)))throw Error('Stored Cloud action is invalid');
  return p;
}
function outbox(scope:string){if(!scope)throw Error('Sign in first');return scope+'_action_v1';}
const MAX_QUEUE=200;
function indexKey(key:string){return key+'_index_v2';}
function itemKey(key:string,id:string){return key+'_item_'+id;}
async function writeIndex(key:string,ids:string[]){await writeSecureRecord(indexKey(key),JSON.stringify(ids));}
async function idsFor(key:string):Promise<string[]>{
  const raw=await readSecureRecord(indexKey(key));
  if(raw!==null){
    const ids=JSON.parse(raw);
    if(!Array.isArray(ids)||ids.length>MAX_QUEUE||ids.some(id=>typeof id!=='string'||!uuid.test(id))||new Set(ids).size!==ids.length)throw Error('Invalid offline queue index');
    return ids;
  }
  // Migrate prior single-item format; publish index before deleting legacy.
  const old=await read(key);
  if(!old)return [];
  await writeSecureRecord(itemKey(key,old.requestId),JSON.stringify(old));
  await writeIndex(key,[old.requestId]);
  await deleteSecureRecord(key).catch(()=>{});
  return [old.requestId];
}
async function findItem(key:string,id:string){
  if(!uuid.test(id)||!(await idsFor(key)).includes(id))return null;
  const p=await read(itemKey(key,id));
  if(!p||p.requestId!==id)throw Error('Incomplete offline queue item');
  return p;
}
async function removeItem(key:string,id:string){
  const ids=await idsFor(key);
  // Remove index entry first; never expose an incomplete queued record.
  await writeIndex(key,ids.filter(v=>v!==id));
  await deleteSecureRecord(itemKey(key,id)).catch(()=>{});
}
export function readPendingActions(scope:string):Promise<PendingAction[]>{
  const key=outbox(scope);
  return serial(key,async()=>{
    const ids=await idsFor(key);
    const items=await Promise.all(ids.map(id=>read(itemKey(key,id))));
    if(items.some((p,i)=>!p||p.requestId!==ids[i]))throw Error('Incomplete offline queue');
    return items as PendingAction[];
  });
}
// Compatibility for older callers; the UI uses the complete queue.
export async function readPendingAction(scope:string){return (await readPendingActions(scope))[0]??null;}
export function prepareAction(scope:string,action:OfflineAction,requestId:string):Promise<PendingAction>{
  const key=outbox(scope);
  return serial(key,async()=>{
    if(!valid(action)||typeof requestId!=='string'||!uuid.test(requestId))throw Error('Invalid Cloud action');
    const ids=await idsFor(key);
    if(ids.includes(requestId))throw Error('Request ID already queued');
    if(ids.length>=MAX_QUEUE)throw Error('Offline queue full (200 actions)');
    const p:PendingAction={requestId,action,attempted:false};
    await writeSecureRecord(itemKey(key,requestId),JSON.stringify(p));
    await writeIndex(key,[...ids,requestId]);
    return p;
  });
}
export function updatePendingAction(scope:string,requestId:string,action:OfflineAction):Promise<PendingAction>{
  const key=outbox(scope);
  return serial(key,async()=>{
    const p=await findItem(key,requestId);
    if(!p||!canEditPending(p))throw Error('Only unsent actions can be edited');
    if(!valid(action)||action.kind!==p.action.kind)throw Error('Invalid edited action');
    const next={...p,action};
    await writeSecureRecord(itemKey(key,requestId),JSON.stringify(next));
    return next;
  });
}
export function cancelPendingAction(scope:string,requestId:string){
  const key=outbox(scope);
  return serial(key,async()=>{
    const p=await findItem(key,requestId);
    if(!p||!canEditPending(p))throw Error('Only unsent actions can be cancelled locally');
    await removeItem(key,requestId);
  });
}
export function actionPayload(p:PendingAction){
  const a=p.action,requestId=p.requestId;
  switch(a.kind){
    case 'text':return {path:'/v1/cloud-jobs',data:{requestId,kind:'text',prompt:a.prompt,confirmEgress:true,...(a.context.length?{context:a.context}:{})}};
        case 'headless':return {path:'/v1/cloud-jobs',data:{requestId,conversationId:a.conversationId,kind:'headless',prompt:a.prompt,confirmEgress:true}};
    case 'reminder':return {path:'/v1/cloud-jobs',data:{requestId,kind:'reminder',prompt:a.prompt,dueAt:a.dueAt,confirmEgress:false}};
    case 'workflow':return {path:'/v1/workflows',data:{requestId,title:a.title,confirmEgress:true,steps:[{key:'first',prompt:a.prompts[0],dependsOn:[]},{key:'second',prompt:a.prompts[1],dependsOn:[]},{key:'summary',prompt:a.prompts[2],dependsOn:['first','second']}]}};
        case 'assignment':return {path:'/v1/device-assignments',data:{requestId,deviceId:a.deviceId,title:a.title}};
    case 'schedule':return {path:'/v1/schedules',data:{requestId,message:a.message,intervalMinutes:a.intervalMinutes,nextAt:a.nextAt}};
  }
}
function origin(){
  const u=new URL(process.env.EXPO_PUBLIC_TOMNY_HUB_URL||'');
  if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('HTTPS origin required');
  return u.origin;
}
const active=new Map<string,Promise<void>>();
export function submitPreparedAction(scope:string,access:string,requestId:string):Promise<void>{
  const key=outbox(scope),flightKey=itemKey(key,requestId),existing=active.get(flightKey);
  if(existing)return existing;
  const promise=serial(key,async()=>{
    const p=await findItem(key,requestId);
    if(!p)throw Error('Saved action does not match');
        if(p.retry?.review)throw new QueueRetryBlocked('Cloud rejected this request; review Cloud history before resolving it.');
    if(p.retry&&p.retry.notBefore>Date.now())throw new QueueRetryBlocked('Retry in '+Math.ceil((p.retry.notBefore-Date.now())/1000)+' seconds. Original request is saved.');
    const {path,data}=actionPayload(p);
    const headers={Authorization:'Bearer '+access,'Idempotency-Key':p.requestId};
    // Cloud operations.mjs enforces owner + requestId + fingerprint for schedules.
    if(canEditPending(p))await writeSecureRecord(flightKey,JSON.stringify({...p,attempted:true}));
        let result;
    try{result=await axios.post(origin()+path,data,{headers,timeout:15000});}
    catch(error){
      const retry=nextQueueRetry(p,error);
      if(retry)await writeSecureRecord(flightKey,JSON.stringify({...p,attempted:true,retry}));
      throw error;
    }
    if(typeof result.data?.id!=='string'||!uuid.test(result.data.id)||(p.action.kind==='headless'&&result.data.kind!=='headless'))throw Error('Invalid Cloud receipt');
    await removeItem(key,requestId);
  });
  active.set(flightKey,promise);
  void promise.then(()=>{if(active.get(flightKey)===promise)active.delete(flightKey);},()=>{if(active.get(flightKey)===promise)active.delete(flightKey);});
  return promise;
}
// Retained for compatibility; new UI uses exact-ID retry against the keyed Cloud contract.
export class ScheduleReviewRequired extends Error{
  constructor(){super('Review existing reminders before retrying.');this.name='ScheduleReviewRequired';}
}
export function acknowledgeScheduleReview(scope:string,requestId:string){
  const key=outbox(scope);
  return serial(key,async()=>{
    const p=await findItem(key,requestId);
    if(!p||p.action.kind!=='schedule'||canEditPending(p))throw Error('No uncertain schedule to review');
    await removeItem(key,requestId);
  });
}
function draftKey(scope:string){if(!scope)throw Error('Sign in first');return scope+'_draft_v1';}
// Chunk long drafts below native Keychain size limits; publish the manifest last.
const CHUNK=480;
type Manifest={slot:'a'|'b';count:number};
function manifest(raw:string|null):Manifest|null{
  if(!raw)return null;
  const m=JSON.parse(raw);
  if(!['a','b'].includes(m?.slot)||!Number.isInteger(m.count)||m.count<1||m.count>9)throw Error('Invalid draft manifest');
  return m;
}
export function saveHeadlessDraft(scope:string,prompt:string){
  const key=draftKey(scope);
  return serial(key,async()=>{
    if(typeof prompt!=='string'||prompt.length>4000)throw Error('Invalid draft');
    if(!prompt.trim()){await clearDraft(key);return;}
    const prior=manifest(await SecureStore.getItemAsync(key+'_manifest',options));
    const slot=prior?.slot==='a'?'b':'a';
    const chunks:string[]=[];
    // Iterate Unicode code points so a surrogate pair never crosses chunks.
    let part='';
    for(const c of prompt){if(part.length+c.length>CHUNK){chunks.push(part);part='';}part+=c;}
    if(part)chunks.push(part);
    for(let i=0;i<chunks.length;i++){
      const k=key+'_'+slot+'_'+i;
      await SecureStore.setItemAsync(k,chunks[i],options);
      if(await SecureStore.getItemAsync(k,options)!==chunks[i])throw Error('Draft was not saved');
    }
    const marker=JSON.stringify({slot,count:chunks.length});
    await SecureStore.setItemAsync(key+'_manifest',marker,options);
    if(await SecureStore.getItemAsync(key+'_manifest',options)!==marker)throw Error('Draft was not saved');
    // Old slot is no longer needed; cleanup failure must not roll back published data.
    if(prior)for(let i=0;i<prior.count;i++)await SecureStore.deleteItemAsync(key+'_'+prior.slot+'_'+i,options).catch(()=>{});
    await SecureStore.deleteItemAsync(key,options).catch(()=>{});
  });
}
export function readHeadlessDraft(scope:string){
  const key=draftKey(scope);
  return serial(key,async()=>{
    const m=manifest(await SecureStore.getItemAsync(key+'_manifest',options));
    if(!m){const legacy=await SecureStore.getItemAsync(key,options);if(legacy!==null&&!bounded(legacy,4000))throw Error('Invalid saved draft');return legacy;}
    const parts=await Promise.all(Array.from({length:m.count},(_,i)=>SecureStore.getItemAsync(key+'_'+m.slot+'_'+i,options)));
    if(parts.some(p=>p===null))throw Error('Incomplete saved draft');
    const value=parts.join('');
    if(!bounded(value,4000))throw Error('Invalid saved draft');
    return value;
  });
}
async function clearDraft(key:string){
  // Remove legacy first; then manifest, then both slots (including orphan chunks).
      await deleteSecureRecord(key);
  await SecureStore.deleteItemAsync(key+'_manifest',options);
  for(const slot of ['a','b'])for(let i=0;i<9;i++)await SecureStore.deleteItemAsync(key+'_'+slot+'_'+i,options);
}
export function clearHeadlessDraft(scope:string){const key=draftKey(scope);return serial(key,()=>clearDraft(key));}
