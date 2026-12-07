import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fargatePlan,verifyTaskDefinition,createFargateAdapter} from '../src/managed-compute-provider.mjs';
const policy={version:'test-v1',validUntil:new Date(Date.now()+600000).toISOString(),maxSeconds:900,startupSeconds:20,cleanupSeconds:30,maxDailyCreditMinor:10000,maxConcurrent:1,warmTasks:0,fixedNetworkCostMinor:0};
const base='arn:aws:ecs:us-east-1:123456789012:',config={cluster:base+'cluster/test',taskDefinition:base+'task-definition/pilot:1',targetId:'cpu-pilot',cpuMillis:1024,memoryMiB:2048,subnets:['subnet-ab12'],securityGroups:['sg-ab12'],costPolicy:policy,rate:{rateCardVersion:'test-v1',creditMinorPerHour:3600,extraCreditMinor:0}};
const admission={accountId:'owner',runId:'run',targetId:'cpu-pilot',trustVerified:true,networkPolicyVerified:true,deadlineEnforced:true,reservation:{id:'hold',state:'reserved',accountId:'owner',runId:'run',maximumMinor:110},deadlineAt:new Date(Date.now()+60000).toISOString(),costBudget:{targetId:'cpu-pilot',rateCardVersion:'test-v1',requestedSeconds:60,maximumMinor:110,dailyReservationVerified:true}};
const definition={taskDefinitionArn:config.taskDefinition,networkMode:'awsvpc',requiresCompatibilities:['FARGATE'],cpu:'1024',memory:'2048',containerDefinitions:[{image:'example/pilot@sha256:'+'a'.repeat(64),readonlyRootFilesystem:true}]};
test('compute adapter refuses missing hold or mismatched run; fixes network and single task',()=>{
 assert.throws(()=>fargatePlan(config,{...admission,reservation:{...admission.reservation,state:'settled'}}),{status:403});
 const p=fargatePlan(config,admission);assert.equal(p.count,1);assert.equal(p.enableExecuteCommand,false);assert.equal(p.networkConfiguration.awsvpcConfiguration.assignPublicIp,'DISABLED');assert.equal(p.clientToken,fargatePlan(config,admission).clientToken);assert.equal(p.overrides,undefined);
 assert.throws(()=>verifyTaskDefinition(config,{...definition,taskRoleArn:'role'}),{status:403});
});
test('no-NAT public egress option requires explicit policy and live network verification',async()=>{
 const publicConfig={...config,networkMode:'public-egress-only'};
 assert.throws(()=>fargatePlan(publicConfig,admission),{status:403});
 const admitted={...admission,networkEvidence:{mode:'public-egress-only',noInbound:true,restrictedEgress:true,noFixedNetworkResources:true,targetId:config.targetId}};
 assert.equal(fargatePlan(publicConfig,admitted).networkConfiguration.awsvpcConfiguration.assignPublicIp,'ENABLED');
 let calls=0;
 const adapter=await createFargateAdapter(publicConfig,async()=>{calls++;throw Error('unexpected provider call');});
 await assert.rejects(adapter.provision({admission:admitted,journal:async()=>{},admitBudget:async()=>({admitted:true,reservationId:'hold'}),verifyNetwork:async()=>false}),{status:403});assert.equal(calls,0);
});
test('provider journal precedes create, stop is not settlement',async()=>{
 const calls=[],journal=[],taskArn=base+'task/test/'+'a'.repeat(32);
 const adapter=await createFargateAdapter(config,async(name,input)=>{calls.push(name);if(name==='DescribeTaskDefinition')return {taskDefinition:definition};if(name==='RunTask'){assert.equal(journal.at(-1).phase,'provisioning');return {tasks:[{taskArn}]};}if(name==='DescribeTasks')return {tasks:[{taskArn,lastStatus:'STOPPED'}]};return {};});
 const record=await adapter.provision({admission,journal:async v=>journal.push(v),admitBudget:async()=>({admitted:true,reservationId:'hold'})});assert.equal(record.taskArn,taskArn);
 await adapter.stop({record,journal:async v=>journal.push(v)});assert.equal(journal.at(-1).phase,'stop_requested');assert.equal((await adapter.inspect(record)).lastStatus,'STOPPED');
 assert.deepEqual(calls,['DescribeTaskDefinition','RunTask','StopTask','DescribeTasks']);
});
