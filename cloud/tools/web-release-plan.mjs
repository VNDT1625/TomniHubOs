// Read-only release preparation. No upload or production mutation.
import {config} from '../src/config.mjs';
import {chatRedirects,verifyCloudOrigin,buildPagesChatEntry} from './build-web-entrypoints.mjs';
import {runtimeConfig} from '../runtime/worker-client.mjs';
import {eventConfig} from '../src/event-headless.mjs';
import {textConfig} from '../src/intelligence.mjs';
import {pathToFileURL} from 'node:url';
export function environmentStatus(env){
 const required=['TOMNY_SUPABASE_URL','TOMNY_SUPABASE_ANON_KEY','TOMNY_HUB_DATABASE_URL','TOMNY_CLOUD_ORIGIN'];
 const missing=required.filter(k=>!env[k]),invalid=[];
 if(!missing.length){
  try{const c=config(env);chatRedirects(c.publicOrigin);const db=new URL(c.database);if(!['postgres:','postgresql:'].includes(db.protocol)||!db.hostname)invalid.push('TOMNY_HUB_DATABASE_URL');}
  catch{invalid.push('Cloud configuration format');}
 }
 if(env.TOMNY_EVENT_HEADLESS_ENABLED==='true'&&env.TOMNY_CLOUD_WORKER_ENABLED==='true')invalid.push('Worker modes must be exclusive');
 if(env.TOMNY_EVENT_HEADLESS_ENABLED==='true')for(const k of ['TOMNY_TASKS_PROJECT','TOMNY_TASKS_REGION','TOMNY_TASKS_QUEUE','TOMNY_TASKS_INVOKER','TOMNY_EVENT_WORKER_ORIGIN'])if(!env[k])missing.push(k);
 if(env.TOMNY_HEADLESS_PILOT_ENABLED==='true'){
  for(const k of ['TOMNY_HEADLESS_SERVICE_ORIGIN','TOMNY_HEADLESS_PILOT_ACCOUNT'])if(!env[k])missing.push(k);
  if(env.TOMNY_EVENT_HEADLESS_ENABLED!=='true'&&!env.TOMNY_HEADLESS_SERVICE_KEY)missing.push('TOMNY_HEADLESS_SERVICE_KEY');
 }
 if(env.TOMNY_TEXT_PILOT_ENABLED==='true'){
  for(const k of ['TOMNY_TEXT_API_ORIGIN','TOMNY_TEXT_MODEL','TOMNY_TEXT_PILOT_ACCOUNTS','TOMNY_TEXT_DAILY_CALLS'])if(!env[k])missing.push(k);
  if(env.TOMNY_EVENT_HEADLESS_ENABLED!=='true'&&!env.TOMNY_TEXT_API_KEY)missing.push('TOMNY_TEXT_API_KEY');
 }
 if(!missing.length){
  try{eventConfig(env);}catch{invalid.push('Event queue configuration format');}
  try{runtimeConfig(env,{dispatchOnly:env.TOMNY_EVENT_HEADLESS_ENABLED==='true'});}catch{invalid.push('Headless runtime configuration format');}
  try{textConfig(env,{headlessOnly:env.TOMNY_EVENT_HEADLESS_ENABLED==='true'});}catch{invalid.push('Text pilot configuration format');}
 }
 return {ready:!missing.length&&!invalid.length,missing,invalid};
}
export function redirectMap(origin){
 return new Map(chatRedirects(origin).trim().split('\n').map(line=>{const [path,target,status]=line.split(' ');return [path,{target,status:Number(status)}];}));
}
export async function verifyPublicRedirects(origin,request=fetch,publicOrigin='https://omni-mcp.xyz'){
 const map=redirectMap(origin);
 for(const [path,expected] of map){
  const r=await request(publicOrigin+path,{method:'GET',redirect:'manual',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000)});
  if(r.status!==expected.status||r.headers.get('location')!==expected.target)throw Error('Public '+path+' redirect mismatch (HTTP '+r.status+')');
 }
 return {count:map.size};
}
export async function prepareRelease(origin){
 await verifyCloudOrigin(origin);
 return buildPagesChatEntry({cloudOrigin:origin});
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [mode,origin,...rest]=process.argv.slice(2);
 try{
  if(rest.length)throw Error('Unexpected arguments');
  if(mode==='--check-env'&&!origin){
   const result=environmentStatus(process.env);console.log(JSON.stringify(result));if(!result.ready)process.exitCode=1;
  }else if(mode==='--prepare'&&origin){
   const dir=await prepareRelease(origin);console.log('PAGES_ARTIFACT='+dir);console.log('Project tomny; confirm production branch in dashboard before manual upload. No deployment performed.');
  }else if(mode==='--verify-public'&&origin){
   await verifyCloudOrigin(origin);const result=await verifyPublicRedirects(origin);console.log('PASS '+result.count+' exact public redirects and healthy Cloud login origin');
  }else throw Error('Usage: --check-env | --prepare <approved HTTPS origin> | --verify-public <approved HTTPS origin>');
 }catch{console.error('BLOCKED: release readiness or verification failed; no deployment performed. Run build-web-entrypoints.mjs --verify-origin for route diagnostics.');process.exitCode=1;}
}
