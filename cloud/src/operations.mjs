import {randomUUID,createHash} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
export function adminAccounts(env=process.env){
 const ids=(env.TOMNY_CLOUD_ADMIN_ACCOUNTS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
 if(ids.some(id=>!uuid.test(id)))throw Error('Invalid administrator account ID');
 return new Set(ids);
}
export function scheduleInput(input,now=Date.now()){
  if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'Invalid reminder schedule');
 const next=Date.parse(input.nextAt);
 if(typeof input.message!=='string'||!input.message.trim()||input.message.length>4000||!Number.isSafeInteger(input.intervalMinutes)||input.intervalMinutes<15||input.intervalMinutes>43200||!Number.isFinite(next)||next<now-60000||next>now+30*86400000)fail(400,'Invalid reminder schedule');
 return {message:input.message.trim(),intervalMinutes:input.intervalMinutes,nextAt:new Date(Math.max(now,next)).toISOString()};
}
export function nextScheduleAt(current,minutes,now=Date.now()){
 const previous=Date.parse(current),interval=minutes*60000;
 return new Date(previous+Math.max(1,Math.floor((now-previous)/interval)+1)*interval).toISOString();
}
export async function workerHealth(db){
 const result=await db.query("SELECT EXISTS(SELECT 1 FROM hub_worker_status WHERE last_seen_at>now()-interval '2 minutes') AS online");
 return Boolean(result.rows[0]?.online);
}
// Stable per-owner schedule occurrence request ID, independent of retries.
export function occurrenceRequestId(row){
 const h=createHash('sha256').update(JSON.stringify(['schedule-occurrence-v1',row.owner_id,row.id,new Date(row.next_at).toISOString()])).digest('hex');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-5'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);
}
export function scheduleRequest(input){
  if(!input||typeof input!=='object'||Array.isArray(input))fail(400,'Invalid reminder schedule');
 if(input.requestId==null)return null;
 if(typeof input.requestId!=='string'||!uuid.test(input.requestId)||typeof input.message!=='string'||!Number.isFinite(Date.parse(input.nextAt))||!Number.isSafeInteger(input.intervalMinutes))fail(400,'Invalid schedule request');
 return {id:input.requestId.toLowerCase(),fingerprint:createHash('sha256').update(JSON.stringify([input.message.trim(),input.intervalMinutes,new Date(input.nextAt).toISOString()])).digest('hex')};
}
export async function tickSchedules({transaction}){
 await transaction(async c=>{
  const q=await c.query("SELECT * FROM hub_schedules WHERE enabled AND deleted_at IS NULL AND next_at<=now() ORDER BY next_at LIMIT 1 FOR UPDATE SKIP LOCKED");
  for(const row of q.rows){
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[row.owner_id]);
   const count=await c.query('SELECT count(*)::int AS n FROM hub_cloud_jobs WHERE owner_id=$1',[row.owner_id]);
   if(count.rows[0].n>=1000){
    await c.query('UPDATE hub_schedules SET enabled=false WHERE id=$1',[row.id]);
    continue;
   }
   // One reminder per overdue schedule; missed intervals do not create a flood.
      const id=randomUUID();
   const inserted=await c.query("INSERT INTO hub_cloud_jobs(id,owner_id,request_id,kind,prompt,state,due_at,result,finished_at) VALUES($1,$2,$3,'reminder',$4,'completed',$5,$4,now()) ON CONFLICT(owner_id,request_id) DO NOTHING RETURNING id",[id,row.owner_id,occurrenceRequestId(row),row.message,row.next_at]);
   if(inserted.rowCount)await c.query("INSERT INTO hub_notifications(id,owner_id,job_id,message) VALUES($1,$2,$3,'Recurring reminder is due.') ON CONFLICT(job_id) DO NOTHING",[randomUUID(),row.owner_id,id]);
   await c.query('UPDATE hub_schedules SET next_at=$2 WHERE id=$1',[row.id,nextScheduleAt(row.next_at,row.interval_minutes)]);
  }
 });
}
export async function operationsRoute({path,method,owner,admins,workerConfigured,db,req,res,body,send,transaction}){
 if(path==='/v1/admin/overview'&&method==='GET'){
  if(!admins.has(owner.toLowerCase()))fail(403,'Administrator required');
  const [devices,jobs,storage,usage,schedules,online]=await Promise.all([
   db.query("SELECT count(*)::int AS total,count(*) FILTER(WHERE last_seen_at>now()-interval '2 minutes' AND revoked_at IS NULL)::int AS online FROM hub_devices"),
   db.query('SELECT state,count(*)::int AS count FROM hub_cloud_jobs GROUP BY state'),
   db.query('SELECT count(*)::int AS files,COALESCE(sum(octet_length(bytes)),0)::text AS bytes FROM hub_cloud_files'),
   db.query("SELECT calls FROM hub_cloud_usage WHERE day=(now() AT TIME ZONE 'UTC')::date"),
   db.query('SELECT count(*)::int AS active FROM hub_schedules WHERE enabled'),
   workerHealth(db)
  ]);
  send(res,200,{devices:devices.rows[0],jobs:jobs.rows,storage:storage.rows[0],dailyCalls:usage.rows[0]?.calls??0,schedules:schedules.rows[0],workerOnline:online,managedCompute:false});return true;
 }
 if(path==='/v1/account/capabilities'&&method==='GET'){
  send(res,200,{admin:admins.has(owner.toLowerCase()),workerConfigured});return true;
 }
 if(path==='/v1/schedules'&&method==='GET'){
  const q=await db.query('SELECT id,message,interval_minutes,next_at,enabled FROM hub_schedules WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100',[owner]);
  send(res,200,{items:q.rows});return true;
 }
 if(path==='/v1/schedules'&&method==='POST'){
  if(!workerConfigured)fail(503,'Cloud worker not configured');
    const input=await body(req),request=scheduleRequest(input);
  const result=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
   if(request){
    const prior=await c.query('SELECT id,message,interval_minutes,next_at,enabled,request_fingerprint,deleted_at FROM hub_schedules WHERE owner_id=$1 AND request_id=$2',[owner,request.id]);
    if(prior.rowCount){
     const {request_fingerprint,deleted_at,...row}=prior.rows[0];
     if(deleted_at)fail(409,'Schedule was deleted; use a new request ID');
     if(request_fingerprint!==request.fingerprint)fail(409,'Schedule request ID conflict');
     return {row,replay:true};
    }
   }
   const i=scheduleInput(input);
   const count=await c.query('SELECT count(*) FILTER (WHERE deleted_at IS NULL)::int AS n,count(*)::int AS total FROM hub_schedules WHERE owner_id=$1',[owner]);
   if(count.rows[0].n>=20||count.rows[0].total>=1000)fail(409,'Schedule limit reached');
   const q=await c.query('INSERT INTO hub_schedules(id,owner_id,message,interval_minutes,next_at,request_id,request_fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,message,interval_minutes,next_at,enabled',[randomUUID(),owner,i.message,i.intervalMinutes,i.nextAt,request?.id??null,request?.fingerprint??null]);
   return {row:q.rows[0],replay:false};
  });
  send(res,result.replay?200:201,result.row);return true;
 }
 const m=path.match(/^\/v1\/schedules\/([0-9a-f-]+)$/i);
 if(m&&uuid.test(m[1])&&method==='DELETE'){
  // Keep keyed tombstones so retrying an old creation cannot resurrect a deleted schedule.
  const q=await db.query("UPDATE hub_schedules SET enabled=false,deleted_at=COALESCE(deleted_at,now()),message='Deleted reminder',request_fingerprint=NULL WHERE owner_id=$1 AND id=$2 RETURNING id",[owner,m[1]]);
  if(!q.rowCount)fail(404,'Schedule not found');send(res,200,{ok:true});return true;
 }
 return false;
}
