import {requireBudgetAdmission} from './compute-cost-policy.mjs';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
// Durable authority-only admission. Call only after TrustBroker and exact quote
// acceptance. Never grant a browser access to this function or these tables.
export async function admitComputeBudget({transaction,config,admission,now=Date.now()}){
 const q=requireBudgetAdmission(config,admission,now),id=admission.reservation.id;
 return transaction(async c=>{
  // Global lock also serializes admission across provider targets.
  await c.query("SELECT pg_advisory_xact_lock(hashtext('tomny-compute-budget-v1'))");
  const h=await c.query("SELECT * FROM hub_credit_holds WHERE reservation_id=$1 AND owner_id=$2 AND state='reserved' FOR UPDATE",[id,admission.accountId]);
  if(!h.rowCount||Number(h.rows[0].maximum_minor)!==q.maximumMinor)fail(403,'Verified Credit hold missing');
  const old=await c.query('SELECT * FROM hub_compute_admissions WHERE reservation_id=$1',[id]);
  // A second submission must reconcile the original provider operation, not start another.
  if(old.rowCount)fail(409,'Already admitted; reconcile original task');
  const current=await c.query("SELECT COALESCE(sum(maximum_minor) FILTER (WHERE budget_day=(now() AT TIME ZONE 'UTC')::date OR state='admitted'),0)::text AS reserved, count(*) FILTER (WHERE state='admitted')::int AS active FROM hub_compute_admissions");
  const v=current.rows[0];
  if(BigInt(v.reserved)+BigInt(q.maximumMinor)>BigInt(config.costPolicy.maxDailyCreditMinor)||v.active>=config.costPolicy.maxConcurrent)fail(429,'Operator daily budget or concurrency limit reached');
  await c.query("INSERT INTO hub_compute_admissions(reservation_id,owner_id,target_id,rate_version,maximum_minor,deadline_at,state) VALUES($1,$2,$3,$4,$5,$6,'admitted')",[id,admission.accountId,config.targetId,q.rateCardVersion,q.maximumMinor,admission.deadlineAt]);
  return {admitted:true,reservationId:id};
 });
}
// Release concurrency only after independently observed provider termination.
// Daily budget remains consumed conservatively; actual money uses the ledger.
export async function recordComputeStopped({transaction,reservationId,resolveProviderReceipt}){
 return transaction(async c=>{
  await c.query("SELECT pg_advisory_xact_lock(hashtext('tomny-compute-budget-v1'))");
  const receipt=await resolveProviderReceipt(c,reservationId);
  if(!receipt||receipt.reservationId!==reservationId||receipt.lastStatus!=='STOPPED'||receipt.identityVerified!==true)fail(409,'Provider termination not verified');
  const q=await c.query("UPDATE hub_compute_admissions SET state='provider_stopped' WHERE reservation_id=$1 RETURNING reservation_id",[reservationId]);
  if(!q.rowCount)fail(404,'Admission not found');
  return {ok:true};
 });
}
