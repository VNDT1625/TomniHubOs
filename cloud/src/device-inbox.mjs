import {createHash,randomUUID} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export function inboxInput(i){
 if(!uuid.test(i.deviceId||'')||!uuid.test(i.requestId||'')||typeof i.title!=='string'||!i.title.trim()||i.title.length>200)fail(400,'Invalid device assignment');
 return {deviceId:i.deviceId,requestId:i.requestId,title:i.title.trim()};
}
export function inboxDecision(state,action,result){
 if(state==='queued'&&['accept','decline'].includes(action))return {state:action==='accept'?'accepted':'declined',result:null};
 if(state==='accepted'&&action==='complete'&&typeof result==='string'&&result.trim()&&result.length<=4000)return {state:'completed',result:result.trim()};
 fail(409,'Invalid inbox transition');
}
export async function assignmentRoute({path,method,owner,db,req,res,body,send,transaction}){
 if(path==='/v1/device-assignments'&&method==='GET'){
  const q=await db.query("SELECT id,title,device_id,state,result,delivered_at,created_at FROM hub_tasks WHERE owner_id=$1 AND request_id IS NOT NULL ORDER BY created_at DESC LIMIT 100",[owner]);
  send(res,200,{items:q.rows});return true;
 }
 if(path==='/v1/device-assignments'&&method==='POST'){
  const i=inboxInput(await body(req));
  const row=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
   const old=await c.query('SELECT id,title,device_id,state,result FROM hub_tasks WHERE owner_id=$1 AND request_id=$2',[owner,i.requestId]);
   if(old.rowCount){const v=old.rows[0];if(v.title!==i.title||v.device_id!==i.deviceId)fail(409,'Request ID conflict');return v;}
   const d=await c.query("SELECT id FROM hub_devices WHERE owner_id=$1 AND id=$2 AND platform='desktop' AND revoked_at IS NULL FOR UPDATE",[owner,i.deviceId]);
   if(!d.rowCount)fail(404,'Desktop not found');
   const count=await c.query('SELECT count(*)::int AS n FROM hub_tasks WHERE owner_id=$1',[owner]);if(count.rows[0].n>=500)fail(409,'Task limit reached');
   const q=await c.query("INSERT INTO hub_tasks(id,owner_id,title,device_id,request_id,state) VALUES($1,$2,$3,$4,$5,'queued') RETURNING id,title,device_id,state,result",[randomUUID(),owner,i.title,i.deviceId,i.requestId]);
   return q.rows[0];
  });
  send(res,202,row);return true;
 }
 const m=path.match(/^\/v1\/device-assignments\/([0-9a-f-]+)\/cancel$/i);
 if(m&&method==='POST'&&uuid.test(m[1])){
  const q=await db.query("UPDATE hub_tasks SET state='cancelled',updated_at=now() WHERE id=$1 AND owner_id=$2 AND request_id IS NOT NULL AND state IN ('queued','accepted') RETURNING id",[m[1],owner]);
  if(!q.rowCount)fail(409,'Assignment cannot be cancelled');send(res,200,{ok:true});return true;
 }
 return false;
}
export async function deviceInboxRoute({path,method,credential,db,req,res,body,send,transaction}){
 const m=path.match(/^\/v1\/agent-connect\/devices\/([0-9a-f-]+)\/inbox(?:\/([0-9a-f-]+)\/(accept|decline|complete))?$/i);
 if(!m)return false;
 if(!uuid.test(m[1])||m[2]&&!uuid.test(m[2])||typeof credential!=='string'||!(/^[A-Za-z0-9_-]{43}$/).test(credential))fail(401,'Unauthorized');
 const hash=createHash('sha256').update(credential).digest('hex');
 const value=await transaction(async c=>{
  const d=await c.query("SELECT owner_id FROM hub_devices WHERE id=$1 AND credential_hash=$2 AND platform='desktop' AND revoked_at IS NULL FOR UPDATE",[m[1],hash]);
  if(!d.rowCount)fail(401,'Unauthorized');
  const owner=d.rows[0].owner_id;
  if(method==='GET'&&!m[2]){
   const q=await c.query("SELECT id,title,state,created_at FROM hub_tasks WHERE owner_id=$1 AND device_id=$2 AND request_id IS NOT NULL AND state IN ('queued','accepted') ORDER BY created_at LIMIT 50",[owner,m[1]]);
   return {items:q.rows};
  }
  if(method==='POST'&&m[2]){
   const i=await body(req);
   const q=await c.query('SELECT state,result FROM hub_tasks WHERE owner_id=$1 AND device_id=$2 AND id=$3 AND request_id IS NOT NULL FOR UPDATE',[owner,m[1],m[2]]);
   if(!q.rowCount)fail(404,'Assignment not found');
   const previous=q.rows[0];
   // Retry of the same terminal decision is safe.
   if((m[3]==='accept'&&previous.state==='accepted')||(m[3]==='decline'&&previous.state==='declined')||(m[3]==='complete'&&previous.state==='completed'&&typeof i.result==='string'&&previous.result===i.result.trim()))return {ok:true,state:previous.state};
   const v=inboxDecision(previous.state,m[3],i.result);
   await c.query('UPDATE hub_tasks SET state=$4,result=$5,delivered_at=COALESCE(delivered_at,now()),updated_at=now() WHERE owner_id=$1 AND device_id=$2 AND id=$3',[owner,m[1],m[2],v.state,v.result]);
   return {ok:true,state:v.state};
  }
  fail(404,'Not found');
 });
 send(res,200,value);return true;
}
