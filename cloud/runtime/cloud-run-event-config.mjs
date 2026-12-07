// Render-only manifests. No network calls, no deployment, no secret values.
import {pathToFileURL} from 'node:url';
import {cloudRunManifest} from './cloud-run-config.mjs';
import {eventConfig} from '../src/event-headless.mjs';
import {textConfig} from '../src/intelligence.mjs';
import {runtimeConfig} from './worker-client.mjs';
import {config} from '../src/config.mjs';
import {entitlementConfig} from '../src/compute-entitlements.mjs';
function identity(v){if(!/^[a-z][a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(v||''))throw Error('Dedicated service identity required');return v;}
function name(v){if(!/^[a-z][a-z0-9-]{0,48}$/.test(v||''))throw Error('Invalid service name');return v;}
function secret(key,ref,version){if(!/^[a-zA-Z0-9_-]{1,120}$/.test(ref||'')||!(/^[1-9][0-9]*$/).test(version||''))throw Error('Pinned secret reference required');return {name:key,valueFrom:{secretKeyRef:{name:ref,key:version}}};}
const variable=(name,value)=>({name,value:String(value)});
export function eventManifests(env,role){
 const shared=cloudRunManifest({...env,TOMNY_RUNTIME_UNIFIED_IMAGE:'true'});
 if(role==='runtime')return shared;
 if(!['api','worker'].includes(role))throw Error('Expected runtime, api or worker');
  const api=role==='api',entitlements=entitlementConfig(env);
 const event=eventConfig({...env,TOMNY_EVENT_HEADLESS_ENABLED:'true',TOMNY_CLOUD_WORKER_ENABLED:'false'},{workerOnly:!api});
 const text=textConfig({...env,TOMNY_TEXT_PILOT_ENABLED:'true'},{headlessOnly:true});
 const rt=runtimeConfig({...env,TOMNY_HEADLESS_PILOT_ENABLED:'true',TOMNY_HEADLESS_AUTH_MODE:'cloud-run'},{dispatchOnly:true});
 if(!text.owners.has(rt.owner)||text.owners.size!==1||text.daily>20)throw Error('Single account bounded pilot only');
 config({...env,TOMNY_HUB_DATABASE_URL:'placeholder'});
 const sa=identity(api?env.TOMNY_API_IDENTITY:env.TOMNY_EVENT_WORKER_IDENTITY);
 if(sa===env.TOMNY_RUNTIME_IDENTITY||env.TOMNY_API_IDENTITY===env.TOMNY_EVENT_WORKER_IDENTITY||sa===event.invoker)throw Error('Separate service identities required');
 const vars=[
 variable('TOMNY_CLOUD_WORKER_ENABLED','false'),variable('TOMNY_EVENT_HEADLESS_ENABLED','true'),
 variable('TOMNY_TEXT_PILOT_ENABLED','true'),variable('TOMNY_TEXT_API_ORIGIN',text.origin),variable('TOMNY_TEXT_MODEL',text.model),variable('TOMNY_TEXT_PILOT_ACCOUNTS',rt.owner),variable('TOMNY_TEXT_DAILY_CALLS',text.daily),
 variable('TOMNY_HEADLESS_PILOT_ENABLED','true'),variable('TOMNY_HEADLESS_PILOT_ACCOUNT',rt.owner),variable('TOMNY_HEADLESS_AUTH_MODE','cloud-run'),variable('TOMNY_HEADLESS_SERVICE_ORIGIN',rt.origin),
 variable('TOMNY_TASKS_PROJECT',event.project),variable('TOMNY_TASKS_REGION',event.region),variable('TOMNY_TASKS_QUEUE',event.queue),variable('TOMNY_TASKS_INVOKER',event.invoker),
 variable('TOMNY_SUPABASE_URL',env.TOMNY_SUPABASE_URL),variable('TOMNY_SUPABASE_ANON_KEY',env.TOMNY_SUPABASE_ANON_KEY),
 secret('TOMNY_HUB_DATABASE_URL',api?env.TOMNY_API_DB_SECRET:env.TOMNY_WORKER_DB_SECRET,api?env.TOMNY_API_DB_SECRET_VERSION:env.TOMNY_WORKER_DB_SECRET_VERSION)
 ];
 if(api){vars.push(variable('TOMNY_EVENT_WORKER_ORIGIN',event.workerOrigin));if(env.TOMNY_CLOUD_ORIGIN)vars.push(variable('TOMNY_CLOUD_ORIGIN',env.TOMNY_CLOUD_ORIGIN));}
 else vars.push(variable('TOMNY_EVENT_WORKER_PRIVATE','true'),secret('TOMNY_HEADLESS_SERVICE_KEY',env.TOMNY_RUNTIME_AUTH_SECRET,env.TOMNY_RUNTIME_AUTH_SECRET_VERSION));
  if(entitlements)vars.push(variable('TOMNY_COMPUTE_ENTITLEMENTS_ENABLED','true'),variable('TOMNY_COMPUTE_TRIAL_PLAN',entitlements.trialPlan));
 if(env.TOMNY_API_DB_SECRET===env.TOMNY_WORKER_DB_SECRET)throw Error('Separate least-privilege DB credentials required');
 return {apiVersion:'serving.knative.dev/v1',kind:'Service',metadata:{name:name(api?(env.TOMNY_API_SERVICE_NAME||'tomny-cloud-api'):(env.TOMNY_EVENT_WORKER_NAME||'tomny-event-worker')),annotations:{'run.googleapis.com/ingress':'all','run.googleapis.com/invoker-iam-disabled':'false','run.googleapis.com/minScale':'0','run.googleapis.com/maxScale':'1'}},spec:{template:{metadata:{annotations:{'autoscaling.knative.dev/minScale':'0','autoscaling.knative.dev/maxScale':'1','run.googleapis.com/cpu-throttling':'true','run.googleapis.com/startup-cpu-boost':'false','run.googleapis.com/execution-environment':'gen2'}},spec:{serviceAccountName:sa,containerConcurrency:api?4:1,timeoutSeconds:api?45:180,containers:[{image:env.TOMNY_RUNTIME_IMAGE,command:['node'],args:[api?'src/server.mjs':'src/event-worker.mjs'],ports:[{containerPort:8080}],resources:{limits:{cpu:'1',memory:'512Mi'}},env:vars}]}},traffic:[{latestRevision:true,percent:100}]}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(eventManifests(process.env,process.argv[2]),null,2));
