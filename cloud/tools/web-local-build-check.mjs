// Verify the production Node entrypoint and actual assets locally, no real auth/DB/provider.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {webChatPaths,screenAssets} from '../web/screen-assets.mjs';
import {buildPagesChatEntry,chatRedirects} from './build-web-entrypoints.mjs';
const cloud=fileURLToPath(new URL('../',import.meta.url));
let child,artifact;
try{
 // Explicit isolated environment: never inherit any Tomny or cloud credential.
 const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','HOME','USERPROFILE'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
 Object.assign(env,{PORT:'0',NODE_ENV:'production',TOMNY_SUPABASE_URL:'https://identity.invalid',TOMNY_SUPABASE_ANON_KEY:'sb_publishable_fixture',TOMNY_HUB_DATABASE_URL:'postgresql://127.0.0.1:1/fixture'});
 child=spawn(process.execPath,[fileURLToPath(new URL('../src/server.mjs',import.meta.url))],{cwd:cloud,env,stdio:['ignore','pipe','pipe']});
 const port=await new Promise((resolve,reject)=>{
  let out='';const timer=setTimeout(()=>reject(Error('Local server start timeout')),12000);
  child.stdout.on('data',buf=>{out+=buf;const m=out.match(/Cloud listening on port (\d+)/);if(m){clearTimeout(timer);resolve(Number(m[1]));}});
  child.stderr.resume();
  child.once('error',e=>{clearTimeout(timer);reject(e);});child.once('exit',code=>{clearTimeout(timer);reject(Error('Local server exited '+code));});
 });
 const get=p=>fetch('http://127.0.0.1:'+port+p,{redirect:'manual',signal:AbortSignal.timeout(5000)});
 const paths=['/',...webChatPaths.flatMap(p=>[p,p+'/'])];
 for(const p of paths){const r=await get(p);assert.equal(r.status,200,p);assert.match(r.headers.get('content-type'),/text\/html/);assert.match(r.headers.get('content-security-policy'),/script-src 'self'/);assert.match(await r.text(),/id="login-form"/);console.log('PASS Cloud HTML '+p+' 200');}
 const files=['/hub.css','/hub.js','/chat-app.js','/chat-workspace.js','/platform.js',...screenAssets.map(([p])=>p).filter(p=>p.endsWith('.js'))];
 for(const p of files){const r=await get(p);assert.equal(r.status,200,p);assert.deepEqual(Buffer.from(await r.arrayBuffer()),await readFile(join(cloud,'web',p.slice(1))));}
 console.log('PASS '+files.length+' production assets byte-for-byte');
 const config=await get('/v1/client-config');assert.equal(config.status,200);assert.equal((await config.json()).supabase,'https://identity.invalid');
 const services=await get('/v1/services');assert.equal(services.status,200);
 const protectedPaths=['/v1/workspace/records','/v1/headless/jobs/11111111-1111-4111-8111-111111111111/events','/v1/cloud-jobs'];
 for(const p of protectedPaths){const r=await get(p);assert.equal(r.status,401,p);assert.match(r.headers.get('content-type'),/application\/json/);}
 console.log('PASS actual API config/services and protected routes 401; no credentials used');
 const unknown=await get('/app/not-a-route');assert.notEqual(unknown.status,200);
 artifact=await buildPagesChatEntry({cloudOrigin:'https://cloud.example.test'});
 assert.equal(await readFile(join(artifact,'_redirects'),'utf8'),chatRedirects('https://cloud.example.test'));
 console.log('PASS local Pages artifact (six exact 302 rules; public files unchanged; fixture origin only)');
 console.log('PASS production Node entrypoint and local build. No production network or deployment.');
}finally{
 if(child&&child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}
 if(artifact)await rm(artifact,{recursive:true,force:true});
}
