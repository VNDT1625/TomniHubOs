import {createHash} from 'node:crypto';
import {requireBudgetAdmission} from './compute-cost-policy.mjs';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const arn=/^arn:aws:ecs:([a-z0-9-]+):(\d{12}):cluster\/([A-Za-z0-9_-]+)$/;
export function fargatePlan(config,admission,now=Date.now()){
 const cluster=config.cluster.match(arn);
 if(!cluster||!config.taskDefinition.startsWith('arn:aws:ecs:'+cluster[1]+':'+cluster[2]+':task-definition/')||!/:\d+$/.test(config.taskDefinition)||!Array.isArray(config.subnets)||!config.subnets.length||config.subnets.some(s=>!/^subnet-[a-f0-9]+$/.test(s))||!Array.isArray(config.securityGroups)||!config.securityGroups.length||config.securityGroups.some(s=>!/^sg-[a-f0-9]+$/.test(s)))fail(400,'Invalid fixed compute target');
 if(!admission||admission.trustVerified!==true||admission.networkPolicyVerified!==true||admission.deadlineEnforced!==true||admission.reservation?.state!=='reserved'||admission.reservation.accountId!==admission.accountId||admission.reservation.runId!==admission.runId||!Number.isSafeInteger(admission.reservation.maximumMinor)||admission.reservation.maximumMinor<1||typeof admission.reservation.id!=='string'||!admission.reservation.id||!Number.isFinite(Date.parse(admission.deadlineAt))||Date.parse(admission.deadlineAt)<=now||Date.parse(admission.deadlineAt)>now+900000||admission.targetId!==config.targetId)fail(403,'Verified reservation and Trust admission required');
  requireBudgetAdmission(config,admission,now);
 const mode=config.networkMode??'private';
 if(!['private','public-egress-only'].includes(mode))fail(400,'Invalid network mode');
 if(mode==='public-egress-only'&&(admission.networkEvidence?.mode!==mode||admission.networkEvidence.noInbound!==true||admission.networkEvidence.restrictedEgress!==true||admission.networkEvidence.noFixedNetworkResources!==true||admission.networkEvidence.targetId!==config.targetId))fail(403,'Verified zero-idle network policy required');
 const clientToken=createHash('sha256').update('tomny-fargate-v1:'+admission.reservation.id).digest('hex');
 return {cluster:config.cluster,taskDefinition:config.taskDefinition,launchType:'FARGATE',count:1,clientToken,startedBy:'tomny-'+clientToken.slice(0,30),enableExecuteCommand:false,networkConfiguration:{awsvpcConfiguration:{subnets:config.subnets,securityGroups:config.securityGroups,assignPublicIp:mode==='public-egress-only'?'ENABLED':'DISABLED'}}};
}
export function verifyTaskDefinition(config,d){
 if(!d||d.taskDefinitionArn!==config.taskDefinition||d.networkMode!=='awsvpc'||!d.requiresCompatibilities?.includes('FARGATE')||String(d.cpu)!==String(config.cpuMillis)||String(d.memory)!==String(config.memoryMiB)||d.taskRoleArn||d.pidMode||d.ipcMode||d.volumes?.length||d.containerDefinitions?.length!==1)fail(403,'Compute task definition not admitted');
 const c=d.containerDefinitions[0];
 if(typeof c.image!=='string'||!/@sha256:[a-f0-9]{64}$/.test(c.image)||c.privileged||c.readonlyRootFilesystem!==true||c.mountPoints?.length||c.secrets?.length||c.environmentFiles?.length||c.portMappings?.length)fail(403,'Compute container policy mismatch');
}
export async function createFargateAdapter(config,transport){
 const sdk=transport?null:await import('@aws-sdk/client-ecs');
 const client=transport?null:new sdk.ECSClient({region:config.region,maxAttempts:1});
 const call=transport??((name,input)=>client.send(new sdk[name+'Command'](input),{abortSignal:AbortSignal.timeout(15000)}));
 const prefix=config.cluster.replace(':cluster/',':task/')+'/';
 function task(record){if(!record||typeof record.taskArn!=='string'||!record.taskArn.startsWith(prefix)||!(/^[a-f0-9]{32}$/).test(record.taskArn.slice(prefix.length)))fail(400,'Invalid durable provider record');return record.taskArn;}
 return {
  async provision({admission,journal,verifyNetwork,admitBudget}){
   if(typeof journal!=='function')fail(403,'Durable journal required');
      if(typeof admitBudget!=='function')fail(403,'Durable daily budget admission required');
   const plan=fargatePlan(config,admission);
   if(config.networkMode==='public-egress-only'&&(typeof verifyNetwork!=='function'||await verifyNetwork(config,admission)!==true))fail(403,'Live network verification required');
   const definition=await call('DescribeTaskDefinition',{taskDefinition:config.taskDefinition});
   verifyTaskDefinition(config,definition.taskDefinition);
      const budget=await admitBudget(config,admission);
   if(budget?.admitted!==true||budget.reservationId!==admission.reservation.id)fail(403,'Daily budget admission rejected');
   await journal({phase:'provisioning',clientToken:plan.clientToken,startedBy:plan.startedBy,reservationId:admission.reservation.id,deadlineAt:admission.deadlineAt});
   const result=await call('RunTask',plan);
   if(result.failures?.length||result.tasks?.length!==1)fail(503,'Provider create uncertain; reconcile before retry');
   const taskArn=task(result.tasks[0]);
   const receipt={phase:'provisioned',taskArn,startedBy:plan.startedBy,reservationId:admission.reservation.id,deadlineAt:admission.deadlineAt};
   await journal(receipt);return receipt;
  },
    async findActive(record){
   if(!record||!/^tomny-[a-f0-9]{30}$/.test(record.startedBy))fail(400,'Invalid durable provisioning marker');
   const result=await call('ListTasks',{cluster:config.cluster,startedBy:record.startedBy});
   if(result.nextToken||!Array.isArray(result.taskArns)||result.taskArns.length>1)fail(503,'Provider task identity uncertain');
   return result.taskArns.map(taskArn=>task({taskArn}));
  },
  async inspect(record){
   const id=task(record),result=await call('DescribeTasks',{cluster:config.cluster,tasks:[id]});
   if(result.failures?.length||result.tasks?.length!==1||result.tasks[0].taskArn!==id)fail(503,'Provider task requires reconciliation');
   const v=result.tasks[0];return {taskArn:id,lastStatus:v.lastStatus,desiredStatus:v.desiredStatus,stoppedAt:v.stoppedAt??null};
  },
  async stop({record,journal}){
   if(typeof journal!=='function')fail(403,'Durable journal required');
   const id=task(record);await journal({phase:'stopping',taskArn:id});
   await call('StopTask',{cluster:config.cluster,task:id,reason:'Tomny managed run ended'});
   await journal({phase:'stop_requested',taskArn:id});
   // Stop requested is not verified termination, meter or settlement evidence.
  }
 };
}
