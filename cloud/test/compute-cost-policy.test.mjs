import {test} from 'node:test';
import assert from 'node:assert/strict';
import {boundedComputeQuote,requireBudgetAdmission,validateCostPolicy,reconcileComputeDeadline} from '../src/compute-cost-policy.mjs';
const now=Date.now(),policy={version:'test-v1',validUntil:new Date(now+60000).toISOString(),maxSeconds:900,startupSeconds:20,cleanupSeconds:30,maxDailyCreditMinor:10000,maxConcurrent:1,warmTasks:0,fixedNetworkCostMinor:0};
const target={rateCardVersion:'test-v1',creditMinorPerHour:3600,extraCreditMinor:3};
test('zero idle policy requires no warm tasks or fixed network bill',()=>{
 assert.throws(()=>validateCostPolicy({...policy,warmTasks:1},now));
 assert.throws(()=>validateCostPolicy({...policy,fixedNetworkCostMinor:1},now));
 assert.throws(()=>validateCostPolicy(policy,now+60001));
});
test('quote includes startup, cleanup, minimum minute and rounds up',()=>{
 assert.deepEqual(boundedComputeQuote({policy,target,requestedSeconds:5,maxCreditMinor:100,now}),{rateCardVersion:'test-v1',billableSeconds:60,maximumMinor:63,requestedSeconds:5,stopAfterSeconds:30});
 assert.throws(()=>boundedComputeQuote({policy,target,requestedSeconds:100,maxCreditMinor:100,now}));
 assert.throws(()=>boundedComputeQuote({policy,target,requestedSeconds:900,maxCreditMinor:10000,now}));
 assert.equal(boundedComputeQuote({policy,target:{...target,creditMinorPerHour:1},requestedSeconds:1,maxCreditMinor:10,now}).maximumMinor,4);
});
test('budget admission requires exact held quote and daily reservation',()=>{
 const config={costPolicy:policy,rate:target,targetId:'cpu'},admission={reservation:{maximumMinor:63},deadlineAt:new Date(now+30000).toISOString(),costBudget:{targetId:'cpu',rateCardVersion:'test-v1',requestedSeconds:5,maximumMinor:63,dailyReservationVerified:true}};
 assert.equal(requireBudgetAdmission(config,admission,now).maximumMinor,63);
 assert.throws(()=>requireBudgetAdmission(config,{...admission,deadlineAt:new Date(now+31000).toISOString()},now));
 assert.throws(()=>requireBudgetAdmission(config,{...admission,costBudget:{...admission.costBudget,dailyReservationVerified:false}},now));
});
test('expired task stops but cannot settle before verified meter',async()=>{
 const record={taskArn:'test',deadlineAt:new Date(now-1).toISOString()},events=[];
 let stops=0;const adapter={inspect:async()=>({lastStatus:'RUNNING'}),stop:async()=>{stops++;}};
 assert.deepEqual(await reconcileComputeDeadline({adapter,record,journal:async v=>events.push(v),now}),{phase:'stop_requested',settlementReady:false});assert.equal(stops,1);
 adapter.inspect=async()=>({lastStatus:'STOPPED',stoppedAt:new Date(now).toISOString()});
 assert.deepEqual(await reconcileComputeDeadline({adapter,record,journal:async v=>events.push(v),now}),{phase:'provider_stopped',settlementReady:false});assert.equal(stops,1);assert.equal(events[0].phase,'provider_stopped');
});
