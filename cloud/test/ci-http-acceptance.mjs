// CI integration: actual Linux API, event worker and runtime service; mock identity/queue/model.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {fork} from 'node:child_process';
import {dispatchPending,pendingRequest,newConversation} from '../web/chat-workspace.js';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import pg from 'pg';
const url=new URL(process.env.TOMNY_CLOUD_TEST_DATABASE_URL);
assert.equal(process.platform,'linux');assert.equal(url.hostname,'127.0.0.1');assert.equal(url.username,'tomny_test');assert.equal(url.pathname,'/tomny_test');
const schema='ci_http_'+randomUUID().replaceAll('-','');
const db=new pg.Pool({connectionString:url.href,max:2});db.on('error',()=>{});
const owner=randomUUID(),other=randomUUID(),credential=randomBytes(32).toString('hex');
const children=[],servers=[],tasks=new Map();let calls=0,attempts=0,held=false,created=false,receiptElapsed=null,runtimeOrigin=null;
const root=fileURLToPath(new URL('../',import.meta.url));
// Use the migration entrypoint's ordered list instead of maintaining a duplicate.
const migrationSource=await readFile(new URL('../src/migrate.mjs',import.meta.url),'utf8');
const list=[...migrationSource.matchAll(/'([0-9]{3}_[a-z_]+\.sql)'/g)].map(m=>m[1]);
assert.equal(list.length,20);assert.equal(new Set(list).size,list.length);
async function bind(handler){const s=createServer(handler);servers.push(s);await new Promise((ok,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',ok)});return 'http://127.0.0.1:'+s.address().port;}
async function port(){const s=createServer();await new Promise(ok=>s.listen(0,'127.0.0.1',ok));const p=s.address().port;await new Promise(ok=>s.close(ok));return p;}
function send(r,status,data){r.writeHead(status,{'content-type':'application/json'});r.end(JSON.stringify(data));}
async function read(q){const a=[];let n=0;for await(const b of q){n+=b.length;assert(n<262144);a.push(b);}return JSON.parse(Buffer.concat(a));}
async function http(origin,path,method='GET',body,token,extra={}){const h={...extra};if(body!==undefined)h['content-type']='application/json';if(token)h.authorization='Bearer '+token;const r=await fetch(origin+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(45000)});const raw=await r.text();let value;try{value=JSON.parse(raw)}catch{}return {status:r.status,value};}
function launch(file,env){const p=fork(fileURLToPath(new URL('../'+file,import.meta.url)),[],{cwd:root,env,execArgv:['--import',new URL('./ci-http-preload.mjs',import.meta.url).href],stdio:['ignore','pipe','pipe','ipc']});children.push(p);p.stdout.resume();p.stderr.on('data',b=>{const markers=b.toString().match(/(?:ERR_[A-Z_]+|AssertionError|TypeError|SyntaxError|EADDRINUSE|Runtime binary provenance mismatch|Runtime binary digest mismatch)/g);if(markers)console.log(file,'diagnostics',markers.join(','));});return p;}
async function ready(origin,p,token){for(let i=0;i<60;i++){if(p.exitCode!==null)throw Error('service exited: '+p.exitCode);try{if((await http(origin,'/health','GET',undefined,token)).status===200)return;}catch{}await sleep(250);}throw Error('health timeout');}
const counts=async id=>(await db.query('SELECT reserved_seconds,charged_seconds,state FROM '+schema+'.hub_compute_holds WHERE job_id=$1',[id])).rows;
try{
 await db.query('CREATE SCHEMA '+schema);created=true;
 const c=await db.connect();try{await c.query('SET search_path TO '+schema);for(const f of list)await c.query(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));await c.query("INSERT INTO hub_compute_plans(id,monthly_compute_seconds,trial_compute_seconds,trial_days,max_task_seconds,max_concurrent_tasks) VALUES('ci-plan',100,60,30,60,1)");}finally{await c.query('RESET search_path');c.release();}
 const fixture=await bind(async(q,r)=>{try{
  if(q.url==='/auth/v1/user'){const id=q.headers.authorization==='Bearer ci-owner'?owner:q.headers.authorization==='Bearer ci-other'?other:null;return send(r,id?200:401,id?{id}:{error:'unauthorized'});}
  if(q.url==='/v2/projects/tomny-test-project/locations/asia-southeast1/queues/ci-test/tasks'){const {task}=await read(q);attempts++;const v=JSON.parse(Buffer.from(task.httpRequest.body,'base64'));assert(['run','expire'].includes(v.action));assert.equal(task.httpRequest.url,'https://worker-test.run.app/internal/headless');if(tasks.has(task.name))return send(r,409,{});tasks.set(task.name,{v,scheduleTime:task.scheduleTime});return send(r,200,{});}
    if(q.url==='/v1/run'){
   assert(runtimeOrigin); const v=await read(q);
   const response=await fetch(runtimeOrigin+'/v1/run',{method:'POST',headers:{authorization:q.headers.authorization,'content-type':'application/json','x-serverless-authorization':q.headers['x-serverless-authorization']},body:JSON.stringify(v),redirect:'error',signal:AbortSignal.timeout(40000)});
   const result=await response.json(); if(response.ok){assert(Number.isSafeInteger(result.elapsedMs));receiptElapsed=result.elapsedMs;}
   return send(r,response.status,result);
  }
  if(q.url==='/v1/chat/completions'){const v=await read(q);assert.equal(v.model,'ci-model');assert(v.messages.some(m=>m.role==='user'&&m.content.includes('ci-http-chain')));const rows=(await db.query('SELECT reserved_seconds,charged_seconds,state FROM '+schema+'.hub_compute_holds')).rows;assert.deepEqual(rows,[{reserved_seconds:60,charged_seconds:null,state:'held'}]);held=true;assert.equal(++calls,1);const b={id:'chatcmpl-ci',object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),model:v.model};r.writeHead(200,{'content-type':'text/event-stream'});for(const choice of [{delta:{role:'assistant',content:'Linux HTTP chain verified.'},finish_reason:null},{delta:{},finish_reason:'stop'}])r.write('data: '+JSON.stringify({...b,choices:[{index:0,...choice}]})+'\n\n');return r.end('data: [DONE]\n\n');}
  send(r,404,{});
 }catch{if(!r.headersSent)send(r,400,{error:'fixture rejected'});else r.destroy();}});
 const rp=await port(),wp=await port(),ap=await port(),runtime='http://127.0.0.1:'+rp,worker='http://127.0.0.1:'+wp,api='http://127.0.0.1:'+ap;
  assert.equal(new Set([rp,wp,ap]).size,3);runtimeOrigin=runtime;
 const env={PATH:process.env.PATH,HOME:process.env.HOME,TOMNY_CI_HTTP:'1',TOMNY_CI_SCHEMA:schema,TOMNY_CI_FIXTURE:fixture,TOMNY_CI_RUNTIME:fixture,TOMNY_CLOUD_TEST_DATABASE_URL:url.href,
 TOMNY_SUPABASE_URL:'https://auth.invalid',TOMNY_SUPABASE_ANON_KEY:'sb_publishable_ci',TOMNY_HUB_DATABASE_URL:url.href,
 TOMNY_EVENT_HEADLESS_ENABLED:'true',TOMNY_TASKS_PROJECT:'tomny-test-project',TOMNY_TASKS_REGION:'asia-southeast1',TOMNY_TASKS_QUEUE:'ci-test',TOMNY_TASKS_INVOKER:'dispatch@tomny-test-project.iam.gserviceaccount.com',TOMNY_EVENT_WORKER_ORIGIN:'https://worker-test.run.app',
 TOMNY_TEXT_PILOT_ENABLED:'true',TOMNY_TEXT_API_ORIGIN:'https://model.invalid',TOMNY_TEXT_MODEL:'ci-model',TOMNY_TEXT_PILOT_ACCOUNTS:owner,TOMNY_TEXT_DAILY_CALLS:'20',TOMNY_HEADLESS_PILOT_ENABLED:'true',TOMNY_HEADLESS_SERVICE_ORIGIN:'https://runtime-test.run.app',TOMNY_HEADLESS_AUTH_MODE:'cloud-run',TOMNY_HEADLESS_PILOT_ACCOUNT:owner,TOMNY_COMPUTE_ENTITLEMENTS_ENABLED:'true',TOMNY_COMPUTE_TRIAL_PLAN:'ci-plan'};
 const runtimeChild=launch('runtime/service.mjs',{...env,PORT:String(rp),TOMNY_RUNTIME_SERVICE_ENABLED:'true',TOMNY_HEADLESS_BINARY_DIR:fileURLToPath(new URL('../runtime/release/',import.meta.url)),TOMNY_HEADLESS_SERVICE_KEY:credential,TOMNY_TEXT_API_KEY:'mock-ci'});
 const workerChild=launch('src/event-worker.mjs',{...env,PORT:String(wp),TOMNY_EVENT_WORKER_PRIVATE:'true',TOMNY_HEADLESS_SERVICE_KEY:credential});
 const apiChild=launch('src/server.mjs',{...env,PORT:String(ap),TOMNY_LOCAL_AGENT_CHANNEL_ENABLED:'true'});
 await Promise.all([ready(runtime,runtimeChild,credential),ready(worker,workerChild),ready(api,apiChild)]);
 assert.equal((await http(runtime,'/health')).status,401);assert.equal((await http(api,'/v1/account')).status,401);console.log('PASS Linux production service + API + Worker HTTP health/auth');
  const account=async(path,method,body)=>{const r=await http(api,path,method,body,'ci-owner');assert(r.status<300,path+' '+r.status);return r.value;};
 const device=await account('/v1/agent-connect/devices','POST',{platform:'desktop',name:'CI desktop'});
 const sessionId=randomUUID(),localKey='tnj1_'+randomBytes(32).toString('base64url');
 const channel=await account('/v1/local-agent/channels','POST',{deviceId:device.device.id,sessionId,credentialHash:createHash('sha256').update(localKey).digest('hex')});
 const conversation=newConversation(randomUUID());
 conversation.data.pending=pendingRequest('local-agent','Local fixture task',randomUUID(),channel.id);
 const job=await dispatchPending(account,conversation);
 assert.equal((await dispatchPending(account,conversation)).id,job.id);
 const route='/v1/local-agent-channel/'+channel.id;
 const deviceCall=(action,body,key=localKey)=>http(api,route+'/'+action,'POST',body,key);
 assert.equal((await deviceCall('claim',{sessionId},device.credential)).status,401);
 assert.equal((await deviceCall('claim',{sessionId:randomUUID()})).status,403);
 assert.equal((await deviceCall('claim',{sessionId})).value.job.request_id,conversation.data.pending.requestId);
 assert.equal((await deviceCall('claim',{sessionId})).value.job,null);
 const history=async()=>(await account('/v1/local-agent/jobs/'+conversation.id,'GET')).items;
 assert.equal((await history())[0].state,'running');
 const finish={sessionId,jobId:job.id,requestId:conversation.data.pending.requestId,state:'completed',result:'Local fixture result'};
 for(let i=0;i<2;i++)assert.equal((await deviceCall('finish',finish)).status,200);
 assert.equal((await history()).length,1);assert.equal((await history())[0].result,finish.result);
 assert.equal((await deviceCall('disable',{sessionId})).status,200);
 assert.equal((await deviceCall('claim',{sessionId})).status,401);
 console.log('PASS Web dispatch and HTTP Local channel, running/completed, duplicate receipt, wrong session and revoked credential');
 const input={kind:'headless',requestId:randomUUID(),conversationId:randomUUID(),prompt:'ci-http-chain',confirmEgress:true};
 const [a,b]=await Promise.all([http(api,'/v1/cloud-jobs','POST',input,'ci-owner'),http(api,'/v1/cloud-jobs','POST',input,'ci-owner')]);
 assert.equal(a.status,202);assert.equal(b.status,202);assert.equal(a.value.id,b.value.id);const id=a.value.id;assert.equal(tasks.size,2);assert.equal(attempts,4);
 assert.equal((await db.query('SELECT count(*)::int n FROM '+schema+'.hub_cloud_jobs')).rows[0].n,1);console.log('PASS duplicate admission 202/202; 1 job; 2 named tasks; 4 queue attempts');
 const run=[...tasks.values()].find(t=>t.v.action==='run');await sleep(Math.max(0,Date.parse(run.scheduleTime)-Date.now()+100));
 const headers={'x-cloudtasks-queuename':'ci-test'};
 const w=await http(worker,'/internal/headless','POST',run.v,undefined,headers);assert.equal(w.status,204);assert(held);assert.equal(calls,1);
 const result=await http(api,'/v1/cloud-jobs/'+id,'GET',undefined,'ci-owner');assert.equal(result.status,200);assert.equal(result.value.state,'completed');assert.match(result.value.result,/Linux HTTP chain verified/);
 assert.equal((await http(api,'/v1/cloud-jobs/'+id,'GET',undefined,'ci-other')).status,404);
 const saved=await db.query('SELECT state,result FROM '+schema+'.hub_runtime_receipts WHERE job_id=$1',[id]);
  assert.deepEqual(saved.rows,[{state:'completed',result:result.value.result}]);
  const h=await counts(id);assert.equal(h.length,1);assert.equal(h[0].reserved_seconds,60);assert.equal(h[0].state,'settled');assert(Number.isSafeInteger(receiptElapsed)&&receiptElapsed>=0&&receiptElapsed<=60000);assert.equal(h[0].charged_seconds,Math.max(1,Math.ceil(receiptElapsed/1000)));console.log('PASS runtime HTTP real Linux Core/CLI + SSE mock; reserve 60s; runtime '+receiptElapsed+'ms; charge '+h[0].charged_seconds+'s; owner 200/other 404');
 assert.equal((await http(worker,'/internal/headless','POST',run.v,undefined,headers)).status,204);assert.equal((await http(api,'/v1/cloud-jobs','POST',input,'ci-owner')).status,202);
 assert.deepEqual(await counts(id),h);assert.equal(calls,1);assert.equal((await db.query('SELECT sum(calls)::int n FROM '+schema+'.hub_cloud_usage')).rows[0].n,1);console.log('PASS duplicate execution/settlement: one mock call, one hold, usage 1');
}catch(e){console.error('FAIL Linux HTTP acceptance',e.name,e.code||'',e.message);process.exitCode=1;}
finally{
 for(const p of children){if(p.exitCode===null){await new Promise(ok=>{const t=setTimeout(()=>{p.kill('SIGKILL');ok()},3000);p.once('exit',()=>{clearTimeout(t);ok()});p.kill();});}}
 for(const s of servers){s.closeAllConnections();await new Promise(ok=>s.close(ok));}
 if(created){await db.query('DROP SCHEMA '+schema+' CASCADE');assert.equal((await db.query('SELECT count(*)::int n FROM pg_namespace WHERE nspname=$1',[schema])).rows[0].n,0);console.log('PASS disposable schema cleanup');}
 await db.end();
}
