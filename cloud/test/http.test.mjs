import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {generateKeyPairSync,sign} from 'node:crypto';
test('public web, signed catalog, update metadata and protected routes over HTTP',{timeout:15000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'tomny-cloud-http-'));
  let child;
  try{
    const {privateKey,publicKey}=generateKeyPairSync('ed25519');
    const raw=Buffer.from(JSON.stringify({revision:5,releases:[{product:'tomny-desktop',name:'Test release',kind:'desktop',platform:'windows',arch:'x64',version:'1.0.0',channel:'stable',state:'published',url:'https://downloads.example.com/test.exe',sha256:'a'.repeat(64),sha512:Buffer.alloc(64,1).toString('base64'),bytes:100,publishedAt:'2026-12-01T00:00:00Z'}]}));
    const manifest=join(dir,'manifest.json'),sig=join(dir,'manifest.sig'),key=join(dir,'public.pem');
    await Promise.all([writeFile(manifest,raw),writeFile(sig,sign(null,raw,privateKey).toString('base64')),writeFile(key,publicKey.export({type:'spki',format:'pem'}))]);
    child=spawn(process.execPath,[fileURLToPath(new URL('../src/server.mjs',import.meta.url))],{env:{...process.env,PORT:'0',TOMNY_SUPABASE_URL:'https://identity.example.com',TOMNY_SUPABASE_ANON_KEY:'sb_publishable_test',TOMNY_HUB_DATABASE_URL:'postgresql://127.0.0.1:1/test',TOMNY_STORE_ORIGIN:'',TOMNY_STORE_CHECKOUT_ORIGINS:'',TOMNY_CLOUD_ADMIN_ACCOUNTS:'',TOMNY_CLOUD_WORKER_ENABLED:'false',TOMNY_CLOUD_FISHING_ENABLED:'false',TOMNY_OBJECT_STORAGE_ENABLED:'false',TOMNY_GITHUB_CONNECTOR_ENABLED:'false',TOMNY_OAUTH_MCP_ENABLED:'false',TOMNY_MANAGED_AUTHORITY_ENABLED:'false',TOMNY_TEXT_PILOT_ENABLED:'false',TOMNY_PUSH_ENABLED:'false',TOMNY_DISTRIBUTION_ORIGIN:'',TOMNY_CLOUD_ORIGIN:'https://cloud.example.com',TOMNY_RELEASE_MANIFEST:manifest,TOMNY_RELEASE_SIGNATURE:sig,TOMNY_RELEASE_PUBLIC_KEY:key,TOMNY_RELEASE_ORIGINS:'https://downloads.example.com'},stdio:['ignore','pipe','pipe']});
    const port=await new Promise((resolve,reject)=>{
      let out='',err='';const timer=setTimeout(()=>reject(Error('Cloud did not start: '+err)),6000);
      child.stdout.on('data',b=>{out+=b;const m=out.match(/Cloud listening on port (\d+)/);if(m){clearTimeout(timer);resolve(Number(m[1]));}});
      child.stderr.on('data',b=>{err+=b;});
      child.once('exit',code=>{clearTimeout(timer);reject(Error('Cloud exited '+code+': '+err));});
      child.once('error',e=>{clearTimeout(timer);reject(e);});
    });
    const get=path=>fetch('http://127.0.0.1:'+port+path,{signal:AbortSignal.timeout(3000)});
    for(const route of ['/','/store','/developer','/distribution']){const response=await get(route);assert.equal(response.status,200);assert.match(await response.text(),/<section id="distribution">/);assert.match(response.headers.get('content-security-policy'),/script-src 'self'/);}
    const js=await get('/platform.js');assert.equal(js.status,200);assert.match(await js.text(),/createScreenContext/);const screen=await get('/screen-store.js');assert.equal(screen.status,200);assert.match(await screen.text(),/catalogRefresh/);
    const releases=await (await get('/v1/distribution/releases?channel=stable')).json();assert.equal(releases.revision,5);assert.equal(releases.items[0].version,'1.0.0');
    const feed=await get('/updates/stable/latest.yml');assert.equal(feed.status,200);assert.equal((await feed.json()).version,'1.0.0');
    assert.equal((await get('/updates/beta/latest.yml')).status,404);
    for(const route of ['/v1/store/catalog','/v1/workspace/records','/v1/tasks','/v1/cloud-jobs','/v1/intelligence/models','/v1/workspace/files','/v1/headless/jobs/11111111-1111-1111-1111-111111111111/events','/v1/local-agent/permission-history','/v1/notifications','/v1/schedules','/v1/admin/overview','/v1/account/capabilities','/v1/device-assignments','/v1/workspace/snapshot?kind=note','/v1/fishing/events','/v1/fishing/rank','/v1/workspace/objects','/v1/connectors','/v1/connectors/github/repos','/v1/workflows','/v1/push/devices/11111111-1111-1111-1111-111111111111'])assert.equal((await get(route)).status,401);
        const worker=await get('/health/worker');assert.equal(worker.status,503);assert.deepEqual(await worker.json(),{configured:false,online:false});
    await writeFile(sig,'invalid');
    assert.equal((await get('/v1/distribution/releases')).status,503);
  }finally{
    if(child&&child.exitCode===null){const done=once(child,'exit');child.kill();await done;}
    await rm(dir,{recursive:true,force:true});
  }
});
