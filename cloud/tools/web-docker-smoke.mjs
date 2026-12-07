// Local image verification only: loopback binding, disposable fixture, no real DB/auth/provider.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {webChatPaths,screenAssets} from '../web/screen-assets.mjs';
export function dockerRunArgs(image,name){
 return ['run','-d','--rm','--name',name,'--read-only','--tmpfs','/tmp','--cap-drop','ALL','--security-opt','no-new-privileges','-p','127.0.0.1::8080',
 '-e','PORT=8080','-e','NODE_ENV=production','-e','TOMNY_SUPABASE_URL=https://identity.invalid','-e','TOMNY_SUPABASE_ANON_KEY=sb_publishable_fixture','-e','TOMNY_HUB_DATABASE_URL=postgresql://127.0.0.1:1/fixture',image];
}
export async function verifyImageHttp(origin,request=fetch){
 const get=path=>request(origin+path,{redirect:'manual',signal:AbortSignal.timeout(5000)});
 for(const path of ['/',...webChatPaths.flatMap(p=>[p,p+'/'])]){
  const r=await get(path);assert.equal(r.status,200,path);assert.match(r.headers.get('content-type')??'',/text\/html/);assert.match(await r.text(),/id="login-form"/);
 }
 const assets=['/hub.js','/hub.css','/chat-app.js','/chat-workspace.js','/platform.js',...screenAssets.map(([p])=>p).filter(p=>p.endsWith('.js'))];
 for(const p of assets){const r=await get(p);assert.equal(r.status,200,p);assert.match(r.headers.get('content-type')??'',p.endsWith('.css')?/text\/css/:/javascript/);await r.arrayBuffer();}
 for(const p of ['/v1/workspace/records','/v1/headless/jobs/11111111-1111-4111-8111-111111111111/events']){const r=await get(p);assert.equal(r.status,401,p);assert.match(r.headers.get('content-type')??'',/application\/json/);}
 const cfg=await get('/v1/client-config');assert.equal(cfg.status,200);assert.equal((await cfg.json()).supabase,'https://identity.invalid');
 return {html:7,assets:assets.length,protected:2};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const cwd=fileURLToPath(new URL('../',import.meta.url)),name='tomny-web-smoke-'+randomUUID(),image='tomny-web-smoke:local';
 const docker=(args,timeout=30000)=>{const r=spawnSync('docker',args,{cwd,encoding:'utf8',timeout,stdio:['ignore','pipe','pipe']});if(r.error||r.status!==0)throw Error('Docker '+args[0]+' failed');return r.stdout.trim();};
 let started=false;
 try{
  docker(['info','--format','{{.ServerVersion}}']);
  docker(['build','--platform','linux/amd64','-t',image,'.'],300000);
  docker(dockerRunArgs(image,name));started=true;
  const binding=docker(['port',name,'8080/tcp']);const m=binding.match(/^127\.0\.0\.1:(\d+)$/);assert(m,'Expected loopback-only binding');
  const origin='http://127.0.0.1:'+m[1];let ready=false;
  for(let i=0;i<30;i++){try{const r=await fetch(origin+'/login',{signal:AbortSignal.timeout(1000)});if(r.status===200){ready=true;break;}}catch{}await sleep(500);}
  assert(ready,'Image login startup timeout');console.log('PASS Docker image '+JSON.stringify(await verifyImageHttp(origin)));
 }catch(e){console.error('BLOCKED/FAIL: '+e.message);process.exitCode=1;}
 finally{if(started)try{docker(['rm','-f',name]);}catch{console.error('Cleanup: inspect only disposable container '+name);process.exitCode=1;}}
}
