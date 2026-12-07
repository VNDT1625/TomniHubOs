// Real, local-only Windows Dev OAuth broker. No Cloud DB, billing, worker or public listener.
import {createServer,request as httpsRequest} from 'node:https';
import {readFileSync,existsSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {devBrokerDirectory,localBrokerKeys,localBrokerTls,createDevBrokerStorage} from './dev-broker-storage.mjs';
import {oauthMcpConfig,oauthCallback,oauthMcpRoute,isOauthCallbackPath,HUBSPOT_CALLBACK} from './oauth-mcp.mjs';
import {brokerMcpFacade} from './broker-mcp-facade.mjs';
import {loadLocalConnectorVault,validClient} from './local-connector-vault.mjs';
import {validBotToken} from './oauth-provider-strategies.mjs';
import {validShopDomain} from './oauth-read-providers.mjs';
import {httpsOrigin,publicSupabaseKey} from './config.mjs';
import {rateLimiter} from './rate-limit.mjs';
const PORT=18443,HOST='127.0.0.1';
function fail(status){throw Object.assign(Error('Broker request rejected'),{status});}
function publicIdentity(){
 const file=new URL('../../.env',import.meta.url);
 const env=existsSync(file)?parseEnv(readFileSync(file,'utf8')):{};
 const get=(...keys)=>keys.map(k=>process.env[k]??env[k]).find(Boolean);
 return {origin:httpsOrigin(get('TOMNY_SUPABASE_URL','VITE_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_URL')),key:publicSupabaseKey(get('TOMNY_SUPABASE_ANON_KEY','VITE_SUPABASE_ANON_KEY','VITE_SUPABASE_PUBLISHABLE_KEY','NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY','NEXT_PUBLIC_SUPABASE_ANON_KEY'))};
}
const send=(res,status,value)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'});res.end(JSON.stringify(value));};
async function body(req){
 if(!req.headers['content-type']?.startsWith('application/json'))fail(415);
 const chunks=[];let n=0;for await(const b of req){n+=b.length;if(n>16384)fail(413);chunks.push(b);}
 try{const v=JSON.parse(Buffer.concat(chunks).toString());if(!v||typeof v!=='object'||Array.isArray(v))throw Error();return v;}catch{fail(400);}
}
async function verifyOwner(req,identity){
 const bearer=req.headers.authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];if(!bearer||bearer.length>8192)fail(401);
 const res=await fetch(identity.origin+'/auth/v1/user',{headers:{apikey:identity.key,authorization:'Bearer '+bearer},redirect:'error',signal:AbortSignal.timeout(6000)});
 if(!res.ok)fail(res.status===401||res.status===403?401:503);
 const user=await res.json();
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id??''))fail(401);
 return user.id;
}
function localGet(path,cert){
 return new Promise((resolve,reject)=>{
  const req=httpsRequest({host:HOST,port:PORT,path,method:'GET',ca:cert,rejectUnauthorized:true,timeout:5000},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
  req.on('error',reject);req.on('timeout',()=>req.destroy(Error('timeout')));req.end();
 });
}
async function callbackProbe(store,tls){
 // A reserved, impossible account ID and deliberately corrupt encrypted verifier.
 // This checks actual process/DB state consumption without contacting a provider.
 const owner='__dev_callback_probe__',id='hubspot-mcp',state=randomBytes(32).toString('base64url'),hash=createHash('sha256').update(state).digest('hex'),query='?state='+state+'&code=invalid-local-fixture';
 const find=()=>store.db.query('SELECT owner_id,connector_id FROM hub_oauth_pending WHERE state_hash=$1 AND expires_at>now()',[hash]);
 await store.transaction(async c=>{await c.query('DELETE FROM hub_oauth_pending WHERE owner_id=$1 AND connector_id=$2',[owner,id]);await c.query("INSERT INTO hub_oauth_pending(state_hash,owner_id,connector_id,verifier_box,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes')",[hash,owner,id,'invalid-encrypted-verifier']);});
 try{
  if(await localGet('/v1/oauth-mcp/callback'+query,tls.cert)!==400||(await find()).rowCount!==1)throw Error('wrong callback probe');
  if(await localGet('/oauth/callback/hubspot'+query,tls.cert)!==400||(await find()).rowCount!==0)throw Error('consume probe');
  if(await localGet('/oauth/callback/hubspot'+query,tls.cert)!==400||(await find()).rowCount!==0)throw Error('replay probe');
  if(await localGet('/v1/oauth-mcp/callback',tls.cert)!==400||await localGet('/oauth/callback/hubspot',tls.cert)!==400)throw Error('missing state probe');
 }finally{await store.transaction(c=>c.query('DELETE FROM hub_oauth_pending WHERE owner_id=$1 AND connector_id=$2',[owner,id]));}
}
let stage='IDENTITY';
async function main(){
 if(process.env.TOMNY_LOCAL_BROKER_DEV!=='true')throw Error('Explicit Dev opt-in required');
 const identity=publicIdentity();stage='KEYS';const dir=devBrokerDirectory(),keys=localBrokerKeys(dir);stage='TLS';const tls=localBrokerTls(dir,keys.passphrase);stage='VAULT';
  const declared=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8'));
 if(!declared.some(p=>p.id==='hubspot-mcp'))declared.push({id:'hubspot-mcp',credentialRef:'hubspot-mcp',authorize:'https://mcp.hubspot.com/oauth/authorize/user',token:'https://mcp.hubspot.com/oauth/v3/token',resource:'https://mcp.hubspot.com/',scopes:[],tools:['get_user_details']});
 // Providers whose DPAPI client entry is not registered yet stay unconfigured
 // instead of failing broker startup; they appear once the entry is stored.
 const vault=loadLocalConnectorVault();
 const rows=[],unregistered=[];
 for(const row of declared){
        if(row.credentialRef===undefined||(row.id==='telegram'?validBotToken(vault[row.credentialRef]?.botToken):row.id==='shopify'?validClient(vault[row.credentialRef])&&validShopDomain(vault[row.credentialRef]?.shopDomain):validClient(vault[row.credentialRef])))rows.push(row);
  else unregistered.push(row.id);
 }
 const cfg=oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:keys.grantKey,TOMNY_CLOUD_ORIGIN:'https://omni-mcp.xyz',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(rows)});
 if(cfg.providers.size<4||cfg.providers.get('hubspot-mcp')?.redirect!==HUBSPOT_CALLBACK)throw Error('Dev provider config invalid');
 if(cfg.providers.has('discord')&&cfg.providers.get('discord').redirect!=='https://omni-mcp.xyz/v1/oauth-mcp/callback')throw Error('Dev provider config invalid');
 if(cfg.providers.has('trello')&&cfg.providers.get('trello').redirect!=='https://omni-mcp.xyz/v1/oauth-mcp/callback')throw Error('Dev provider config invalid');
 stage='STORAGE';const store=createDevBrokerStorage(join(dir,'oauth.sqlite'));stage='LISTEN';
 const ipAllowed=rateLimiter({limit:300}),accountAllowed=rateLimiter({limit:120});
 let ready=false;
 // Enable only after operator verifies registered redirect ingress to this local service.
 const publicCallbackReady=process.env.TOMNY_DEV_BROKER_PUBLIC_CALLBACK_READY==='true';
 const server=createServer({...tls,minVersion:'TLSv1.2'},async(req,res)=>{
  try{
   if(req.headers.host!==HOST+':'+PORT||!ipAllowed(req.socket.remoteAddress??'unknown'))return send(res,403,{error:'Local broker rejected request'});
   const url=new URL(req.url,'https://'+HOST+':'+PORT),path=url.pathname,method=req.method;
   if(method==='GET'&&path==='/health'){return send(res,ready?200:503,{ok:ready,localDev:true,credentials:cfg.providers.size,unregistered,callbacksChecked:ready,publicCallbackReady});}
   if(method==='GET'&&isOauthCallbackPath(path)){
    try{await oauthCallback({url,transaction:store.transaction,cfg,diagnostic:event=>{if(url.searchParams.has('state')||url.searchParams.has('code'))console.log('OAUTH_DIAGNOSTIC '+JSON.stringify({...event,at:new Date().toISOString()}));}});res.writeHead(200,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer'});return res.end('Authorization completed. Return to Tomny and verify connection.');}
    catch{return send(res,400,{error:'OAuth authorization failed; return to Tomny.'});}
   }
   if(!ready)return send(res,503,{error:'Starting'});
   const owner=await verifyOwner(req,identity);if(!accountAllowed(owner))return send(res,429,{error:'Rate limit reached'});
   if(method==='POST'&&/^\/v1\/oauth-mcp\/(asana|asana-api|slack|hubspot-mcp|google-cloud|microsoft-enterprise|box|discord|trello|outlook|onedrive|dropbox|notion|zoom|figma|canva|shopify)\/start$/.test(path)&&!publicCallbackReady)return send(res,409,{error:'BROKER_PUBLIC_CALLBACK_PENDING'});
   const routeSend=(response,status,value)=>send(response,status,path==='/v1/oauth-mcp'&&method==='GET'&&status===200?{...value,publicCallbackReady}:value);
   const args={path,method,owner,db:store.db,transaction:store.transaction,cfg,req,res,body,send:routeSend};
   if(await brokerMcpFacade(args)||await oauthMcpRoute(args))return;
   send(res,404,{error:'Not found'});
  }catch(e){if(!res.headersSent)send(res,e?.status??503,{error:'Local broker request failed'});}
 });
 server.requestTimeout=60000;server.headersTimeout=10000;
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(PORT,HOST,resolve);});
 stage='CALLBACK';try{await callbackProbe(store,tls);ready=true;console.log('Dev broker HTTPS ready; DPAPI '+cfg.providers.size+'/'+declared.length+(unregistered.length?' (unregistered: '+unregistered.join(',')+')':'')+'; callbacks missing/wrong/consumed/replay checks PASS; no provider calls in startup check.');}
 catch(e){await new Promise(resolve=>server.close(resolve));store.close();throw e;}
 const stop=()=>server.close(()=>{store.close();process.exit(0);});
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
main().catch(()=>{console.error('DEV_BROKER_START_FAILED_'+stage);process.exitCode=1;});
