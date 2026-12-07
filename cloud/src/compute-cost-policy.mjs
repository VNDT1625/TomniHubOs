// Rates are operator-approved, versioned, in integer Credit minor units.
// No hardcoded exchange rate or invented production rate card.
const fail=(message,status=409)=>{throw Object.assign(Error(message),{status});};
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
export function validateCostPolicy(p,now=Date.now()){
 if(!p||typeof p.version!=='string'||!(/^[A-Za-z0-9._-]{1,80}$/).test(p.version)||!Number.isFinite(Date.parse(p.validUntil))||Date.parse(p.validUntil)<=now||!integer(p.maxSeconds,60,900)||!integer(p.startupSeconds,0,180)||!integer(p.cleanupSeconds,15,180)||!integer(p.maxDailyCreditMinor,1,Number.MAX_SAFE_INTEGER)||!integer(p.maxConcurrent,1,10)||p.warmTasks!==0||p.fixedNetworkCostMinor!==0)fail('Invalid or expired zero-idle cost policy',503);
 return p;
}
// Target rate includes CPU, RAM, storage allowance, network/public IPv4 and
// bounded provider overhead. The rate card must be verified outside this library.
export function boundedComputeQuote({policy,target,requestedSeconds,maxCreditMinor,now=Date.now()}){
 validateCostPolicy(policy,now);
 if(!target||target.rateCardVersion!==policy.version||!integer(target.creditMinorPerHour,1,Number.MAX_SAFE_INTEGER)||!integer(target.extraCreditMinor,0,Number.MAX_SAFE_INTEGER)||!integer(requestedSeconds,1,900)||!integer(maxCreditMinor,1,Number.MAX_SAFE_INTEGER))fail('Invalid compute budget',400);
 const billableSeconds=Math.max(60,requestedSeconds+policy.startupSeconds+policy.cleanupSeconds);
 if(billableSeconds>policy.maxSeconds)fail('Requested work exceeds bounded runtime');
 const cost=(BigInt(target.creditMinorPerHour)*BigInt(billableSeconds)+3599n)/3600n+BigInt(target.extraCreditMinor);
 if(cost>BigInt(maxCreditMinor)||cost>BigInt(policy.maxDailyCreditMinor))fail('Insufficient compute budget');
 return Object.freeze({rateCardVersion:policy.version,billableSeconds,maximumMinor:Number(cost),requestedSeconds,stopAfterSeconds:billableSeconds-policy.cleanupSeconds});
}
export function requireBudgetAdmission(config,admission,now=Date.now()){
 const p=validateCostPolicy(config.costPolicy,now),b=admission?.costBudget;
 if(!b||b.rateCardVersion!==p.version||!integer(b.requestedSeconds,1,900)||!integer(b.maximumMinor,1,Number.MAX_SAFE_INTEGER)||admission.reservation?.maximumMinor!==b.maximumMinor||b.targetId!==config.targetId||b.dailyReservationVerified!==true)fail('Verified budget reservation required',403);
 const q=boundedComputeQuote({policy:p,target:config.rate,requestedSeconds:b.requestedSeconds,maxCreditMinor:b.maximumMinor,now});
 if(q.maximumMinor!==b.maximumMinor||!Number.isFinite(Date.parse(admission.deadlineAt))||Date.parse(admission.deadlineAt)<=now||Date.parse(admission.deadlineAt)>now+q.stopAfterSeconds*1000)fail('Deadline or budget exceeds accepted rate card',403);
 return q;
}
// Provider cleanup is deliberately independent of payment availability.
// Never declare a task stopped merely because StopTask was accepted.
export async function reconcileComputeDeadline({adapter,record,journal,now=Date.now()}){
 if(!record||typeof journal!=='function'||!Number.isFinite(Date.parse(record.deadlineAt)))fail('Invalid durable compute record',400);
 const state=await adapter.inspect(record);
 if(state.lastStatus==='STOPPED'){
  await journal({...record,phase:'provider_stopped',stoppedAt:state.stoppedAt??null});
  return {phase:'provider_stopped',settlementReady:false};
 }
 if(now>=Date.parse(record.deadlineAt)||record.phase==='stop_requested'||record.phase==='stopping'){
  await adapter.stop({record,journal});return {phase:'stop_requested',settlementReady:false};
 }
 return {phase:'active',settlementReady:false};
}
