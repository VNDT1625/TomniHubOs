// Offline only. Compare a reviewed normalized plan to least-privilege expectations.
// No cloud API, credentials, command execution, or real identifiers in fixtures.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const region = 'asia-southeast1';
const maxMonthlyBudgetVnd = 500000;
const apis = ['run.googleapis.com','artifactregistry.googleapis.com','secretmanager.googleapis.com','cloudtasks.googleapis.com','iam.googleapis.com','iamcredentials.googleapis.com','sts.googleapis.com'];
class PolicyError extends Error {}
const check = (ok, label) => { if (!ok) throw new PolicyError(label); };
const eq = (actual, expected, label) => check(isDeepStrictEqual(actual, expected), label);
const need = (env, key, regex) => {
  const value = env[key];
  check(typeof value === 'string' && value.length > 0 && value.trim() === value && (!regex || regex.test(value)), 'Missing or invalid input: ' + key);
  return value;
};
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const name = /^[a-z][a-z0-9-]{0,62}$/;
const secretName = /^[A-Za-z0-9_-]{1,120}$/;
const projectId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const numericId = /^[1-9][0-9]*$/;
const exactKeys = (obj, keys, label) => {
  check(obj && typeof obj === 'object' && !Array.isArray(obj), label);
  eq(Object.keys(obj).sort(), [...keys].sort(), label);
};
const row = (resource, role, member) => ({resource, role, member});
const sortedRows = rows => [...rows].sort((a,b) => JSON.stringify([a.resource,a.role,a.member]).localeCompare(JSON.stringify([b.resource,b.role,b.member])));

export function expectedPlan(env) {
  const project = need(env,'PROJECT_ID',projectId);
  const number = need(env,'PROJECT_NUMBER',numericId);
  eq(need(env,'TOMNY_TASKS_PROJECT'), project, 'Queue project mismatch');
  eq(need(env,'TOMNY_TASKS_REGION'), region, 'Queue region mismatch');
  const repo = need(env,'TOMNY_DEPLOY_REGISTRY_REPOSITORY',name);
  const queue = need(env,'TOMNY_TASKS_QUEUE',name);
  const image = need(env,'TOMNY_RUNTIME_IMAGE');
  const prefix = region + '-docker.pkg.dev/' + project + '/' + repo + '/';
  check(image.startsWith(prefix) && /^[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/.test(image.slice(prefix.length)), 'Pinned image must belong to approved Singapore registry');
  const service = {
    runtime: need(env,'TOMNY_RUNTIME_SERVICE_NAME',name),
    worker: need(env,'TOMNY_EVENT_WORKER_NAME',name),
    api: need(env,'TOMNY_API_SERVICE_NAME',name),
  };
  check(new Set(Object.values(service)).size===3,'Service names must differ');
  const identities = {
    runtime: need(env,'TOMNY_RUNTIME_IDENTITY'),
    worker: need(env,'TOMNY_EVENT_WORKER_IDENTITY'),
    api: need(env,'TOMNY_API_IDENTITY'),
    dispatch: need(env,'TOMNY_TASKS_INVOKER'),
  };
  const publishMode = need(env,'TOMNY_DEPLOY_PUBLISH_MODE',/^(operator|wif)$/);
  if(publishMode==='wif') identities.ci = need(env,'TOMNY_DEPLOY_CI_IDENTITY');
  for(const id of Object.values(identities)){
    const suffix='@'+project+'.iam.gserviceaccount.com';
    check(id.endsWith(suffix) && /^[a-z][a-z0-9-]{4,29}$/.test(id.slice(0,-suffix.length)), 'Identity must be dedicated to approved project');
  }
  check(new Set(Object.values(identities)).size===Object.keys(identities).length, 'Identities must be distinct');
  const secretVars=['TOMNY_API_DB_SECRET','TOMNY_WORKER_DB_SECRET','TOMNY_RUNTIME_AUTH_SECRET','TOMNY_RUNTIME_MODEL_SECRET'];
  const secrets=secretVars.map(key=>({name:need(env,key,secretName),version:need(env,key+'_VERSION',numericId)}));
  check(new Set(secrets.map(s=>s.name)).size===4,'Four distinct secret references required');
  const base='projects/'+project;
  const loc=base+'/locations/'+region;
  const sa=id=>base+'/serviceAccounts/'+id;
  const member=id=>'serviceAccount:'+id;
  const sm=i=>base+'/secrets/'+secrets[i].name;
  const bindings=[
    row(loc+'/queues/'+queue,'roles/cloudtasks.enqueuer',member(identities.api)),
    row(sa(identities.dispatch),'roles/iam.serviceAccountUser',member(identities.api)),
    row(sm(0),'roles/secretmanager.secretAccessor',member(identities.api)),
    row(sm(1),'roles/secretmanager.secretAccessor',member(identities.worker)),
    row(sm(2),'roles/secretmanager.secretAccessor',member(identities.worker)),
    row(sm(2),'roles/secretmanager.secretAccessor',member(identities.runtime)),
    row(sm(3),'roles/secretmanager.secretAccessor',member(identities.runtime)),
    row(loc+'/services/'+service.worker,'roles/run.invoker',member(identities.dispatch)),
    row(loc+'/services/'+service.runtime,'roles/run.invoker',member(identities.worker)),
    row(base,'roles/cloudtasks.serviceAgent','serviceAccount:service-'+number+'@gcp-sa-cloudtasks.iam.gserviceaccount.com'),
  ];
  let wif=null;
  if(publishMode==='wif'){
    const pool=need(env,'TOMNY_DEPLOY_WIF_POOL',name);
    const provider=need(env,'TOMNY_DEPLOY_WIF_PROVIDER',name);
    const repoSlug=need(env,'GITHUB_REPO',/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
    const repoId=need(env,'GITHUB_REPOSITORY_ID',numericId);
    const ownerId=need(env,'GITHUB_OWNER_ID',numericId);
    const ref=need(env,'PUBLISH_REF',/^refs\/heads\/[A-Za-z0-9._/-]+$/);
    const workflow=need(env,'PUBLISH_WORKFLOW',/^\.github\/workflows\/[A-Za-z0-9._-]+\.yml$/);
    const resource='projects/'+number+'/locations/global/workloadIdentityPools/'+pool;
    wif={pool,provider,exclusivePool:true,allowedAudiences:'default-provider-resource',issuer:'https://token.actions.githubusercontent.com',
      attributeMapping:{'google.subject':'assertion.sub','attribute.repository_id':'assertion.repository_id'},
      attributeCondition:[
        "assertion.repository_id=='"+repoId+"'",
        "assertion.repository_owner_id=='"+ownerId+"'",
        "assertion.ref=='"+ref+"'",
        "assertion.workflow_ref=='"+repoSlug+'/'+workflow+'@'+ref+"'",
        "assertion.event_name=='workflow_dispatch'",
      ].join(' && '),workflowPermissions:{contents:'read','id-token':'write'},pinnedActionsRequired:true};
    bindings.push(row(sa(identities.ci),'roles/iam.workloadIdentityUser','principalSet://iam.googleapis.com/'+resource+'/attribute.repository_id/'+repoId));
    bindings.push(row(loc+'/repositories/'+repo,'roles/artifactregistry.writer',member(identities.ci)));
  }
  const daily=Number(need(env,'TOMNY_TEXT_DAILY_CALLS',/^(?:[1-9]|1[0-9]|20)$/));
  const budget=Number(need(env,'TOMNY_DEPLOY_MONTHLY_BUDGET_VND',numericId));
  check(integer(budget,1,maxMonthlyBudgetVnd),'Monthly budget exceeds approved ceiling');
  return {
    project,projectNumber:number,region,requiredApis:[...apis].sort(),serviceAccounts:identities,
    publishMode,wif,bindings:sortedRows(bindings),secretVersions:secrets,
    apiExposure:'private-until-separately-approved',
    resources:{image,registry:repo,registryKeepVersions:2,registryCleanupDryRunFirst:true,queue,
      queueLimits:{maxConcurrentDispatches:1,maxDispatchesPerSecond:1,maxAttempts:5,minBackoffSeconds:30,maxBackoffSeconds:120,maxRetryDurationSeconds:600},
      services:Object.fromEntries(Object.entries(service).map(([role,serviceName])=>[role,{name:serviceName,minInstances:0,maxInstances:1,requestCpu:true,startupCpuBoost:false,publicInvoker:false}])),
      pollingWorker:false,scheduler:false,vpcConnector:false,nat:false,serviceAccountKeys:false,automaticPaidScanning:false},
    costControls:{currency:'VND',monthlyBudgetVnd:budget,alertPercent:[50,90,100],dailyModelCalls:daily,maxConcurrentJobs:1,maxExecutionSeconds:125,maxOutputTokens:1024,unknownUsageRequiresOperatorReview:true},
  };
}
export function verifyPolicy(env, plan, rate, now=Date.now()){
  const expected=expectedPlan(env);
  // A normalized declaration of intended configuration, not an effective IAM dump.
  exactKeys(plan,Object.keys(expected),'Plan schema mismatch');
  check(Array.isArray(plan.bindings),'Missing IAM bindings');
  for(const b of plan.bindings) exactKeys(b,['resource','role','member'],'Invalid or conditional/unreviewed binding');
  const normalized={...plan,bindings:sortedRows(plan.bindings)};
  eq(normalized,expected,'Plan differs from least-privilege, WIF, region, resource or budget policy');

  // Rates are separately approved integer VND scenario inputs, not provider tariffs.
  // A zero estimate is rejected: the operator must budget for non-model overhead.
  const keys=['currency','validUntil','approved','maxJobComputeVnd','maxJobModelVnd','maxJobQueueApiVnd','monthlyAncillaryVnd','monthlyUnexpectedRequestsVnd'];
  exactKeys(rate,keys,'Rate-card schema mismatch');
  check(rate.currency==='VND' && rate.approved===true && Number.isFinite(Date.parse(rate.validUntil)) && Date.parse(rate.validUntil)>now,'Missing approval or expired rate card');
  for(const key of keys.slice(3)) check(integer(rate[key],1,maxMonthlyBudgetVnd),'Missing/invalid scenario cost: '+key);
  const jobs=31*expected.costControls.dailyModelCalls;
  const estimate=jobs*(rate.maxJobComputeVnd+rate.maxJobModelVnd+rate.maxJobQueueApiVnd)+rate.monthlyAncillaryVnd+rate.monthlyUnexpectedRequestsVnd;
  check(estimate<=expected.costControls.monthlyBudgetVnd,'Modeled monthly cost exceeds approved budget');
  return {monthlyJobs:jobs,modeledMonthlyVnd:estimate,budgetVnd:expected.costControls.monthlyBudgetVnd};
}
function fixtures(){
  const project='fixture-'+randomUUID().slice(0,8);
  const sa=role=> 'fixture-'+role+'@'+project+'.iam.gserviceaccount.com';
  const env={PROJECT_ID:project,PROJECT_NUMBER:'123456',TOMNY_TASKS_PROJECT:project,TOMNY_TASKS_REGION:region,
    TOMNY_DEPLOY_REGISTRY_REPOSITORY:'fixture-registry',TOMNY_TASKS_QUEUE:'fixture-queue',
    TOMNY_RUNTIME_IMAGE:region+'-docker.pkg.dev/'+project+'/fixture-registry/image@sha256:'+'a'.repeat(64),
    TOMNY_RUNTIME_SERVICE_NAME:'fixture-runtime',TOMNY_EVENT_WORKER_NAME:'fixture-worker',TOMNY_API_SERVICE_NAME:'fixture-api',
    TOMNY_RUNTIME_IDENTITY:sa('runtime'),TOMNY_EVENT_WORKER_IDENTITY:sa('worker'),TOMNY_API_IDENTITY:sa('api'),TOMNY_TASKS_INVOKER:sa('dispatch'),TOMNY_DEPLOY_CI_IDENTITY:sa('ci'),
    TOMNY_DEPLOY_PUBLISH_MODE:'wif',TOMNY_DEPLOY_WIF_POOL:'fixture-pool',TOMNY_DEPLOY_WIF_PROVIDER:'fixture-provider',
    GITHUB_REPO:'fixture-owner/fixture-repo',GITHUB_REPOSITORY_ID:'123',GITHUB_OWNER_ID:'456',PUBLISH_REF:'refs/heads/fixture',PUBLISH_WORKFLOW:'.github/workflows/fixture.yml',
    TOMNY_TEXT_DAILY_CALLS:'20',TOMNY_DEPLOY_MONTHLY_BUDGET_VND:'500000'};
  for(const key of ['TOMNY_API_DB_SECRET','TOMNY_WORKER_DB_SECRET','TOMNY_RUNTIME_AUTH_SECRET','TOMNY_RUNTIME_MODEL_SECRET']){env[key]='fixture-'+randomUUID();env[key+'_VERSION']='1';}
  const rate={currency:'VND',validUntil:new Date(Date.now()+86400000).toISOString(),approved:true,maxJobComputeVnd:100,maxJobModelVnd:100,maxJobQueueApiVnd:10,monthlyAncillaryVnd:10000,monthlyUnexpectedRequestsVnd:10000};
  return {env,plan:expectedPlan(env),rate};
}
function selfTest(){
  const {env,plan,rate}=fixtures();verifyPolicy(env,plan,rate);
  const operator={...env,TOMNY_DEPLOY_PUBLISH_MODE:'operator'};verifyPolicy(operator,expectedPlan(operator),rate);
  const failures=[
    p=>p.bindings.push(row('project','roles/owner','allUsers')),
    p=>p.bindings.push({...p.bindings[0]}),p=>p.bindings.pop(),
    p=>p.bindings[0].resource='project',
    p=>p.bindings.find(b=>b.role==='roles/run.invoker').member='allUsers',
    p=>p.bindings.find(b=>b.role==='roles/secretmanager.secretAccessor').role='roles/editor',
    p=>p.wif.attributeCondition="assertion.repository_id=='123'",
    p=>p.wif.issuer='https://fixture.invalid',
    p=>p.wif.workflowPermissions.contents='write',
        p=>p.wif.pinnedActionsRequired=false,p=>p.wif.exclusivePool=false,
    p=>p.wif.allowedAudiences='arbitrary',
    p=>p.requiredApis.pop(),p=>p.region='fixture-other',
    p=>p.resources.services.runtime.minInstances=1,p=>p.resources.services.api.publicInvoker=true,
    p=>p.resources.queueLimits.maxAttempts=6,p=>p.resources.queueLimits.maxConcurrentDispatches=2,
    p=>p.resources.pollingWorker=true,p=>p.resources.nat=true,p=>p.resources.scheduler=true,
    p=>p.resources.serviceAccountKeys=true,p=>p.resources.registryKeepVersions=3,
    p=>p.resources.automaticPaidScanning=true,p=>p.resources.image='image:latest',
    p=>p.secretVersions[0].version='latest',p=>p.costControls.alertPercent=[100],
    p=>p.costControls.dailyModelCalls=21,p=>p.costControls.monthlyBudgetVnd=500001,
    p=>p.costControls.maxOutputTokens=2048,p=>p.costControls.unknownUsageRequiresOperatorReview=false,
  ];
  const envFailures=[
    e=>delete e.PROJECT_NUMBER,e=>e.TOMNY_TASKS_PROJECT='wrong-project',
    e=>e.TOMNY_TASKS_REGION='wrong-region',e=>e.TOMNY_DEPLOY_MONTHLY_BUDGET_VND='500001',
    e=>e.TOMNY_RUNTIME_IMAGE='image:latest',e=>e.TOMNY_API_IDENTITY=e.TOMNY_EVENT_WORKER_IDENTITY,
    e=>e.TOMNY_API_DB_SECRET=e.TOMNY_WORKER_DB_SECRET,e=>e.TOMNY_TEXT_DAILY_CALLS='21',
    e=>delete e.GITHUB_OWNER_ID,e=>e.PUBLISH_WORKFLOW='fixture-invalid',
  ];
  const rateFailures=[r=>r.approved=false,r=>r.validUntil='2000-01-01',r=>r.maxJobModelVnd=500000,r=>r.monthlyAncillaryVnd=0,r=>r.maxJobComputeVnd=-1,r=>r.currency='USD'];
  const reject=fn=>{let denied=false;try{fn()}catch(e){if(!(e instanceof PolicyError))throw e;denied=true;}check(denied,'Negative fixture accepted');};
  for(const mutate of failures){const p=structuredClone(plan);mutate(p);reject(()=>verifyPolicy(env,p,rate));}
  for(const mutate of envFailures){const e={...env};mutate(e);reject(()=>verifyPolicy(e,plan,rate));}
  for(const mutate of rateFailures){const r={...rate};mutate(r);reject(()=>verifyPolicy(env,plan,r));}
  const n=2+failures.length+envFailures.length+rateFailures.length;
  console.log('PASS '+n+'/'+n+' IAM/WIF/cost fixtures');
}
try {
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--self-test') selfTest();
  else if(args.length===1&&args[0]==='--fixture-template') console.log(JSON.stringify(fixtures(),null,2));
  else{
    check(args.length===2,'Usage: node verify-deploy-policy.mjs PLAN_JSON RATE_JSON | --self-test | --fixture-template');
    const plan=JSON.parse(readFileSync(args[0],'utf8')),rate=JSON.parse(readFileSync(args[1],'utf8'));
    const result=verifyPolicy(process.env,plan,rate);
    console.log('PASS offline IAM/WIF/resource policy; modeled monthly scenario within budget; '+result.monthlyJobs+' jobs/month');
  }
  if(args[0]!=='--fixture-template') console.log('OFFLINE ONLY: planned bindings are not effective IAM; budget scenario is not a provider spending cap');
}catch(e){
  console.error('FAIL deploy policy: '+(e instanceof PolicyError?e.message:'invalid input or internal error; details suppressed'));
  process.exitCode=1;
}
