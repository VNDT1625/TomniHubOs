import {randomUUID} from 'node:crypto';
const validPlanId=v=>typeof v==='string'&&/^[a-zA-Z0-9._-]{1,80}$/.test(v);
export function entitlementConfig(env=process.env){
 if(env.TOMNY_COMPUTE_ENTITLEMENTS_ENABLED!=='true')return null;
 if(!validPlanId(env.TOMNY_COMPUTE_TRIAL_PLAN))throw Error('Explicit trial plan version required');
 return {trialPlan:env.TOMNY_COMPUTE_TRIAL_PLAN};
}
export function reservationSeconds(grant,used,active,now=Date.now()){
 const remaining=grant.seconds-used;
 const untilEnd=Math.floor((Date.parse(grant.ends_at)-now)/1000);
 if(!Number.isSafeInteger(used)||used<0||!Number.isSafeInteger(active)||active<0||!Number.isSafeInteger(grant.seconds)||!Number.isSafeInteger(grant.max_task_seconds)||!Number.isSafeInteger(grant.max_concurrent_tasks)||active>=grant.max_concurrent_tasks||!Number.isFinite(untilEnd))return 0;
 const cap=Math.min(remaining,grant.max_task_seconds,untilEnd,125);
 return cap>=10?cap:0;
}
// Operator/authority only: issue an immutable monthly allowance for a confirmed
// subscription. No public route, payment processing or automatic renewal.
export async function issueSubscriptionPeriod(c,{owner,planId,month}){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner||'')||!validPlanId(planId)||!/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month||''))throw Error('Invalid subscription period');
 const start=new Date(month+'-01T00:00:00.000Z'),end=new Date(start);end.setUTCMonth(end.getUTCMonth()+1);
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
 const prior=await c.query("SELECT * FROM hub_compute_grants WHERE owner_id=$1 AND kind='subscription' AND starts_at<$3 AND ends_at>$2 FOR UPDATE",[owner,start.toISOString(),end.toISOString()]);
 if(prior.rowCount){
  if(prior.rowCount===1&&prior.rows[0].plan_id===planId&&Date.parse(prior.rows[0].starts_at)===+start&&Date.parse(prior.rows[0].ends_at)===+end)return prior.rows[0];
  throw Error('Overlapping subscription allowance');
 }
 const plan=(await c.query('SELECT * FROM hub_compute_plans WHERE id=$1',[planId])).rows[0];
 if(!plan||!plan.monthly_compute_seconds)throw Error('No approved paid allowance');
 const q=await c.query("INSERT INTO hub_compute_grants(id,owner_id,plan_id,kind,starts_at,ends_at,seconds,max_task_seconds,max_concurrent_tasks) VALUES($1,$2,$3,'subscription',$4,$5,$6,$7,$8) RETURNING *",[randomUUID(),owner,planId,start.toISOString(),end.toISOString(),plan.monthly_compute_seconds,plan.max_task_seconds,plan.max_concurrent_tasks]);
 return q.rows[0];
}
// Caller holds job row lock; take the same per-owner transaction lock on all grants/holds.
// Only allowlisted pilot accounts reach this function. Client cannot choose plan or grant.
export async function reserveComputeSeconds(c,{owner,jobId,policy,now=Date.now()}){
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
 const prior=await c.query('SELECT * FROM hub_compute_holds WHERE job_id=$1',[jobId]);
 if(prior.rowCount)throw Error('Duplicate execution reservation');
 let found=await c.query("SELECT * FROM hub_compute_grants WHERE owner_id=$1 AND starts_at<=now() AND ends_at>now() ORDER BY (kind='subscription') DESC,ends_at DESC,id LIMIT 1 FOR UPDATE",[owner]);
 if(!found.rowCount){
  // A trial is created at first eligible use only; unique index prevents repeats,
  // including after expiry. Any prior subscription prevents new-user trial.
  const priorGrant=await c.query('SELECT id FROM hub_compute_grants WHERE owner_id=$1 LIMIT 1',[owner]);
  if(priorGrant.rowCount)return null;
  const p=await c.query('SELECT * FROM hub_compute_plans WHERE id=$1',[policy.trialPlan]);
  if(!p.rowCount)throw Error('Approved plan missing');
  const plan=p.rows[0];if(!plan.trial_compute_seconds)return null;
  found=await c.query("INSERT INTO hub_compute_grants(id,owner_id,plan_id,kind,starts_at,ends_at,seconds,max_task_seconds,max_concurrent_tasks) VALUES($1,$2,$3,'trial',now(),now()+($4::integer*interval '1 day'),$5,$6,$7) RETURNING *",[randomUUID(),owner,plan.id,plan.trial_days,plan.trial_compute_seconds,plan.max_task_seconds,plan.max_concurrent_tasks]);
 }
 const grant=found.rows[0];
 const totals=await c.query("SELECT COALESCE(sum(CASE WHEN state='held' THEN reserved_seconds ELSE charged_seconds END),0)::int AS used FROM hub_compute_holds WHERE grant_id=$1",[grant.id]);
 const running=await c.query("SELECT count(*)::int AS active FROM hub_compute_holds WHERE owner_id=$1 AND state='held'",[owner]);
 const seconds=reservationSeconds(grant,totals.rows[0].used,running.rows[0].active,now);
 if(!seconds)return null;
 await c.query("INSERT INTO hub_compute_holds(job_id,grant_id,owner_id,reserved_seconds,state) VALUES($1,$2,$3,$4,'held')",[jobId,grant.id,owner,seconds]);
 return {seconds,grantId:grant.id};
}
// Full hold for uncertainty, no refunds without a verified completion.
// These are product execution seconds, NOT Google invoice/billing seconds.
export async function settleComputeSeconds(c,{owner,jobId,outcome,elapsedMs}){
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
 const found=await c.query("SELECT * FROM hub_compute_holds WHERE job_id=$1 AND owner_id=$2 FOR UPDATE",[jobId,owner]);
 if(!found.rowCount)return null;
 const h=found.rows[0];if(h.state!=='held')return h;
 const measured=Number.isSafeInteger(elapsedMs)&&elapsedMs>=0&&elapsedMs<=h.reserved_seconds*1000;
 const state=outcome==='not-started'||outcome==='completed'&&measured?'settled':'uncertain';
 const charged=outcome==='not-started'?0:state==='settled'?Math.max(1,Math.ceil(elapsedMs/1000)):h.reserved_seconds;
 const q=await c.query("UPDATE hub_compute_holds SET charged_seconds=$2,state=$3,finished_at=now() WHERE job_id=$1 AND state='held' RETURNING *",[jobId,charged,state]);
 return q.rows[0]??null;
}
