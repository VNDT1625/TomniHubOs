import {test} from 'node:test';
import assert from 'node:assert/strict';
import {admitComputeBudget,recordComputeStopped} from '../src/compute-cost-admission.mjs';
const now=Date.now(),config={targetId:'cpu',costPolicy:{version:'v1',validUntil:new Date(now+60000).toISOString(),maxSeconds:900,startupSeconds:20,cleanupSeconds:30,maxDailyCreditMinor:100,maxConcurrent:1,warmTasks:0,fixedNetworkCostMinor:0},rate:{rateCardVersion:'v1',creditMinorPerHour:3600,extraCreditMinor:0}};
const admission={accountId:'owner',reservation:{id:'hold',maximumMinor:60},deadlineAt:new Date(now+30000).toISOString(),costBudget:{rateCardVersion:'v1',requestedSeconds:10,targetId:'cpu',maximumMinor:60,dailyReservationVerified:true}};
function tx({reserved='0',active=0,hold=true,old=false}={}){
 const queries=[];return {queries,transaction:fn=>fn({query:async(sql,params)=>{
 queries.push(sql);
 if(sql.includes('FROM hub_credit_holds'))return {rowCount:hold?1:0,rows:[{maximum_minor:'60'}]};
 if(sql.startsWith('SELECT * FROM hub_compute_admissions'))return {rowCount:old?1:0};
 if(sql.includes('sum(maximum_minor)'))return {rows:[{reserved,active}]};
 return {rowCount:1,rows:[]};
 }})};
}
test('durable admission checks hold, daily ceiling, concurrency and duplicate reservation',async()=>{
 const t=tx();assert.deepEqual(await admitComputeBudget({...t,config,admission,now}),{admitted:true,reservationId:'hold'});
 for(const [opts,status] of [[{hold:false},403],[{reserved:'41'},429],[{active:1},429],[{old:true},409]]) {
 const x=tx(opts);await assert.rejects(admitComputeBudget({...x,config,admission,now}),{status});assert.ok(!x.queries.some(q=>q.startsWith('INSERT INTO hub_compute_admissions')));
 }
});
test('concurrency is not released on mere stop request',async()=>{
 const t=tx();await assert.rejects(recordComputeStopped({...t,reservationId:'hold',resolveProviderReceipt:async()=>({reservationId:'hold',lastStatus:'RUNNING',identityVerified:true})}),{status:409});
 assert.deepEqual(await recordComputeStopped({...t,reservationId:'hold',resolveProviderReceipt:async()=>({reservationId:'hold',lastStatus:'STOPPED',identityVerified:true})}),{ok:true});
});
