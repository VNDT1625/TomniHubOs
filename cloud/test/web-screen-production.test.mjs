import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createScreenRegistry} from '../web/chat-workspace.js';
import {screenNames,screenAssets} from '../web/screen-assets.mjs';
import {productionConfig,requiredApproval,exactOrigin,allowedMutation,classifyStreaming,checkQuota} from '../tools/web-production-plan.mjs';
test('each screen lazy-loads independently, once, with latest session and retry',async()=>{
 let resolve,attempts=0;const calls=[];
 const make=n=>({createScreen:()=>({init:()=>calls.push(n+':init'),setSession:v=>calls.push(n+':'+v)})});
 const registry=createScreenRegistry({a:()=>new Promise(r=>resolve=r),b:async()=>{if(++attempts===1)throw Error('offline');return make('b')}});
 registry.setSession('old');const a=registry.ensure('a');assert.equal(a,registry.ensure('a'));await Promise.resolve();assert(!registry.ready('b'));
 registry.setSession('new');resolve(make('a'));await a;assert.deepEqual(calls,['a:init','a:new']);
 await assert.rejects(registry.ensure('b'),/offline/);await registry.ensure('b');assert(registry.ready('b'));
 registry.setSession('');assert.deepEqual(calls.slice(-2),['a:','b:']);assert(!registry.has('constructor'));await assert.rejects(registry.ensure('constructor'));
});
test('all thirteen screen modules exist, export factories and serve explicit assets',async()=>{
 const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8');
 const hub=await readFile(new URL('../web/hub.js',import.meta.url),'utf8');
 assert.equal(screenNames.length,13);assert.equal(new Set(screenNames).size,13);
 for(const name of screenNames){
  const file='screen-'+name+'.js',code=await readFile(new URL('../web/'+file,import.meta.url),'utf8');
  assert(html.includes('id="'+name+'"'));assert(hub.includes("import('./"+file+"')"));
  assert(!code.includes('[REDACTED]'));assert.equal(typeof (await import('../web/'+file)).createScreen,'function');
  for(const match of code.matchAll(/\$\('([^']+)'\)/g))assert(html.includes('id="'+match[1]+'"'),name+': '+match[1]);
  assert(screenAssets.some(([path,[f]])=>path==='/'+file&&f===file));
 }
 assert.doesNotMatch(hub,/from '\.\/platform\.js'/);
 const server=await readFile(new URL('../src/server.mjs',import.meta.url),'utf8');assert.match(server,/\.\.\.screenAssets/);
});
test('production preflight is opt-in, exact HTTPS origins and channel required',()=>{
 const env={TOMNY_WEB_PROD_APPROVAL:requiredApproval,TOMNY_WEB_PROD_ORIGIN:'https://example.test',TOMNY_WEB_PROD_AUTH_ORIGIN:'https://auth.example.test',TOMNY_WEB_PROD_EMAIL:'fixture@example.test',TOMNY_WEB_PROD_PASSWORD:'fixture',TOMNY_WEB_PROD_CHANNEL_ID:'11111111-1111-4111-8111-111111111111'};
 assert.throws(()=>productionConfig({}));assert.equal(productionConfig(env).origin,'https://example.test');
 assert.throws(()=>productionConfig({...env,TOMNY_WEB_PROD_APPROVAL:'no'}));
 assert.throws(()=>productionConfig({...env,TOMNY_WEB_PROD_CHANNEL_ID:''}));
 for(const value of ['http://example.test','https://example.test/path','https://user@example.test','https://example.test/?a=1'])assert.throws(()=>exactOrigin(value));
});
test('production mutation allowlist does not permit billing, arbitrary tool or device revocation',()=>{
 const origin='https://example.test',auth='https://auth.example.test',check=(path,method)=>allowedMutation(origin+path,method,origin,auth);
 assert(check('/v1/cloud-jobs','POST'));assert(check('/v1/local-agent/jobs','POST'));assert(check('/v1/workspace/records','PUT'));
 assert(!check('/v1/managed/compute/accept','POST'));assert(!check('/v1/oauth-mcp/x/call','POST'));assert(!check('/v1/agent-connect/devices/id','DELETE'));assert(!allowedMutation('https://other.test/v1/cloud-jobs','POST',origin,auth));
});
test('stream state/final is distinct from real partial text and quota settlement is required',()=>{
 const final={id:'j',state:'completed'};
 assert.deepEqual(classifyStreaming([{jobId:'j',state:'running'},{jobId:'j',state:'completed',partialResult:'final'}],final),{transport:true,partial:false,terminal:true});
 assert.equal(classifyStreaming([{jobId:'j',state:'running',partialResult:'a'}],final).partial,true);
 assert.equal(classifyStreaming([{jobId:'other',state:'running',partialResult:'a'}],final).transport,false);
 const before={configured:true,remainingSeconds:100},after={configured:true,remainingSeconds:95,activeTasks:0,reservedSeconds:0};
 assert.equal(checkQuota(before,after),5);assert.throws(()=>checkQuota(before,{...after,reservedSeconds:1}));assert.throws(()=>checkQuota(before,{...after,remainingSeconds:101}));
});
