import {createPublicKey,verify} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ident=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const amount=(v,min=0)=>Number.isSafeInteger(v)&&v>=min;
function checkId(v){if(typeof v!=='string'||!ident.test(v))fail(400,'Invalid ledger identity');}
export function verifyCreditGrant(envelope,publicKey,now=Date.now()){
 // Separate Credit mint authority, never ordinary Store payment events.
 if(!envelope||typeof envelope.payload!=='string'||envelope.payload.length>4096||typeof envelope.signature!=='string'||!(/^[A-Za-z0-9+/]{86}==$/.test(envelope.signature)))fail(400,'Invalid signed credit event');
 const k=createPublicKey(publicKey);if(k.asymmetricKeyType!=='ed25519'||!verify(null,Buffer.from(envelope.payload),k,Buffer.from(envelope.signature,'base64')))fail(403,'Invalid mint signature');
 let v;try{v=JSON.parse(envelope.payload);}catch{fail(400,'Invalid signed payload');}
 if(!v||Object.keys(v).sort().join(',')!=='accountId,amountMinor,eventId,expiresAt,issuedAt,purpose,source,sourceReference,version'||v.version!==1||v.purpose!=='tomny-credit-mint'||!uuid.test(v.accountId)||!amount(v.amountMinor,1)||!['purchased','promotional','adjustment'].includes(v.source)||!Number.isFinite(Date.parse(v.issuedAt))||!Number.isFinite(Date.parse(v.expiresAt))||Date.parse(v.issuedAt)>now||Date.parse(v.expiresAt)<=now||Date.parse(v.expiresAt)-Date.parse(v.issuedAt)>86400000)fail(400,'Invalid mint claims');
 checkId(v.eventId);checkId(v.sourceReference);return Object.freeze(v);
}
export function ledgerBalance(row){
 const availableMinor=Number(row?.available_minor??0),reservedMinor=Number(row?.reserved_minor??0);
 if(!amount(availableMinor)||!amount(reservedMinor))fail(503,'Invalid credit ledger balance');
 return {availableMinor,reservedMinor};
}
export async function readCreditBalance(db,owner){
 const q=await db.query('SELECT available_minor,reserved_minor FROM hub_credit_accounts WHERE owner_id=$1',[owner]);return ledgerBalance(q.rows[0]);
}
// This is an internal authority function. There is deliberately no public mint route.
// Caller must supply the independently verified signed grant, not browser input.
export async function mintVerifiedCredit({transaction,envelope,publicKey}){
 const v=verifyCreditGrant(envelope,publicKey);
 return transaction(async c=>{
  await c.query('INSERT INTO hub_credit_accounts(owner_id) VALUES($1) ON CONFLICT DO NOTHING',[v.accountId]);
  await c.query('SELECT owner_id FROM hub_credit_accounts WHERE owner_id=$1 FOR UPDATE',[v.accountId]);
  const q=await c.query("SELECT * FROM hub_credit_events WHERE event_id=$1 OR (kind='grant' AND reference_id=$2)",[v.eventId,v.sourceReference]);
  if(q.rowCount){
   const e=q.rows[0];if(q.rowCount!==1||e.event_id!==v.eventId||e.kind!=='grant'||e.owner_id!==v.accountId||e.reference_id!==v.sourceReference||Number(e.amount_minor)!==v.amountMinor)fail(409,'Credit mint replay conflict');
   return readCreditBalance(c,v.accountId);
  }
  await c.query("INSERT INTO hub_credit_events(event_id,owner_id,kind,amount_minor,reference_id) VALUES($1,$2,'grant',$3,$4)",[v.eventId,v.accountId,v.amountMinor,v.sourceReference]);
  await c.query('UPDATE hub_credit_accounts SET available_minor=available_minor+$2 WHERE owner_id=$1',[v.accountId,v.amountMinor]);
  return readCreditBalance(c,v.accountId);
 });
}
// Must be called only with a verified immutable accepted quote by the authority.
// This module never calls a provisioner or consumes a client-supplied quote.
export async function reserveAcceptedCredit({transaction,quote,resolveAcceptedQuote,reservationId,now=Date.now()}){
 checkId(reservationId);checkId(quote?.quoteId);
 return transaction(async c=>{
  const accepted=await resolveAcceptedQuote(c,quote.quoteId);
  if(!accepted||accepted.accountId!==quote.accountId||accepted.runId!==quote.runId||accepted.targetId!==quote.targetId||accepted.maxCreditMinor!==quote.maxCreditMinor||accepted.rateCardVersion!==quote.rateCardVersion||accepted.policyVersion!==quote.policyVersion||accepted.expiresAt!==quote.expiresAt||accepted.acceptedAt!==quote.acceptedAt||!uuid.test(accepted.accountId)||!amount(accepted.maxCreditMinor,1))fail(403,'Exact accepted quote required');
  const owner=accepted.accountId;
  const account=await c.query('SELECT * FROM hub_credit_accounts WHERE owner_id=$1 FOR UPDATE',[owner]);
  if(!account.rowCount)fail(409,'Insufficient credit');
  const prior=await c.query('SELECT * FROM hub_credit_holds WHERE reservation_id=$1 OR quote_id=$2',[reservationId,quote.quoteId]);
  if(prior.rowCount){const h=prior.rows[0];if(prior.rowCount!==1||h.reservation_id!==reservationId||h.quote_id!==quote.quoteId||h.owner_id!==owner||Number(h.maximum_minor)!==accepted.maxCreditMinor)fail(409,'Credit reservation conflict');return h;}
  if(!Number.isFinite(Date.parse(accepted.expiresAt))||Date.parse(accepted.expiresAt)<=now||!Number.isFinite(Date.parse(accepted.acceptedAt))||Date.parse(accepted.acceptedAt)>now)fail(409,'Accepted quote expired');
  const updated=await c.query('UPDATE hub_credit_accounts SET available_minor=available_minor-$2,reserved_minor=reserved_minor+$2 WHERE owner_id=$1 AND available_minor>=$2 RETURNING owner_id',[owner,accepted.maxCreditMinor]);
  if(!updated.rowCount)fail(409,'Insufficient credit');
  const h=await c.query("INSERT INTO hub_credit_holds(reservation_id,owner_id,quote_id,maximum_minor,state) VALUES($1,$2,$3,$4,'reserved') RETURNING *",[reservationId,owner,quote.quoteId,accepted.maxCreditMinor]);
  await c.query("INSERT INTO hub_credit_events(event_id,owner_id,kind,amount_minor,reference_id) VALUES($1,$2,'reserve',$3,$4)",['reserve:'+reservationId,owner,accepted.maxCreditMinor,reservationId]);
  return h.rows[0];
 });
}
// Settlement requires an independently verified terminal meter and cleanup receipt.
// The trusted resolver is deliberately injected; no public settlement endpoint.
export async function settleVerifiedCredit({transaction,receiptId,resolveTerminalReceipt}){
 checkId(receiptId);
 return transaction(async c=>{
  const v=await resolveTerminalReceipt(c,receiptId);
  if(!v||v.receiptId!==receiptId||!uuid.test(v.accountId)||!amount(v.chargedMinor)||v.cleanupVerified!==true)fail(403,'Verified terminal usage and cleanup required');
  checkId(v.reservationId);
  const a=await c.query('SELECT owner_id FROM hub_credit_accounts WHERE owner_id=$1 FOR UPDATE',[v.accountId]);
  if(!a.rowCount)fail(404,'Credit account unavailable');
  const q=await c.query('SELECT * FROM hub_credit_holds WHERE reservation_id=$1 AND owner_id=$2 FOR UPDATE',[v.reservationId,v.accountId]);
  if(!q.rowCount)fail(404,'Reservation unavailable');
  const h=q.rows[0],maximum=Number(h.maximum_minor);
  if(v.chargedMinor>maximum)fail(409,'Charge exceeds reserved maximum');
  if(h.state==='settled'){
   const e=await c.query("SELECT event_id FROM hub_credit_events WHERE kind='settle' AND reference_id=$1 AND owner_id=$2",[v.reservationId,v.accountId]);
   if(Number(h.charged_minor)!==v.chargedMinor||e.rows[0]?.event_id!==receiptId)fail(409,'Settlement conflict');return readCreditBalance(c,v.accountId);
  }
  const changed=await c.query('UPDATE hub_credit_accounts SET reserved_minor=reserved_minor-$2,available_minor=available_minor+$2-$3 WHERE owner_id=$1 AND reserved_minor>=$2 RETURNING owner_id',[v.accountId,maximum,v.chargedMinor]);
  if(!changed.rowCount)fail(409,'Ledger reconciliation required');
  await c.query("UPDATE hub_credit_holds SET state='settled',charged_minor=$2 WHERE reservation_id=$1",[v.reservationId,v.chargedMinor]);
  await c.query("INSERT INTO hub_credit_events(event_id,owner_id,kind,amount_minor,reference_id) VALUES($1,$2,'settle',$3,$4)",[receiptId,v.accountId,v.chargedMinor,v.reservationId]);
  return readCreditBalance(c,v.accountId);
 });
}
