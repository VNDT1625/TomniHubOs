import axios from 'axios';
import * as SecureStore from 'expo-secure-store';
function origin(value: string | undefined): string {
  if (!value) throw new Error('Hub Cloud is not configured for this build.');
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('HTTPS origin required.');
  return u.origin;
}
const cloud = () => origin(process.env.EXPO_PUBLIC_TOMNY_HUB_URL);
const auth = () => origin(process.env.EXPO_PUBLIC_TOMNY_SUPABASE_URL);
const key = () => {
  const k = process.env.EXPO_PUBLIC_TOMNY_SUPABASE_ANON_KEY;
  if (!k) throw new Error('Account service is not configured.');
  return k;
};
export type HubDevice = { id: string; name: string; platform: string; status: string; lastSeenAt: string | null; endpoint: string | null };
export type HubServices = { store: string | null; distribution: string | null; managedEndpoints: boolean; managedCompute: boolean };
export type CloudJobKind = 'reminder'|'text'|'headless';
export type CloudJob = {id:string;kind:CloudJobKind;prompt:string;state:string;dueAt:string;result:string|null;usage?:{elapsedMs:number|null;inputTokens:number|null;outputTokens:number|null}};
export type HeadlessIdentity = {requestId:string;conversationId:string};
export type PendingHeadless = {identity:HeadlessIdentity;prompt:string};
export type CloudNotice = {id:string;message:string;created_at:string;read_at:string|null};
export type CloudNote = {id:string;kind:string;revision:number;content:string};
async function privateCloud(session:string,path:string,method:'GET'|'POST'|'PUT'|'DELETE'='GET',data?:unknown){
  const response=await axios.request({url:cloud()+path,method,data,headers:{Authorization:'Bearer '+session},timeout:15000});
  return response.data;
}
export async function hubCloudJobs(session:string):Promise<CloudJob[]>{
  const data=await privateCloud(session,'/v1/cloud-jobs');if(!Array.isArray(data.items))throw Error('Invalid jobs');return data.items;
}
export async function hubCloudModels(session:string):Promise<{id:string}[]>{
  const data=await privateCloud(session,'/v1/intelligence/models');if(!Array.isArray(data.items))throw Error('Invalid models');return data.items;
}
const cloudUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function hubRequestId(session:string):Promise<string>{
  const {id}=await privateCloud(session,'/v1/cloud-jobs/request-id');
  if(typeof id!=='string'||!cloudUuid.test(id))throw Error('Invalid request ID');return id;
}
export async function hubHeadlessStatus(session:string):Promise<boolean>{
  const result=await privateCloud(session,'/v1/headless/status');return result.configured===true&&result.mode==='text-only';
}
export async function hubNewHeadlessIdentity(session:string,conversationId?:string):Promise<HeadlessIdentity>{
  if(conversationId!==undefined&&!cloudUuid.test(conversationId))throw Error('Invalid conversation ID');
  return {requestId:await hubRequestId(session),conversationId:conversationId??await hubRequestId(session)};
}
export async function hubSubmitJob(session:string,kind:CloudJobKind,prompt:string,dueAt?:string,context?:HubContextRef[],identity?:HeadlessIdentity):Promise<CloudJob>{
  if(!prompt.trim()||prompt.length>4000)throw Error('Invalid prompt');
  if(kind==='headless'){
    if(!identity||!cloudUuid.test(identity.requestId)||!cloudUuid.test(identity.conversationId)||context?.length||dueAt!==undefined)throw Error('Headless requires stable request/conversation IDs and explicit draft text only.');
    return privateCloud(session,'/v1/cloud-jobs','POST',{...identity,kind,prompt:prompt.trim(),confirmEgress:true});
  }
  if(identity)throw Error('Headless identity is not valid for this job kind');
  const id=await hubRequestId(session);
  return privateCloud(session,'/v1/cloud-jobs','POST',{requestId:id,kind,prompt,confirmEgress:kind==='text',...(context?.length?{context}:{}),...(dueAt?{dueAt}:{})});
}
function validPending(value:unknown):value is PendingHeadless{
  if(!value||typeof value!=='object')return false;
  const p=value as PendingHeadless;return !!p.identity&&cloudUuid.test(p.identity.requestId)&&cloudUuid.test(p.identity.conversationId)&&typeof p.prompt==='string'&&p.prompt.trim()===p.prompt&&p.prompt.length>0&&p.prompt.length<=4000;
}
async function pendingKey(session:string){return (await storageKey(session))+'_headless_'+auth().replace(/[^a-zA-Z0-9.-]/g,'_');}
async function readPending(key:string):Promise<PendingHeadless|null>{
  const raw=await SecureStore.getItemAsync(key);if(raw===null)return null;
  const value=JSON.parse(raw);if(!validPending(value))throw Error('Stored Cloud request is invalid. Resolve it before submitting another.');return value;
}
function samePending(a:PendingHeadless,b:PendingHeadless){return a.identity.requestId===b.identity.requestId&&a.identity.conversationId===b.identity.conversationId&&a.prompt===b.prompt;}
export async function hubReadPendingHeadless(session:string){return readPending(await pendingKey(session));}
// Write before sending, then clear only after a valid server receipt. Never overwrite an uncertain request.
const pendingFlights=new Map<string,{pending:PendingHeadless;promise:Promise<CloudJob>}>();
export async function hubSubmitPersistentHeadless(session:string,pending:PendingHeadless):Promise<CloudJob>{
  if(!validPending(pending))throw Error('Invalid pending Cloud request');
  const key=await pendingKey(session);
  const active=pendingFlights.get(key);
  if(active){if(!samePending(active.pending,pending))throw Error('Resolve existing pending Cloud request first.');return active.promise;}
  const promise=submitPending(session,key,pending);
  pendingFlights.set(key,{pending,promise});
  try{return await promise;}finally{if(pendingFlights.get(key)?.promise===promise)pendingFlights.delete(key);}
}
async function submitPending(session:string,key:string,pending:PendingHeadless):Promise<CloudJob>{
  const old=await readPending(key);
  if(old&&!samePending(old,pending))throw Error('Resolve existing pending Cloud request first.');
  if(!old){await SecureStore.setItemAsync(key,JSON.stringify(pending));const stored=await readPending(key);if(!stored||!samePending(stored,pending))throw Error('Pending Cloud request was not saved.');}
  const job=await hubSubmitJob(session,'headless',pending.prompt,undefined,undefined,pending.identity);
  if(!job||!cloudUuid.test(job.id)||job.kind!=='headless')throw Error('Invalid task receipt; retry the same request.');
  const current=await readPending(key);if(current&&samePending(current,pending))await SecureStore.deleteItemAsync(key);
  return job;
}
export async function hubHeadlessJobs(session:string,conversationId:string):Promise<CloudJob[]>{
  if(!cloudUuid.test(conversationId))throw Error('Invalid conversation ID');
  const data=await privateCloud(session,'/v1/headless/jobs/'+conversationId);if(!Array.isArray(data.items))throw Error('Invalid headless jobs');return data.items;
}
export async function hubNotices(session:string):Promise<CloudNotice[]>{
  const data=await privateCloud(session,'/v1/notifications');if(!Array.isArray(data.items))throw Error('Invalid notices');return data.items;
}
export async function hubReadNotices(session:string){await privateCloud(session,'/v1/notifications/read-all','POST',{});}
export async function hubNotes(session:string):Promise<CloudNote[]>{
  const data=await privateCloud(session,'/v1/workspace/records');if(!Array.isArray(data.items))throw Error('Invalid notes');return data.items.filter((v:CloudNote)=>v.kind==='note');
}
export async function hubSaveNote(session:string,content:string){
  const {id}=await privateCloud(session,'/v1/cloud-jobs/request-id');
  await privateCloud(session,'/v1/workspace/records','PUT',{kind:'note',id,revision:0,content});
}
export type CloudSchedule = {id:string;message:string;interval_minutes:number;next_at:string;enabled:boolean};
export type CloudRecordKind = 'note'|'memory'|'knowledge'|'chat'|'settings'|'harness'|'skill';
export async function hubSchedules(session:string):Promise<CloudSchedule[]>{
  const data=await privateCloud(session,'/v1/schedules');if(!Array.isArray(data.items))throw Error('Invalid schedules');return data.items;
}
export async function hubCreateSchedule(session:string,message:string,intervalMinutes:number,nextAt:string){
  await privateCloud(session,'/v1/schedules','POST',{message,intervalMinutes,nextAt});
}
export async function hubDeleteSchedule(session:string,id:string){
  if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Invalid schedule');
  await privateCloud(session,'/v1/schedules/'+id,'DELETE');
}
export async function hubRecords(session:string,kind:CloudRecordKind):Promise<CloudNote[]>{
    const data=await hubSnapshot(session,kind);
  return (data.items||[]).filter(v=>v.kind===kind);
}
export async function hubSaveRecord(session:string,kind:CloudRecordKind,content:string){
  const {id}=await privateCloud(session,'/v1/cloud-jobs/request-id');
  await privateCloud(session,'/v1/workspace/records','PUT',{kind,id,revision:0,content});
}
export type DeviceAssignment = {id:string;title:string;device_id:string;state:string;result?:string|null};
export async function hubAssignments(session:string):Promise<DeviceAssignment[]>{
  const data=await privateCloud(session,'/v1/device-assignments');if(!Array.isArray(data.items))throw Error('Invalid assignments');return data.items;
}
export async function hubAssignDesktop(session:string,deviceId:string,title:string){
  const {id}=await privateCloud(session,'/v1/cloud-jobs/request-id');
  await privateCloud(session,'/v1/device-assignments','POST',{requestId:id,deviceId,title});
}
export async function hubCancelAssignment(session:string,id:string){
  if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Invalid assignment');
  await privateCloud(session,'/v1/device-assignments/'+id+'/cancel','POST',{});
}
export async function hubSnapshot(session:string,kind:CloudRecordKind,known?:string):Promise<{version:string;unchanged:boolean;items?:CloudNote[]}>{
  const data=await privateCloud(session,'/v1/workspace/snapshot?kind='+encodeURIComponent(kind)+(known?'&known='+encodeURIComponent(known):''));
  if(data.kind!==kind||typeof data.unchanged!=='boolean'||!(/^[a-f0-9]{64}$/).test(data.version)||(!data.unchanged&&(!Array.isArray(data.items)||data.items.length>500)))throw Error('Invalid snapshot');
  return data;
}
export type HubObject = {id:string;name:string;size:number;state:'pending'|'ready';sha256:string};
export type HubGithubConnector = {provider:'github';available:boolean;connected:boolean;login:string|null};
export type HubGithubRepo = {name:string;private:boolean;language:string|null;url:string};
export function hubWebCenter(center:'cloud-files'|'connectors'){return cloud()+'/#'+center;}
export async function hubObjects(session:string):Promise<HubObject[]>{
  const data=await privateCloud(session,'/v1/workspace/objects');
  if(!Array.isArray(data.items))throw Error('Invalid storage response');return data.items;
}
export async function hubDeleteObject(session:string,id:string){
  if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Invalid object');
  await privateCloud(session,'/v1/workspace/objects/'+id,'DELETE');
}
export async function hubGithubConnector(session:string):Promise<HubGithubConnector>{
  const data=await privateCloud(session,'/v1/connectors');
  const item=Array.isArray(data.items)&&data.items.find((i:HubGithubConnector)=>i.provider==='github');
  if(!item)throw Error('Connector unavailable');return item;
}
export async function hubGithubRepos(session:string):Promise<HubGithubRepo[]>{
  const data=await privateCloud(session,'/v1/connectors/github/repos');
  if(!Array.isArray(data.items))throw Error('Invalid repository response');return data.items;
}
export async function hubGithubDisconnect(session:string){
  await privateCloud(session,'/v1/connectors/github','DELETE');
}
export async function hubPushStatus(session:string,deviceId:string):Promise<{available:boolean;enabled:boolean}>{
    const status=await privateCloud(session,'/v1/push/devices/'+encodeURIComponent(deviceId));
  if(!status||typeof status.available!=='boolean'||typeof status.enabled!=='boolean')throw Error('Invalid push status');
  return {available:status.available,enabled:status.enabled};
}
export async function hubEnablePush(session:string,deviceId:string,token:string){
  await privateCloud(session,'/v1/push/devices/'+encodeURIComponent(deviceId),'POST',{token,confirm:true});
}
export async function hubDisablePush(session:string,deviceId:string){
  await privateCloud(session,'/v1/push/devices/'+encodeURIComponent(deviceId),'DELETE');
}
export type HubContextRef={kind:'note'|'knowledge'|'memory';id:string;revision:number};
export type HubWorkflow={id:string;title:string;state:string;model:string};
export type HubWorkflowStep={step_key:string;state:string;result:string|null};
export async function hubWorkflows(session:string):Promise<{items:HubWorkflow[];enabled:boolean}>{
 const data=await privateCloud(session,'/v1/workflows');if(!Array.isArray(data.items))throw Error('Invalid workflows');return data;
}
export async function hubWorkflowDetail(session:string,id:string):Promise<{steps:HubWorkflowStep[]}>{
 if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Invalid workflow');
 const data=await privateCloud(session,'/v1/workflows/'+id);if(!Array.isArray(data.steps))throw Error('Invalid steps');return data;
}
export async function hubCreateWorkflow(session:string,title:string,first:string,second:string,third:string){
 const {id}=await privateCloud(session,'/v1/cloud-jobs/request-id');
 const steps=[{key:'first',prompt:first,dependsOn:[] as string[]},{key:'second',prompt:second,dependsOn:[] as string[]},{key:'summary',prompt:third,dependsOn:['first','second']}];
 await privateCloud(session,'/v1/workflows','POST',{requestId:id,title,steps,confirmEgress:true});
}
export async function hubCancelWorkflow(session:string,id:string){
 if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Invalid workflow');await privateCloud(session,'/v1/workflows/'+id+'/cancel','POST',{});
}
export type HubRelease = {id:string;name:string;version:string;channel:string;platform:string;url:string};
export type HubCatalogItem = {package_id:string;version:string;artifact_digest:string};
export async function hubReleaseCatalog():Promise<HubRelease[]>{
  const {data}=await axios.get(cloud()+'/v1/distribution/releases',{params:{kind:'mobile',platform:'ios'},timeout:15000});
  if(!Array.isArray(data.items))throw new Error('Invalid release catalog');
  return data.items.filter((e:HubRelease)=>e.platform==='ios'&&typeof e.id==='string'&&typeof e.name==='string'&&typeof e.version==='string'&&typeof e.url==='string');
}
export async function hubStoreCatalog(session:string):Promise<HubCatalogItem[]>{
  const {data}=await axios.get(cloud()+'/v1/store/catalog',{headers:{Authorization:'Bearer '+session},timeout:15000});
  if(!Array.isArray(data.items))throw new Error('Invalid Store catalog');
  return data.items.filter((e:HubCatalogItem)=>typeof e.package_id==='string'&&typeof e.version==='string'&&typeof e.artifact_digest==='string');
}
export type HubSession = {accessToken:string;expiresAt:number};
export class HubConnectionError extends Error {
  constructor(){super('Cloud connection unavailable');this.name='HubConnectionError';}
}
export function hubIsConnectionError(e:unknown){
  return e instanceof HubConnectionError||(axios.isAxiosError(e)&&!e.response);
}
export function hubIsUnauthorized(e:unknown){
  return axios.isAxiosError(e)&&e.response?.status===401;
}
export class HubSessionExpired extends Error {
  constructor(){super('Session expired; please sign in again');this.name='HubSessionExpired';}
}
// Preflight every authenticated action; refresh once on 401, but replay only when
// explicitly declared safe (read or a stable idempotent request).
export async function hubWithSession<T>(current:HubSession,refresh:()=>Promise<HubSession|null>,update:(next:HubSession|null)=>void,run:(access:string)=>Promise<T>,retrySafe=false):Promise<T>{
  let next=current;
  async function renew(){
    const fresh=await refresh();update(fresh);
    if(!fresh)throw new HubSessionExpired();
    next=fresh;
  }
  if(hubSessionNeedsRefresh(next))await renew();
  try{return await run(next.accessToken);}
  catch(e){
    if(!hubIsUnauthorized(e))throw e;
    await renew();
    if(!retrySafe)throw Error('Session restored; retry the action explicitly.');
    return run(next.accessToken);
  }
}
const sessionOptions = {keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
function sessionKey(){
  // Exact origin pair, encoded without lossy replacement; never mix environments.
  const scope=auth()+'|'+cloud();
  return 'tomny_hub_session_v1_'+Array.from(scope,c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
}
let authQueue:Promise<unknown>=Promise.resolve();
function serialAuth<T>(fn:()=>Promise<T>):Promise<T>{
  const result=authQueue.then(fn,fn);authQueue=result.catch(()=>{});return result;
}
async function saveSession(data:unknown,slot:string):Promise<HubSession>{
  const d=data as {access_token?:unknown;refresh_token?:unknown;expires_in?:unknown}|null;
  if(!d||typeof d.access_token!=='string'||!d.access_token||typeof d.refresh_token!=='string'||!d.refresh_token||
     typeof d.expires_in!=='number'||!Number.isFinite(d.expires_in)||d.expires_in<=0)throw Error('Invalid account response');
  // Only the rotating refresh credential is persisted, inside OS-protected storage.
  await SecureStore.setItemAsync(slot,d.refresh_token,sessionOptions);
  return {accessToken:d.access_token,expiresAt:Date.now()+d.expires_in*1000};
}
async function authToken(grant:'password'|'refresh_token',body:object){
  try{return (await axios.post(auth()+'/auth/v1/token?grant_type='+grant,body,{headers:{apikey:key()},timeout:15000})).data;}
  catch(e){
    if(grant==='refresh_token'&&axios.isAxiosError(e)){
      const code=e.response?.data?.error_code??e.response?.data?.error;
      if(e.response?.status===401||['invalid_grant','refresh_token_not_found','refresh_token_already_used','session_not_found','session_expired'].includes(code))return null;
    }
        if(axios.isAxiosError(e)&&!e.response)throw new HubConnectionError();
    throw Error('Account service unavailable or credentials rejected.');
  }
}
export function hubLogin(email:string,password:string):Promise<HubSession>{
  return serialAuth(async()=>{
    const data=await authToken('password',{email,password});
    // Never expose the previous owner's offline view after an account switch.
    await SecureStore.deleteItemAsync(sessionKey()+'_offline_owner',sessionOptions);
    return saveSession(data,sessionKey());
  });
}
export function hubRestoreSession():Promise<HubSession|null>{
  return serialAuth(async()=>{
    const slot=sessionKey(),refresh=await SecureStore.getItemAsync(slot,sessionOptions);
    if(!refresh)return null;
    const data=await authToken('refresh_token',{refresh_token:refresh});
    if(data===null){await SecureStore.deleteItemAsync(slot+'_offline_owner',sessionOptions);await SecureStore.deleteItemAsync(slot,sessionOptions);return null;}
    return saveSession(data,slot);
  });
}
export function hubSignOut(accessToken:string):Promise<boolean>{
  return serialAuth(async()=>{
        await SecureStore.deleteItemAsync(sessionKey()+'_offline_owner',sessionOptions);
    await SecureStore.deleteItemAsync(sessionKey(),sessionOptions);
    if(!accessToken)return false;
    try{
      await axios.post(auth()+'/auth/v1/logout?scope=local',{}, {headers:{apikey:key(),Authorization:'Bearer '+accessToken},timeout:15000});
      return true;
    }catch{return false;}
  });
}
export function hubSessionNeedsRefresh(session:HubSession,now=Date.now()){
  return session.expiresAt-now<=120000;
}
export async function hubDevices(session: string): Promise<HubDevice[]> {
  const {data} = await axios.get(cloud()+'/v1/agent-connect/devices',{headers:{Authorization:'Bearer '+session},timeout:15000});
  if (!Array.isArray(data.devices)) throw new Error('Invalid Hub response');
  return data.devices;
}
export async function hubServices(): Promise<HubServices> {
  const {data} = await axios.get(cloud()+'/v1/services',{timeout:15000});
  return data;
}
export async function revokeHubDevice(session: string,id: string) {
  await axios.delete(cloud()+'/v1/agent-connect/devices/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+session},timeout:15000});
}
export type LocalHubDevice = {id:string; credential:string};
async function storageKey(session:string) {
  const {data}=await axios.get(cloud()+'/v1/account',{headers:{Authorization:'Bearer '+session},timeout:15000});
  if(typeof data.id!=='string'||!cloudUuid.test(data.id))throw new Error('Invalid account');
  return 'tomny_hub_'+cloud().replace(/[^a-zA-Z0-9.-]/g,'_')+'_'+data.id;
}
// Derive only after authenticated account lookup. Scope offline data to both origins and owner.
export async function hubOfflineScope(session:string){
  const ownerKey=await storageKey(session);
    const scope=ownerKey+'_origins_'+Array.from(auth()+'|'+cloud(),c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  await SecureStore.setItemAsync(sessionKey()+'_offline_owner',scope,sessionOptions);
  return scope;
}
// Local view only, not an authenticated Cloud session. Requires the saved rotating credential.
export async function hubOfflineOwner():Promise<string|null>{
  const slot=sessionKey();
  if(!await SecureStore.getItemAsync(slot,sessionOptions))return null;
  const scope=await SecureStore.getItemAsync(slot+'_offline_owner',sessionOptions);
  const prefix='tomny_hub_'+cloud().replace(/[^a-zA-Z0-9.-]/g,'_')+'_';
  const suffix='_origins_'+Array.from(auth()+'|'+cloud(),c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  if(!scope||!scope.startsWith(prefix)||!scope.endsWith(suffix)||!cloudUuid.test(scope.slice(prefix.length,-suffix.length)))return null;
  return scope;
}
export type MobileDevicePlatform='ios'|'android';
async function deviceStorage(session:string,platform:MobileDevicePlatform){
  const base=await storageKey(session);
    return platform==='ios'?base:base+'_android';
}
export async function readLocalHubDevice(session:string,platform:MobileDevicePlatform='ios'):Promise<LocalHubDevice|null>{
  const raw=await SecureStore.getItemAsync(await deviceStorage(session,platform),sessionOptions);
  if(!raw)return null;
  const value=JSON.parse(raw);
  if(typeof value.id!=='string'||typeof value.credential!=='string')return null;
  return value;
}
export class AndroidEnrollmentUnavailable extends Error{
  constructor(){super('Cloud does not yet accept Android device enrollment.');this.name='AndroidEnrollmentUnavailable';}
}
export async function enrollLocalHubDevice(session:string,platform:MobileDevicePlatform='ios'):Promise<LocalHubDevice>{
  const storage=await deviceStorage(session,platform);
  if(await SecureStore.getItemAsync(storage,sessionOptions))throw new Error('Already enrolled');
  let data;
  try{({data}=await axios.post(cloud()+'/v1/agent-connect/devices',{name:platform==='android'?'Tomny Android':'Tomny iPhone',platform},{headers:{Authorization:'Bearer '+session},timeout:15000}));}
  catch(e){if(platform==='android'&&axios.isAxiosError(e)&&e.response?.status===400)throw new AndroidEnrollmentUnavailable();throw e;}
  const record={id:data.device.id,credential:data.credential};
  if(typeof record.id!=='string'||!cloudUuid.test(record.id)||typeof record.credential!=='string'||!record.credential||(data.device.platform!==undefined&&data.device.platform!==platform))throw new Error('Invalid enrollment response');
  try { await SecureStore.setItemAsync(storage,JSON.stringify(record),sessionOptions); }
  catch (e) { await revokeHubDevice(session,record.id).catch(()=>{}); throw e; }
  return record;
}
export async function clearLocalHubDevice(session:string,platform:MobileDevicePlatform='ios'){
  await SecureStore.deleteItemAsync(await deviceStorage(session,platform),sessionOptions);
}
export async function heartbeatHubDevice(device:LocalHubDevice){
  await axios.post(cloud()+'/v1/agent-connect/devices/'+encodeURIComponent(device.id)+'/heartbeat',{}, {headers:{Authorization:'Bearer '+device.credential},timeout:10000});
}
