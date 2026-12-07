import {nativePushConfig,nativeToken,sendFcm,sendApns} from './native-push.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export function pushConfig(env=process.env,{registrationOnly=false}={}){
 if(env.TOMNY_PUSH_ENABLED!=='true')return null;
  const native=nativePushConfig(env,{registrationOnly}),access=registrationOnly?Boolean(env.TOMNY_EXPO_PUSH_ENABLED==='true'||env.TOMNY_EXPO_PUSH_ACCESS_TOKEN):env.TOMNY_EXPO_PUSH_ACCESS_TOKEN||null;
 if(!access&&!native.fcm&&!native.apns)throw Error('Push provider configuration required');
 return {access,...native};
}
export function isPushToken(value){return typeof value==='string'&&/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(value);}
export async function pushRoute({path,method,owner,db,req,res,body,send,transaction,cfg}){
 const m=path.match(/^\/v1\/push\/devices\/([0-9a-f-]+)$/i);
 if(!m||!uuid.test(m[1]))return false;
 if(method==='GET'){
  const q=await db.query('SELECT 1 FROM hub_push_devices p JOIN hub_devices d ON d.id=p.device_id WHERE p.device_id=$1 AND p.owner_id=$2 AND d.owner_id=$2 AND d.revoked_at IS NULL',[m[1],owner]);
  send(res,200,{available:Boolean(cfg),enabled:Boolean(q.rowCount)});return true;
 }
 if(method==='DELETE'){
  await db.query('DELETE FROM hub_push_devices WHERE device_id=$1 AND owner_id=$2',[m[1],owner]);
  send(res,200,{ok:true});return true;
 }
 if(method!=='POST')return false;
 if(!cfg)fail(503,'Push service not configured');
 const i=await body(req),provider=i.provider??'expo';
 if(i.confirm!==true||!['expo','fcm','apns'].includes(provider)||!(provider==='expo'?isPushToken(i.token):nativeToken(provider,i.token)))fail(400,'Explicit notification consent required');
 if(!(provider==='expo'?cfg.access:cfg[provider]))fail(503,'Push provider not configured');
 await transaction(async c=>{
  const q=await c.query("SELECT id,platform FROM hub_devices WHERE id=$1 AND owner_id=$2 AND platform IN ('ios','android') AND revoked_at IS NULL FOR UPDATE",[m[1],owner]);
  if(!q.rowCount)fail(404,'Mobile device not found');
  if((provider==='fcm'&&q.rows[0].platform!=='android')||(provider==='apns'&&q.rows[0].platform!=='ios'))fail(400,'Push provider does not match platform');
  try{await c.query('INSERT INTO hub_push_devices(device_id,owner_id,push_token,provider) VALUES($1,$2,$3,$4) ON CONFLICT(device_id) DO UPDATE SET push_token=excluded.push_token,provider=excluded.provider,enabled_at=CASE WHEN hub_push_devices.push_token=excluded.push_token AND hub_push_devices.provider=excluded.provider THEN hub_push_devices.enabled_at ELSE now() END WHERE hub_push_devices.owner_id=excluded.owner_id',[m[1],owner,i.token,provider]);}
  catch(e){if(e.code==='23505')fail(409,'Push token already registered');throw e;}
 });
 send(res,200,{ok:true});return true;
}
export async function sendPush(cfg,token,request=fetch,{provider='expo',platform,identity,apnsRequest}={}){
 if(provider==='fcm')return cfg.fcm&&nativeToken(provider,token)?sendFcm(cfg.fcm,token,request,identity):'rejected';
 if(provider==='apns')return cfg.apns&&nativeToken(provider,token)?sendApns(cfg.apns,token,apnsRequest):'rejected';
 if(provider!=='expo'||typeof cfg.access!=='string'||!cfg.access||!isPushToken(token))return 'rejected';
 const r=await request('https://exp.host/--/api/v2/push/send',{method:'POST',headers:{authorization:'Bearer '+cfg.access,'content-type':'application/json',accept:'application/json'},body:JSON.stringify({to:token,title:'Tomny Cloud',body:'You have a new Cloud notification.',sound:'default',...(platform==='android'?{channelId:'tomny-cloud'}:{})}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)return 'uncertain';
 const data=await r.json();
 if(data.data?.status==='ok')return 'submitted';
 if(data.data?.status==='error')return 'rejected';
 return 'uncertain';
}
export async function tickPush({transaction,cfg,request=fetch,jobId=null}){
 return (await deliverPush({transaction,cfg,request,jobId,limit:1}))>0;
}
// Event worker uses the completed job only; no background scheduler or polling.
export async function deliverJobPush({transaction,cfg,request=fetch,jobId}){
 if(!uuid.test(jobId??''))throw Error('Invalid push job');
 return deliverPush({transaction,cfg,request,jobId,limit:10});
}
async function deliverPush({transaction,cfg,request,jobId,limit}){
  if(!cfg)return 0;
 const rows=await transaction(async c=>{
  const q=await c.query("SELECT n.id AS notification_id,p.device_id,p.push_token,p.provider,d.platform FROM hub_notifications n JOIN hub_push_devices p ON p.owner_id=n.owner_id AND p.enabled_at<=n.created_at JOIN hub_devices d ON d.id=p.device_id AND d.owner_id=p.owner_id AND d.revoked_at IS NULL WHERE ($1::uuid IS NULL OR n.job_id=$1) AND n.read_at IS NULL AND n.created_at>now()-interval '1 day' AND NOT EXISTS(SELECT 1 FROM hub_push_deliveries x WHERE x.notification_id=n.id AND x.device_id=p.device_id) ORDER BY n.created_at,p.device_id LIMIT $2",[jobId,limit]);
    const claimed=[];
  for(const e of q.rows.slice(0,limit)){
   const claim=await c.query("INSERT INTO hub_push_deliveries(notification_id,device_id,state) VALUES($1,$2,'claimed') ON CONFLICT DO NOTHING RETURNING notification_id",[e.notification_id,e.device_id]);
   if(claim.rowCount)claimed.push(e);
  }
  return claimed;
 });
  // One bounded attempt per claimed device, even on an uncertain outcome.
 const outcomes=await Promise.all(rows.map(async row=>{
  let state='uncertain';
  try{state=await sendPush(cfg,row.push_token,request,{provider:row.provider??'expo',platform:row.platform});}catch{}
  return {row,state};
 }));
 if(outcomes.length)await transaction(async c=>{for(const {row,state} of outcomes)await c.query('UPDATE hub_push_deliveries SET state=$3 WHERE notification_id=$1 AND device_id=$2',[row.notification_id,row.device_id,state]);});
 return outcomes.length;
}
