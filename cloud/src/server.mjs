import { createServer } from 'node:http';
import {screenAssets} from '../web/screen-assets.mjs';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { config, deviceName, publicDevice } from './config.mjs';
import { readDistribution, selectReleases, updaterFeed } from './distribution.mjs';
import { storeRequest, storeDownload, storeCheckout, storePublish } from './store.mjs';
import { workspaceRoute } from './workspace.mjs';
import {textConfig,intelligenceRoute} from './intelligence.mjs';
import {workflowsRoute} from './workflows.mjs';
import {pushConfig,pushRoute} from './push.mjs';
const push=pushConfig(process.env,{registrationOnly:true});
import {filesRoute} from './files.mjs';
import {jobStreamRoute} from './job-stream.mjs';
import {objectConfig,createObjectStore,objectsRoute} from './object-storage.mjs';
const objectStore=await createObjectStore(objectConfig());
import {connectorConfig,connectorsRoute} from './connectors.mjs';
import {oauthMcpConfig,oauthCallback,oauthMcpRoute,isOauthCallbackPath} from './oauth-mcp.mjs';
import {brokerMcpFacade} from './broker-mcp-facade.mjs';
import {managedConfig,managedRoute} from './managed-services.mjs';
const oauthMcp=oauthMcpConfig(),managed=managedConfig();
const connectors=connectorConfig();
import {rateLimiter} from './rate-limit.mjs';
import {adminAccounts,operationsRoute,workerHealth} from './operations.mjs';
import {syncRoute} from './sync.mjs';
import {fishingRoute} from './fishing.mjs';
const fishingEnabled=process.env.TOMNY_CLOUD_FISHING_ENABLED==='true';
import {assignmentRoute,deviceInboxRoute} from './device-inbox.mjs';
import {localAgentEnabled,localAgentAccountRoute,localAgentDeviceRoute} from './local-agent-channel.mjs';
const localAgentChannel=localAgentEnabled();
const admins=adminAccounts();
import {runtimeConfig} from '../runtime/worker-client.mjs';
import {eventConfig} from './event-headless.mjs';
const event=eventConfig();
const text=textConfig(process.env,{headlessOnly:Boolean(event)}),runtime=runtimeConfig(process.env,{dispatchOnly:Boolean(event)});
const workerConfigured=process.env.TOMNY_CLOUD_WORKER_ENABLED==='true';
const ipAllowed=rateLimiter({limit:300}),accountAllowed=rateLimiter({limit:120});
const cfg = config();
if (!cfg.anonKey || !cfg.database) throw new Error('Missing Hub Cloud configuration');
const db = new pg.Pool({connectionString: cfg.database, max: 4, connectionTimeoutMillis: 5000, idleTimeoutMillis: 5000, keepAlive: false});
const digest = value => createHash('sha256').update(value).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const send = (res, status, body) => { res.writeHead(status, {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}); res.end(JSON.stringify(body)); };
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
const bearer = req => { const value = req.headers.authorization?.match(/^Bearer ([^\s]+)$/i)?.[1]; if (!value || value.length > 8192) fail(401,'Unauthorized'); return value; };
async function account(req) {
  const response = await fetch(cfg.supabase+'/auth/v1/user', {headers:{apikey:cfg.anonKey,authorization:'Bearer '+bearer(req)},signal:AbortSignal.timeout(6000),redirect:'error'});
  if (response.status === 401 || response.status === 403) fail(401,'Unauthorized');
  if (!response.ok) fail(503,'Identity service unavailable');
  const user = await response.json();
  if (!uuid.test(user.id || '')) fail(401,'Unauthorized');
  return user.id;
}
async function body(req,limit=16384) {
  if (!req.headers['content-type']?.startsWith('application/json')) fail(415,'Expected JSON');
  const chunks=[]; let size=0;
  for await (const chunk of req) { size+=chunk.length; if(size>limit) fail(413,'Request too large'); chunks.push(chunk); }
  try { const data=JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(); return data; } catch { fail(400,'Invalid JSON'); }
}
async function transaction(fn) {
  const client=await db.connect();
  try { await client.query('BEGIN'); const result=await fn(client); await client.query('COMMIT'); return result; }
  catch(e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}
const webAssets = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/store', ['index.html', 'text/html; charset=utf-8']],
  ['/distribution', ['index.html', 'text/html; charset=utf-8']],
  ['/developer', ['index.html', 'text/html; charset=utf-8']],
  ['/hub.css', ['hub.css', 'text/css; charset=utf-8']],
    ['/hub.js', ['hub.js', 'text/javascript; charset=utf-8']],
    ['/platform.js', ['platform.js', 'text/javascript; charset=utf-8']],
  ['/chat-app.js', ['chat-app.js', 'text/javascript; charset=utf-8']],
    ['/chat-workspace.js', ['chat-workspace.js', 'text/javascript; charset=utf-8']],
    ...screenAssets,
]);
const server=createServer(async(req,res)=>{
  try {
        const url=new URL(req.url,'http://localhost');
    const path=url.pathname;
        const method=req.method;
    if(method==='GET' && webAssets.has(path)) {
      const [file,type]=webAssets.get(path);
      const data=await readFile(new URL('../web/'+file,import.meta.url));
      res.writeHead(200,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' "+cfg.supabase+"; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});
      return res.end(data);
    }
        if(!ipAllowed(req.socket.remoteAddress||'unknown'))return send(res,429,{error:'Rate limit reached'});
    if(method==='GET' && path==='/v1/client-config') return send(res,200,{supabase:cfg.supabase,anonKey:cfg.anonKey});
        if(method==='GET' && path==='/health') { await db.query('SELECT 1'); return send(res,200,{ok:true}); }
    if(method==='GET' && path==='/health/worker') {const online=workerConfigured&&await workerHealth(db);return send(res,online?200:503,{configured:workerConfigured,online});}
        if(method==='GET' && path==='/v1/services') return send(res,200,{store:cfg.publicOrigin?cfg.publicOrigin+'/store':cfg.store,distribution:cfg.publicOrigin?cfg.publicOrigin+'/distribution':cfg.distribution,managedEndpoints:false,managedCompute:false,capabilities:{management:true,store:Boolean(cfg.store),distribution:Boolean(cfg.releaseManifest&&cfg.releaseSignature&&cfg.releasePublicKey&&cfg.releaseOrigins.length),workspaceRecords:true,taskQueue:Boolean(workerConfigured||event),agentExecution:false,eventHeadlessConfigured:Boolean(event&&runtime&&text),textWorkflows:Boolean(text&&workerConfigured),aiGateway:Boolean(text&&workerConfigured),automation:workerConfigured,cloudStorage:true,objectStorage:Boolean(objectStore),githubConnector:Boolean(connectors),oauthMcpConfigured:Boolean(oauthMcp),managedAuthorityConfigured:Boolean(managed),notifications:true,pushNotifications:Boolean(push&&(workerConfigured||event&&process.env.TOMNY_EVENT_PUSH_ENABLED==='true')),admin:admins.size>0,recurringReminders:workerConfigured,knowledgeRecords:true,workspaceSnapshot:true,selectedAIContext:true,deviceInbox:true,fishingOnline:fishingEnabled,storeCheckout:Boolean(cfg.store&&cfg.checkoutOrigins.length)}});
    if(method==='GET' && path==='/v1/distribution/releases'){
      const manifest=await readDistribution(cfg);
      if(!manifest) return send(res,503,{error:'Release catalog not configured'});
      const filters=Object.fromEntries(['product','kind','platform','arch','channel'].map(k=>[k,url.searchParams.get(k)]));
      return send(res,200,{revision:manifest.revision,items:selectReleases(manifest,filters)});
    }
        const feed=path.match(/^\/updates\/(stable|beta|alpha)\/([a-z0-9-]+\.yml)$/);
    if(method==='GET'&&feed){
      const manifest=await readDistribution(cfg);
      if(!manifest)return send(res,503,{error:'Release catalog not configured'});
      const metadata=updaterFeed(manifest,feed[1],feed[2]);
      if(!metadata)return send(res,404,{error:'No compatible update published'});
      res.writeHead(200,{'content-type':'text/yaml; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});
      return res.end(JSON.stringify(metadata));
    }
            if(path.startsWith('/v1/local-agent-channel/')){if(await localAgentDeviceRoute({path,method,credential:bearer(req),req,res,body,send,transaction,enabled:localAgentChannel}))return;}
        if(path.startsWith('/v1/agent-connect/devices/')&&path.includes('/inbox')){
      if(await deviceInboxRoute({path,method,credential:bearer(req),db,req,res,body,send,transaction}))return;
    }
    const match=path.match(/^\/v1\/agent-connect\/devices\/([0-9a-f-]+)(?:\/(heartbeat|endpoint|connector-lease))?$/i);
    if(match && !uuid.test(match[1])) fail(404,'Not found');
    if(match && match[2]==='heartbeat' && method==='POST') {
      const result=await db.query('UPDATE hub_devices SET last_seen_at=now() WHERE id=$1 AND credential_hash=$2 AND revoked_at IS NULL RETURNING id',[match[1],digest(bearer(req))]);
      if(!result.rowCount) fail(401,'Unauthorized');
      return send(res,200,{ok:true});
    }
            if(isOauthCallbackPath(path)&&method==='GET'){
      try{await oauthCallback({url,transaction,cfg:oauthMcp});res.writeHead(303,{location:'/#connectors','cache-control':'no-store','referrer-policy':'no-referrer'});return res.end();}catch{return send(res,400,{error:'OAuth authorization failed; return to Cloud and retry.'});}
    }
    const owner=await account(req);
        if(!accountAllowed(owner))return send(res,429,{error:'Account rate limit reached'});
        if(await jobStreamRoute({path,method,owner,db,req,res,reauthorize:()=>account(req)}))return;
    if(await localAgentAccountRoute({path,method,owner,db,req,res,body,send,transaction,enabled:localAgentChannel}))return;
        if(await managedRoute({path,method,owner,db,req,res,body,send,cfg:managed}))return;
    if(await brokerMcpFacade({path,method,owner,db,req,res,body,send,transaction,cfg:oauthMcp}))return;
    if(await oauthMcpRoute({path,method,owner,db,req,res,body,send,transaction,cfg:oauthMcp}))return;
    if(await fishingRoute({path,method,owner,db,req,res,body,send,transaction,enabled:fishingEnabled}))return;
    if(path==='/v1/cloud-jobs'&&method==='POST'&&!workerConfigured&&!event)return send(res,503,{error:'Cloud worker not configured'});
        if(await operationsRoute({path,method,owner,admins,workerConfigured,db,req,res,body,send,transaction}))return;
            if(await pushRoute({path,method,owner,db,req,res,body,send,transaction,cfg:workerConfigured||event&&process.env.TOMNY_EVENT_PUSH_ENABLED==='true'?push:null}))return;
    if(await workflowsRoute({path,method,owner,db,req,res,body,send,transaction,cfg:workerConfigured?text:null}))return;
    if(await intelligenceRoute({path,method,owner,db,req,res,body,send,transaction,cfg:workerConfigured||event?text:null,runtime:workerConfigured||event?runtime:null,event}))return;
            if(await connectorsRoute({path,method,owner,db,req,res,body,send,transaction,config:connectors}))return;
    if(await objectsRoute({path,method,owner,db,req,res,body,send,transaction,store:objectStore}))return;
    if(await filesRoute({path,method,owner,db,req,res,body,send,transaction}))return;
        if(path==='/v1/store/download'&&method==='POST'){
      const input=await body(req);
      const bytes=await storeDownload({origin:cfg.store,token:bearer(req),digest:input.digest});
      res.writeHead(200,{'content-type':'application/octet-stream','content-disposition':'attachment; filename="tomny-package.bin"','content-length':bytes.length,'cache-control':'no-store','x-content-type-options':'nosniff'});
      return res.end(bytes);
    }
        if(path==='/v1/store/checkout'&&method==='POST'){
      const result=await storeCheckout({origin:cfg.store,token:bearer(req),input:await body(req),checkoutOrigins:cfg.checkoutOrigins});
      return send(res,result.status,result.value);
    }
        if(path==='/v1/store/publisher-artifacts/stage'&&method==='POST'){
      const input=await body(req,23000000);
      if(typeof input.bytesBase64!=='string'||input.bytesBase64.length>22369624||typeof input.packageId!=='string'||input.packageId.length>160||typeof input.version!=='string'||input.version.length>80||typeof input.manifestDigest!=='string'||!/^sha256-[a-f0-9]{64}$/.test(input.manifestDigest))fail(400,'Invalid staged artifact');
      const result=await storeRequest({origin:cfg.store,method,path:'/publisher-artifacts/stage',token:bearer(req),input:{bytesBase64:input.bytesBase64,packageId:input.packageId,version:input.version,manifestDigest:input.manifestDigest},timeoutMs:60000});
      return send(res,result.status,result.value);
    }
        if(path==='/v1/store/catalog/publications'&&method==='POST'){
      const result=await storePublish({origin:cfg.store,token:bearer(req),input:await body(req)});
      return send(res,result.status,result.value);
    }
    if(path.startsWith('/v1/store/')){
      const result=await storeRequest({origin:cfg.store,method,path:path.slice('/v1/store'.length),token:bearer(req),input:method==='POST'?await body(req):undefined});
      return send(res,result.status,result.value);
    }
        if(await syncRoute({path,method,owner,db,req,res,send}))return;
    if(await assignmentRoute({path,method,owner,db,req,res,body,send,transaction}))return;
    if(await workspaceRoute({path,method,owner,db,req,res,body,send,transaction,fail}))return;
    if(method==='GET' && path==='/v1/account') return send(res,200,{id:owner});
    if(method==='GET' && path==='/v1/agent-connect/entitlements') return send(res,200,{managedEndpoints:false,managedCompute:false,deviceAllowance:10});
    if(path==='/v1/agent-connect/devices' && method==='GET') {
      const result=await db.query('SELECT * FROM hub_devices WHERE owner_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 100',[owner]);
      return send(res,200,{devices:result.rows.map(publicDevice)});
    }
    if(path==='/v1/agent-connect/devices' && method==='POST') {
      const input=await body(req);
      let name; try { name=deviceName(input.name); } catch { fail(400,'Invalid device name'); }
      if(!['desktop','ios','android','web'].includes(input.platform)) fail(400,'Invalid platform');
      const id=randomUUID(); const credential=randomBytes(32).toString('base64url');
      const row=await transaction(async client=>{
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
        const count=await client.query('SELECT count(*)::int AS n FROM hub_devices WHERE owner_id=$1 AND revoked_at IS NULL',[owner]);
        if(count.rows[0].n>=10) fail(409,'Device limit reached');
        const result=await client.query('INSERT INTO hub_devices(id,owner_id,name,platform,credential_hash) VALUES($1,$2,$3,$4,$5) RETURNING *',[id,owner,name,input.platform,digest(credential)]);
        await client.query("INSERT INTO hub_device_audit(owner_id,device_id,event) VALUES($1,$2,'enrolled')",[owner,id]);
        return result.rows[0];
      });
      return send(res,201,{device:publicDevice(row),credential});
    }
    if(match) {
      const id=match[1];
      const result=await db.query('SELECT * FROM hub_devices WHERE id=$1 AND owner_id=$2',[id,owner]);
      if(!result.rowCount || result.rows[0].revoked_at) fail(404,'Not found');
      if(!match[2] && method==='DELETE') {
        await transaction(async client=>{
          const changed=await client.query('UPDATE hub_devices SET revoked_at=now() WHERE id=$1 AND owner_id=$2 AND revoked_at IS NULL RETURNING id',[id,owner]);
                    if(changed.rowCount){await client.query('DELETE FROM hub_push_devices WHERE device_id=$1 AND owner_id=$2',[id,owner]);await client.query("INSERT INTO hub_device_audit(owner_id,device_id,event) VALUES($1,$2,'revoked')",[owner,id]);if(result.rows[0].platform==='desktop')await client.query("UPDATE hub_tasks SET state='cancelled',updated_at=now() WHERE owner_id=$1 AND device_id=$2 AND request_id IS NOT NULL AND state IN ('queued','accepted')",[owner,id]);}
        });
        return send(res,200,{ok:true});
      }
      if(match[2]==='endpoint' && method==='GET') return send(res,200,{state:'unavailable',origin:null});
      if(['endpoint','connector-lease'].includes(match[2]) && ['POST','DELETE'].includes(method)) fail(503,'Managed service disabled');
      if(!match[2] && method==='GET') return send(res,200,publicDevice(result.rows[0]));
    }
    return send(res,404,{error:'Not found'});
  } catch(e) { if(!res.headersSent) send(res,e.status||503,{error:e.status?e.message:'Service unavailable'}); }
});
server.requestTimeout=60000;
server.headersTimeout=10000;
server.listen(cfg.port,'0.0.0.0',()=>console.log('Cloud listening on port '+server.address().port));
