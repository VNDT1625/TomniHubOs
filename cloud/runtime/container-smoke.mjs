// CI-only: validate the actual Linux release image, no cloud or model calls.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
const name='tomny-runtime-smoke-'+randomBytes(8).toString('hex');
const key=randomBytes(32).toString('hex');
function docker(args){return execFileSync('docker',args,{encoding:'utf8',timeout:30000});}
try{
 docker(['run','-d','--name',name,'--network','none','--read-only','--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--memory','2g','--cpus','2','--pids-limit','128','-e','TOMNY_RUNTIME_SERVICE_ENABLED=true','-e','TOMNY_HEADLESS_SERVICE_KEY='+key,'-e','TOMNY_TEXT_API_ORIGIN=https://example.invalid','-e','TOMNY_TEXT_MODEL=smoke-test','-e','TOMNY_TEXT_API_KEY=local-smoke-only','-e','PORT=8090','tomny-headless:ci','node','runtime/service.mjs']);
 const probe=`const a=await fetch('http://127.0.0.1:8090/health');if(a.status!==401)process.exit(1);const h=await fetch('http://127.0.0.1:8090/health',{headers:{authorization:'Bearer '+process.env.TOMNY_HEADLESS_SERVICE_KEY}});if(!h.ok||!(await h.json()).configured)process.exit(2);const b=await fetch('http://127.0.0.1:8090/v1/run',{method:'POST',headers:{authorization:'Bearer '+process.env.TOMNY_HEADLESS_SERVICE_KEY,'content-type':'application/json'},body:JSON.stringify({model:'wrong',prompt:'test'})});if(b.status!==400)process.exit(3);`;
 let passed=false;
 for(let i=0;i<20;i++){try{docker(['exec',name,'node','--input-type=module','-e',probe]);passed=true;break;}catch{await new Promise(r=>setTimeout(r,500));}}
 assert.ok(passed,'Container health/auth/request validation failed');
 console.log('Linux container startup, auth and invalid-request checks passed; no model calls.');
}finally{try{docker(['rm','-f',name]);}catch{}}
