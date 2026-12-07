// Account-authenticated admission and a distinct, narrowly scoped desktop execution lease.
// No device enrollment bearer is accepted on these routes. Disabled by default.
import {createHash,randomUUID} from 'node:crypto';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const scoped=/^tnj1_[A-Za-z0-9_-]{43}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const goodId=x=>typeof x==='string'&&uuid.test(x);
const keys=(v,allowed)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>allowed.includes(k));
const projection='id,channel_id,request_id,conversation_id,prompt,state,result,created_at,started_at,finished_at';
const terminal=new Set(['completed','denied','uncertain','cancelled']);
export const localAgentEnabled=(env=process.env)=>env.TOMNY_LOCAL_AGENT_CHANNEL_ENABLED==='true';
export function localAgentInput(v){
 if(!keys(v,['channelId','requestId','conversationId','prompt'])||![v.channelId,v.requestId,v.conversationId].every(goodId)||typeof v.prompt!=='string'||!v.prompt.trim()||v.prompt.length>4000)fail(400,'Invalid Local Agent request');
 return {...v,prompt:v.prompt.trim()};
}
async function audit(c,owner,channel,job,event){
 await c.query('INSERT INTO hub_local_agent_audit(id,owner_id,channel_id,job_id,event) VALUES($1,$2,$3,$4,$5)',[randomUUID(),owner,channel,job,event]);
}
async function disable(c,row){
 await c.query('UPDATE hub_local_agent_channels SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1',[row.id]);
 const q=await c.query("UPDATE hub_local_agent_jobs SET state=CASE WHEN state='running' THEN 'uncertain' ELSE 'cancelled' END,finished_at=now() WHERE channel_id=$1 AND state IN ('queued','running') RETURNING id,state",[row.id]);
 for(const j of q.rows)await audit(c,row.owner_id,row.id,j.id,j.state);
 await audit(c,row.owner_id,row.id,null,'disabled');
}
export async function localAgentAccountRoute({path,method,owner,db,req,res,body,send,transaction,enabled=false}){
 if(!path.startsWith('/v1/local-agent/'))return false;
 if(!enabled)fail(503,'Local Agent channel disabled');
       // Web v1: bounded, owner-scoped lifecycle metadata, including revoked devices.
    // No audit-table read, credential hash or session ID; timestamps are authoritative.
  if(path==='/v1/local-agent/permission-history'&&method==='GET'){
   const q=await db.query("SELECT c.id,c.device_id,d.name,c.created_at,c.expires_at,c.revoked_at,d.revoked_at AS device_revoked_at FROM hub_local_agent_channels c JOIN hub_devices d ON d.id=c.device_id AND d.owner_id=c.owner_id WHERE c.owner_id=$1 ORDER BY GREATEST(c.created_at,c.revoked_at,d.revoked_at,CASE WHEN c.expires_at<=now() THEN c.expires_at END) DESC,c.id DESC LIMIT 100",[owner]);
   send(res,200,{items:q.rows.map(r=>({id:r.id,device_id:r.device_id,name:r.name,created_at:r.created_at,expires_at:r.expires_at,revoked_at:r.revoked_at,device_revoked_at:r.device_revoked_at}))});return true;
  }
  if(path==='/v1/local-agent/channels'&&method==='GET'){
  const q=await db.query("SELECT c.id,c.device_id,c.expires_at,d.name FROM hub_local_agent_channels c JOIN hub_devices d ON d.id=c.device_id AND d.owner_id=c.owner_id WHERE c.owner_id=$1 AND c.revoked_at IS NULL AND c.expires_at>now() AND d.revoked_at IS NULL ORDER BY c.created_at DESC LIMIT 20",[owner]);
  send(res,200,{items:q.rows});return true;
 }
 if(path==='/v1/local-agent/channels'&&method==='POST'){
  const v=await body(req);
  // Only a separately generated scoped credential; hash is provided by Desktop, never returned here.
  if(!keys(v,['deviceId','sessionId','credentialHash'])||!goodId(v.deviceId)||!goodId(v.sessionId)||typeof v.credentialHash!=='string'||!(/^[a-f0-9]{64}$/).test(v.credentialHash))fail(400,'Invalid channel enrollment');
  const row=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[v.deviceId]);
   const d=await c.query("SELECT id FROM hub_devices WHERE id=$1 AND owner_id=$2 AND platform='desktop' AND revoked_at IS NULL",[v.deviceId,owner]);
   if(!d.rowCount)fail(404,'Desktop not found');
   const old=await c.query('SELECT id,owner_id,expires_at<=now() AS expired FROM hub_local_agent_channels WHERE device_id=$1 AND revoked_at IS NULL FOR UPDATE',[v.deviceId]);
   // Do not let an account-side enrollment replace an active Desktop lease.
   if(old.rowCount){if(!old.rows[0].expired)fail(409,'Disable the previous channel first');await disable(c,old.rows[0]);}
   const q=await c.query("INSERT INTO hub_local_agent_channels(id,owner_id,device_id,session_id,credential_hash,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '24 hours') RETURNING id,device_id,session_id,expires_at",[randomUUID(),owner,v.deviceId,v.sessionId,v.credentialHash]);
   await audit(c,owner,q.rows[0].id,null,'enabled');return q.rows[0];
  });
  send(res,201,row);return true;
 }
 const revoke=path.match(/^\/v1\/local-agent\/channels\/([a-f0-9-]+)\/disable$/i);
 if(revoke&&method==='POST'&&goodId(revoke[1])){
  await transaction(async c=>{const q=await c.query('SELECT id,owner_id,revoked_at FROM hub_local_agent_channels WHERE id=$1 AND owner_id=$2 FOR UPDATE',[revoke[1],owner]);if(!q.rowCount)fail(404,'Channel not found');if(!q.rows[0].revoked_at)await disable(c,q.rows[0]);});
  send(res,200,{ok:true});return true;
 }
 if(path==='/v1/local-agent/jobs'&&method==='POST'){
  const v=localAgentInput(await body(req));
  const row=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
   const old=await c.query('SELECT '+projection+' FROM hub_local_agent_jobs WHERE owner_id=$1 AND request_id=$2',[owner,v.requestId]);
   if(old.rowCount){const j=old.rows[0];if(j.channel_id!==v.channelId||j.conversation_id!==v.conversationId||j.prompt!==v.prompt)fail(409,'Request ID conflict');return j;}
   const ch=await c.query("SELECT c.id FROM hub_local_agent_channels c JOIN hub_devices d ON d.id=c.device_id AND d.owner_id=c.owner_id WHERE c.id=$1 AND c.owner_id=$2 AND c.revoked_at IS NULL AND c.expires_at>now() AND d.revoked_at IS NULL FOR UPDATE OF c",[v.channelId,owner]);
   if(!ch.rowCount)fail(404,'Active Desktop Agent channel not found');
   const n=await c.query("SELECT count(*)::int n FROM hub_local_agent_jobs WHERE channel_id=$1 AND state IN ('queued','running')",[v.channelId]);if(n.rows[0].n)fail(409,'Local Agent busy');
   const total=await c.query('SELECT count(*)::int n FROM hub_local_agent_jobs WHERE owner_id=$1',[owner]);if(total.rows[0].n>=1000)fail(409,'Local task limit reached');
   const q=await c.query("INSERT INTO hub_local_agent_jobs(id,owner_id,channel_id,request_id,conversation_id,prompt,state) VALUES($1,$2,$3,$4,$5,$6,'queued') RETURNING "+projection,[randomUUID(),owner,v.channelId,v.requestId,v.conversationId,v.prompt]);
   await audit(c,owner,v.channelId,q.rows[0].id,'queued');return q.rows[0];
  });
  send(res,202,row);return true;
 }
 const history=path.match(/^\/v1\/local-agent\/jobs\/([a-f0-9-]+)$/i);
 if(history&&method==='GET'&&goodId(history[1])){
  const q=await db.query('SELECT '+projection+' FROM hub_local_agent_jobs WHERE owner_id=$1 AND conversation_id=$2 ORDER BY created_at DESC LIMIT 100',[owner,history[1]]);
  send(res,200,{items:q.rows});return true;
 }
 fail(404,'Not found');
}
export async function localAgentDeviceRoute({path,method,credential,req,res,body,send,transaction,enabled=false}){
 if(!path.startsWith('/v1/local-agent-channel/'))return false;
 if(!enabled)fail(503,'Local Agent channel disabled');
 const m=path.match(/^\/v1\/local-agent-channel\/([a-f0-9-]+)\/(claim|finish|disable)$/i);
 if(!m||!goodId(m[1])||method!=='POST')fail(404,'Not found');
 if(typeof credential!=='string'||!scoped.test(credential))fail(401,'Unauthorized');
 const v=await body(req);
 const value=await transaction(async c=>{
  const q=await c.query("SELECT c.id,c.owner_id,c.device_id,c.session_id FROM hub_local_agent_channels c JOIN hub_devices d ON d.id=c.device_id AND d.owner_id=c.owner_id WHERE c.id=$1 AND c.credential_hash=$2 AND c.revoked_at IS NULL AND c.expires_at>now() AND d.revoked_at IS NULL FOR UPDATE OF c",[m[1],hash(credential)]);
  if(!q.rowCount)fail(401,'Unauthorized');
  const ch=q.rows[0];
  if(!keys(v,m[2]==='finish'?['sessionId','jobId','requestId','state','result']:['sessionId'])||v.sessionId!==ch.session_id)fail(403,'Agent session mismatch');
  if(m[2]==='disable'){await disable(c,ch);return {ok:true};}
  if(m[2]==='claim'){
   // Expired running work is uncertain, not requeued. A fresh task requires a new user request.
   const stale=await c.query("UPDATE hub_local_agent_jobs SET state='uncertain',finished_at=now() WHERE channel_id=$1 AND state='running' AND started_at<now()-interval '5 minutes' RETURNING id",[ch.id]);
   for(const j of stale.rows)await audit(c,ch.owner_id,ch.id,j.id,'uncertain');
   const current=await c.query("SELECT id FROM hub_local_agent_jobs WHERE channel_id=$1 AND state='running' LIMIT 1",[ch.id]);
   if(current.rowCount)return {job:null};
   const next=await c.query("SELECT id FROM hub_local_agent_jobs WHERE channel_id=$1 AND state='queued' ORDER BY created_at LIMIT 1 FOR UPDATE",[ch.id]);
   if(!next.rowCount)return {job:null};
   const job=await c.query("UPDATE hub_local_agent_jobs SET state='running',started_at=now() WHERE id=$1 AND state='queued' RETURNING "+projection,[next.rows[0].id]);
   if(!job.rowCount)return {job:null};
   await audit(c,ch.owner_id,ch.id,job.rows[0].id,'claimed');
   return {job:{...job.rows[0],owner_id:ch.owner_id,session_id:ch.session_id}};
  }
  if(!goodId(v.jobId)||!goodId(v.requestId)||!['completed','denied','uncertain'].includes(v.state)||(v.state==='completed'?(typeof v.result!=='string'||!v.result.trim()||v.result.length>16000):v.result!==null))fail(400,'Invalid receipt');
  const job=await c.query('SELECT state,result FROM hub_local_agent_jobs WHERE id=$1 AND channel_id=$2 AND owner_id=$3 AND request_id=$4 FOR UPDATE',[v.jobId,ch.id,ch.owner_id,v.requestId]);
  if(!job.rowCount)fail(404,'Job not found');
  const old=job.rows[0];
  if(terminal.has(old.state)){if(old.state===v.state&&old.result===v.result)return {ok:true,state:old.state};fail(409,'Terminal receipt conflict');}
  if(old.state!=='running')fail(409,'Job not claimed');
  await c.query('UPDATE hub_local_agent_jobs SET state=$2,result=$3,finished_at=now() WHERE id=$1',[v.jobId,v.state,v.result]);
  await audit(c,ch.owner_id,ch.id,v.jobId,v.state);return {ok:true,state:v.state};
 });
 send(res,200,value);return true;
}
