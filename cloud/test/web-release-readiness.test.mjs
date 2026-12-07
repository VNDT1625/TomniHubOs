import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {environmentStatus,redirectMap,verifyPublicRedirects} from '../tools/web-release-plan.mjs';
import {dockerRunArgs,verifyImageHttp} from '../tools/web-docker-smoke.mjs';
import {screenAssets} from '../web/screen-assets.mjs';
const origin='https://cloud.example.test',site='https://omni-mcp.xyz';
const fixture={TOMNY_SUPABASE_URL:'https://identity.invalid',TOMNY_SUPABASE_ANON_KEY:'sb_publishable_fixture',TOMNY_HUB_DATABASE_URL:'postgresql://127.0.0.1:1/fixture',TOMNY_CLOUD_ORIGIN:origin};
test('release env checks names only and rejects missing, privileged key, wrong origin, conflicting worker modes',()=>{
 assert.deepEqual(environmentStatus(fixture),{ready:true,missing:[],invalid:[]});
 assert(environmentStatus({}).missing.includes('TOMNY_HUB_DATABASE_URL'));
 assert(!environmentStatus({...fixture,TOMNY_SUPABASE_ANON_KEY:'invalid-fixture'}).ready);
 assert(!environmentStatus({...fixture,TOMNY_CLOUD_ORIGIN:site}).ready);
 assert(!environmentStatus({...fixture,TOMNY_EVENT_HEADLESS_ENABLED:'true',TOMNY_CLOUD_WORKER_ENABLED:'true'}).ready);
 assert(environmentStatus({...fixture,TOMNY_HEADLESS_PILOT_ENABLED:'true'}).missing.includes('TOMNY_HEADLESS_SERVICE_KEY'));
 assert(!JSON.stringify(environmentStatus(fixture)).includes('postgresql:'));
 const headless={...fixture,TOMNY_HEADLESS_PILOT_ENABLED:'true',TOMNY_HEADLESS_SERVICE_ORIGIN:'https://worker.example.test',TOMNY_HEADLESS_PILOT_ACCOUNT:'11111111-1111-4111-8111-111111111111',TOMNY_HEADLESS_SERVICE_KEY:'fixture'.repeat(6)};
 assert(environmentStatus(headless).ready);
 assert(!environmentStatus({...headless,TOMNY_HEADLESS_AUTH_MODE:'cloud-run'}).ready);
 assert(environmentStatus({...fixture,TOMNY_TEXT_PILOT_ENABLED:'true'}).missing.includes('TOMNY_TEXT_DAILY_CALLS'));
});
test('six exact redirects preserve destination and never accept cross-origin or redirect chains',async()=>{
 const map=redirectMap(origin);assert.equal(map.size,6);assert(!map.has('/privacy/'));assert(!map.has('/v1/cloud-jobs'));
 const req=async(url,options)=>{assert.equal(options.redirect,'manual');assert.equal(options.credentials,'omit');const u=new URL(url);assert.equal(u.origin,site);const rule=map.get(u.pathname);return new Response('',{status:rule.status,headers:{location:rule.target}});};
 assert.deepEqual(await verifyPublicRedirects(origin,req),{count:6});
 for(const status of [404,502,301,200])await assert.rejects(verifyPublicRedirects(origin,async()=>new Response('',{status})),/redirect mismatch/);
 await assert.rejects(verifyPublicRedirects(origin,async()=>new Response('',{status:302,headers:{location:'https://other.example.test/login'}})),/redirect mismatch/);
});
test('Docker launch only publishes loopback and uses fixed nonfunctional fixtures, no inherited secrets',()=>{
 const args=dockerRunArgs('test-image','test-container');
 assert(args.includes('127.0.0.1::8080'));assert(args.includes('--read-only'));assert(args.includes('--rm'));assert(args.includes('TOMNY_SUPABASE_URL=https://identity.invalid'));assert(!args.includes('--env-file'));assert(!args.includes('--privileged'));
});
test('API image includes every direct local dependency of worker-client and all web assets',async()=>{
 const docker=await readFile(new URL('../Dockerfile',import.meta.url),'utf8');
 const worker=await readFile(new URL('../runtime/worker-client.mjs',import.meta.url),'utf8');
 assert.match(docker,/COPY web \.\/web/);
 assert.match(docker,/COPY runtime\/worker-client\.mjs \.\/runtime\/worker-client\.mjs/);
 for(const m of worker.matchAll(/from ['"]\.\/([^'"]+)['"]/g)){
  const name=m[1];assert(docker.includes('COPY runtime/'+name+' ./runtime/'+name),'Missing image dependency '+name);
  await readFile(new URL('../runtime/'+name,import.meta.url));
 }
});
test('Docker HTTP smoke expects login and all screen assets, denies anonymous API',async()=>{
 const request=async url=>{const p=new URL(url).pathname;if(p==='/v1/client-config')return Response.json({supabase:'https://identity.invalid'});if(p.startsWith('/v1/'))return Response.json({error:'Unauthorized'},{status:401});if(p.endsWith('.js')||p.endsWith('.css'))return new Response('',{headers:{'content-type':p.endsWith('.css')?'text/css':'text/javascript'}});return new Response('<form id="login-form"></form>',{headers:{'content-type':'text/html'}});};
 const result=await verifyImageHttp('http://127.0.0.1:12345',request);assert.equal(result.html,7);assert.equal(result.assets,5+screenAssets.filter(([p])=>p.endsWith('.js')).length);
 await assert.rejects(verifyImageHttp('http://127.0.0.1:12345',async()=>new Response('',{status:502})));
});
