import {createHash,randomBytes,createCipheriv,createDecipheriv,randomUUID} from 'node:crypto';
import {providerStrategy,providerAuthParams,providerTokenParams,slackGrant,shopifyCallbackValid,restSession,telegramSession,telegramValidate,rpcResponse} from './oauth-provider-strategies.mjs';
import {resolveProviderCredentials} from './local-connector-vault.mjs';
import {notionGrant,figmaGrant,shopifyGrant,validShopDomain,shopifyUrls} from './oauth-read-providers.mjs';
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const idPattern=/^[a-z][a-z0-9-]{0,39}$/;
const toolPattern=/^[A-Za-z0-9_.-]{1,100}$/;
const hash=v=>createHash('sha256').update(v).digest('hex');
function https(value){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search||u.port)throw Error('Invalid connector URL');
 return u.href;
}
export const HUBSPOT_CALLBACK='https://omni-mcp.xyz/oauth/callback/hubspot';
export function isOauthCallbackPath(path){return path==='/v1/oauth-mcp/callback'||path==='/oauth/callback/hubspot';}
export function oauthMcpConfig(env=process.env,vaultLoader){
 if(env.TOMNY_OAUTH_MCP_ENABLED!=='true')return null;
 const key=Buffer.from(env.TOMNY_OAUTH_MCP_ENCRYPTION_KEY||'','base64');
 if(key.length!==32||key.toString('base64')!==env.TOMNY_OAUTH_MCP_ENCRYPTION_KEY)throw Error('Dedicated OAuth encryption key required');
 const redirect=new URL(https(env.TOMNY_CLOUD_ORIGIN));
 if(redirect.pathname!=='/')throw Error('Cloud origin required');
 const rows=resolveProviderCredentials(JSON.parse(env.TOMNY_OAUTH_MCP_PROVIDERS||'[]'),env,vaultLoader);
 if(!Array.isArray(rows)||rows.length<1||rows.length>20)throw Error('Configure 1-20 connector providers');
 const providers=new Map();
  for(const p of rows){
  if(p.id==='telegram'){
   if(providers.has(p.id)||p.clientId!==undefined||p.clientSecret!==undefined||p.authorize!==undefined||p.token!==undefined||!Array.isArray(p.scopes)||p.scopes.length||!Array.isArray(p.tools)||!p.tools.length||p.tools.length>50||p.tools.some(t=>!toolPattern.test(t)))throw Error('Invalid OAuth/MCP provider');
      const resource=https(p.resource);
   providers.set(p.id,{id:p.id,clientId:'telegram-bot',clientSecret:'',botToken:p.botToken,authorize:resource,token:resource,resource,scopes:[],tools:[...new Set(p.tools)],redirect:redirect.origin+'/v1/oauth-mcp/callback',...providerStrategy(p)});
   continue;
  }
  if(p.id==='shopify'){
   // Shop domain and credentials come only from the vault resolution;
   // the config row must not carry URLs or a shop of its own.
   if(providers.has(p.id)||p.authorize!==undefined||p.token!==undefined||p.resource!==undefined||!validShopDomain(p.shopDomain)||typeof p.clientId!=='string'||!p.clientId||p.clientId.length>512||typeof p.clientSecret!=='string'||!p.clientSecret||p.clientSecret.length>1024||!Array.isArray(p.scopes)||!p.scopes.length||p.scopes.length>20||p.scopes.some(v=>typeof v!=='string'||!(/^[!-~]{1,200}$/).test(v))||!Array.isArray(p.tools)||!p.tools.length||p.tools.length>50||p.tools.some(t=>!toolPattern.test(t)))throw Error('Invalid OAuth/MCP provider');
   const derived=shopifyUrls(p.shopDomain);
   const row={id:p.id,clientId:p.clientId,clientSecret:p.clientSecret,shopDomain:p.shopDomain,authorize:derived.authorize,token:derived.token,resource:derived.resource,scopes:[...new Set(p.scopes)],tools:[...new Set(p.tools)],redirect:redirect.origin+'/v1/oauth-mcp/callback'};
   providers.set(p.id,{...row,...providerStrategy(row)});
   continue;
  }
  if(!idPattern.test(p.id)||providers.has(p.id)||typeof p.clientId!=='string'||!p.clientId||p.clientId.length>512||typeof p.clientSecret!=='string'||p.clientSecret.length>1024||!Array.isArray(p.scopes)||p.scopes.length>20||p.scopes.some(v=>typeof v!=='string'||!(/^[!-~]{1,200}$/).test(v))||!Array.isArray(p.tools)||p.tools.length>50||p.tools.some(t=>!toolPattern.test(t)))throw Error('Invalid OAuth/MCP provider');
  providers.set(p.id,{id:p.id,clientId:p.clientId,clientSecret:p.clientSecret,authorize: https(p.authorize),token: https(p.token),resource:https(p.resource),scopes:[...new Set(p.scopes)],tools:[...new Set(p.tools)],redirect:['hubspot','hubspot-mcp'].includes(p.id)?HUBSPOT_CALLBACK:redirect.origin+'/v1/oauth-mcp/callback',...providerStrategy(p)});
 }
  if(providers.has('asana')&&providers.has('asana-api')&&providers.get('asana').clientId===providers.get('asana-api').clientId)throw Error('Asana registrations must be separate');
 return {key,providers};
}
export function seal(key,scope,value){
 const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(scope));
 return [iv.toString('base64url'),Buffer.concat([c.update(JSON.stringify(value)),c.final()]).toString('base64url'),c.getAuthTag().toString('base64url')].join('.');
}
export function unseal(key,scope,box){
 const [iv,bytes,tag,...rest]=box.split('.');
 if(rest.length||!iv||!bytes||!tag||box.length>40000)throw Error('Invalid stored grant');
 const d=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64url'));d.setAAD(Buffer.from(scope));d.setAuthTag(Buffer.from(tag,'base64url'));
 return JSON.parse(Buffer.concat([d.update(Buffer.from(bytes,'base64url')),d.final()]).toString());
}
const scope=(owner,p)=>'tomny-oauth-mcp:v1:'+owner+':'+p.id+':'+hash(JSON.stringify([p.clientId,p.authorize,p.token,p.resource,p.scopes,p.tools,...(p.botToken?['bot:'+hash(p.botToken)]:[]),...(p.shopDomain?['shop:'+p.shopDomain]:[])]));
// Old Asana pending sessions did not carry the updated disclosure. Invalidate only
// those pending verifiers; keep existing grant encryption unchanged.
const pendingScope=(owner,p)=>scope(owner,p)+':pending'+(p.mode==='asana-mcp'?':authority-v2':'');
export function authorization(p,state,verifier){
 const u=new URL(p.authorize);u.search=providerAuthParams(p,new URLSearchParams({response_type:'code',client_id:p.clientId,redirect_uri:p.redirect,state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'})).toString();return u.href;
}
async function jsonResponse(res,max=262144,allowError=false){
 if((!res.ok&&!allowError)||!res.body||!res.headers.get('content-type')?.includes('application/json')){await res.body?.cancel().catch(()=>{});fail(503,'Connector request unavailable or unsupported transport');}
 const reader=res.body.getReader(),chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max)fail(503,'Connector response too large');chunks.push(Buffer.from(value));}}catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString());
}
const oauthFailure=(stage,status=503,httpStatus,providerError,grantShape)=>Object.assign(Error('OAuth exchange failed'),{status,oauthStage:stage,httpStatus,providerError,grantShape});
// Safe grant-shape summary for diagnostics: booleans, a bounded token_type
// word and granted scope names only. Never token values or provider text.
const grantShapeOf=v=>({
 ok:v?.ok===true?true:v?.ok===false?false:undefined,
 tokenType:typeof v?.token_type==='string'&&/^[a-z_]{1,32}$/.test(v.token_type)?v.token_type:undefined,
 scopes:String(v?.scope??v?.authed_user?.scope??'').split(/[,\s]+/).filter(s=>/^[a-z0-9_:./-]{1,64}$/.test(s)).slice(0,20),
 hasAccessToken:typeof v?.access_token==='string'&&v.access_token.length>0,
 hasAuthedUserToken:typeof v?.authed_user?.access_token==='string'&&v.authed_user.access_token.length>0,
 hasRefreshToken:typeof v?.refresh_token==='string'&&v.refresh_token.length>0,
 hasExpiresIn:v?.expires_in!==undefined
});
const safeProviderErrors=new Set(['invalid_request','invalid_client','invalid_grant','unauthorized_client','unsupported_grant_type','invalid_scope','access_denied','server_error','temporarily_unavailable','invalid_target','invalid_code','code_already_used','bad_redirect_uri','invalid_client_id','bad_client_secret','invalid_team_for_non_distributed_app','team_added_to_org','invalid_scope','missing_scope','not_authed','invalid_auth','account_inactive','token_revoked','no_permission','org_login_required','ekm_access_denied','missing_charset','invalid_arguments','invalid_arg_name','invalid_charset','invalid_form_data','invalid_post_type','missing_post_type','team_not_found','user_not_found','user_not_visible','users_not_found','channel_not_found','not_in_channel','is_archived','msg_too_long','no_text','rate_limited','as_admin','cant_create_channel','cant_invite_self','already_in_channel','restricted_action','restricted_action_read_only_channel','restricted_action_thread_only_channel','restricted_action_non_threadable_channel','user_is_bot','user_is_ultra_restricted','not_allowed_token_type','no_channel','token_expired','invalid_refresh_token','internal_error','fatal_error','service_unavailable','request_timeout']);
export async function exchange(p,form,request=fetch){
 const params=new URLSearchParams({...form,client_id:p.clientId});
 const headers={accept:'application/json','content-type':['trello-rest','notion-rest'].includes(p.mode)?'application/json':'application/x-www-form-urlencoded'};
 providerTokenParams(p,params,headers);
 let r;
 const body=['trello-rest','notion-rest'].includes(p.mode)?JSON.stringify(Object.fromEntries(params)):params;
  const tokenUrl=form.grant_type==='refresh_token'&&p.refreshUrl?p.refreshUrl:p.token;
 try{r=await request(tokenUrl,{method:'POST',body,headers,redirect:'error',signal:AbortSignal.timeout(15000)});}
 catch{throw oauthFailure('TOKEN_TRANSPORT_FAILED');}
 if(!r.ok){
  let safeError;
  try{const v=await jsonResponse(r,16384,true);if(safeProviderErrors.has(v?.error))safeError=v.error;}catch{}
  throw oauthFailure('TOKEN_HTTP_REJECTED',503,r.status,safeError);
 }
 let v;
 try{v=await jsonResponse(r);}catch{throw oauthFailure('TOKEN_RESPONSE_INVALID',503,r.status);}
 if(!v||typeof v!=='object'||Array.isArray(v))throw oauthFailure('TOKEN_RESPONSE_INVALID',503,r.status);
          if(p.mode==='slack-rest'){try{return slackGrant(p,v);}catch(e){throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,typeof v.error==='string'&&/^[a-z_]{1,64}$/.test(v.error)?v.error:undefined,{...grantShapeOf(v),reason:typeof e?.grantReason==='string'?e.grantReason:undefined});}}
     if(p.mode==='notion-rest'){try{return notionGrant(v);}catch{throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,undefined,grantShapeOf(v));}}
     if(p.mode==='figma-rest'){try{return figmaGrant(v);}catch{throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,undefined,grantShapeOf(v));}}
   if(p.mode==='shopify-rest'){try{return shopifyGrant(p,v);}catch{throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,undefined,grantShapeOf(v));}}
  if(['outlook-rest','onedrive-rest','dropbox-rest'].includes(p.mode)&&v.scope!==undefined){
  if(typeof v.scope!=='string')throw oauthFailure('TOKEN_SCOPE_REJECTED',503,r.status);
  const granted=v.scope.split(/\s+/).filter(Boolean);
  if(p.scopes.some(x=>x!=='offline_access'&&!granted.includes(x)))throw oauthFailure('TOKEN_SCOPE_REJECTED',503,r.status);
 }
  if(['zoom-rest','canva-rest'].includes(p.mode)){
  if(typeof v.scope!=='string')throw oauthFailure('TOKEN_SCOPE_REJECTED',503,r.status);
  const granted=v.scope.split(/\s+/).filter(Boolean);
  if(p.scopes.some(x=>!granted.includes(x)))throw oauthFailure('TOKEN_SCOPE_REJECTED',503,r.status);
 }
 if(p.mode==='hubspot-rest'&&Array.isArray(v.scopes)&&v.scopes.some(s=>!p.scopes.includes(s)))throw oauthFailure('TOKEN_SCOPE_REJECTED',503,r.status);
 // MCP app grants may return provider-defined scope descriptors; provider-specific validation below
 // rejects unconfigured HubSpot scopes and keeps REST scope validation strict.
 if(p.mode==='asana-mcp'){
  if(v.scope!==undefined&&(typeof v.scope!=='string'||v.scope.length>2048||!/^[ -~]*$/.test(v.scope)))throw oauthFailure('TOKEN_SCOPE_REJECTED',503,r.status);
 }else if(v.scope!==undefined&&(typeof v.scope!=='string'||v.scope.length>2048||!/^[ -~]*$/.test(v.scope)||v.scope.split(/\s+/).filter(Boolean).some(s=>!p.scopes.includes(s))))throw oauthFailure('TOKEN_SCOPE_REJECTED',503,r.status);
           if(p.mode==='microsoft-enterprise-rest'&&form.grant_type==='authorization_code'){
   const granted=typeof v.scope==='string'?v.scope.split(/\s+/).filter(Boolean):[];
   const required=p.scopes.filter(s=>s!=='offline_access');
   if(required.some(s=>!granted.includes(s))||typeof v.refresh_token!=='string'||!v.refresh_token||v.refresh_token.length>8192||/\s/.test(v.refresh_token))throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,undefined,grantShapeOf(v));
  }
  if(p.mode==='google-cloud-rest'&&form.grant_type==='authorization_code'){
   const granted=typeof v.scope==='string'?v.scope.split(/\s+/).filter(Boolean):[];
   if(granted.length!==p.scopes.length||p.scopes.some(s=>!granted.includes(s))||typeof v.refresh_token!=='string'||!v.refresh_token||v.refresh_token.length>8192||/\s/.test(v.refresh_token))throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,undefined,grantShapeOf(v));
  }
             if(p.mode==='box-rest'){
    const refresh=v.refresh_token;
    if(typeof refresh!=='string'||!refresh||refresh.length>8192||/\\s/.test(refresh)||(form.grant_type==='refresh_token'&&refresh===form.refresh_token))throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,undefined,grantShapeOf(v));
   }
           if(p.mode==='hubspot-mcp'){
   const refresh=v.refresh_token;
   if(typeof refresh!=='string'||!refresh||refresh.length>8192||/\s/.test(refresh)||(form.grant_type==='refresh_token'&&refresh===form.refresh_token))throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,undefined,grantShapeOf(v));
  }
       if(typeof v.access_token!=='string'||v.access_token.length>8192||!v.access_token||/\s/.test(v.access_token)||String(v.token_type).toLowerCase()!=='bearer'||!Number.isSafeInteger(v.expires_in)||v.expires_in<1||v.expires_in>2592000)throw oauthFailure('TOKEN_GRANT_REJECTED',503,r.status,undefined,grantShapeOf(v));
 return {access:v.access_token,refresh:typeof v.refresh_token==='string'&&v.refresh_token.length<=8192?v.refresh_token:null,expiresAt:new Date(Date.now()+v.expires_in*1000).toISOString()};
}
// Bounded JSON/SSE Streamable HTTP pilot. No server-initiated tools.
export async function mcpSession(p,access,action,input={},request=fetch){
 let session,version='2025-03-26';
 async function rpc(method,params,notification=false){
  const id=randomUUID(),headers={authorization:'Bearer '+access,'content-type':'application/json',accept:'application/json, text/event-stream','MCP-Protocol-Version':version,...(session?{'Mcp-Session-Id':session}:{})};
  const r=await request(p.resource,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',...(notification?{}:{id}),method,params}),redirect:'error',signal:AbortSignal.timeout(15000)});
  if(notification){if(!r.ok)fail(503,'MCP notification rejected');await r.body?.cancel();return;}
  const v=await rpcResponse(r,id,jsonResponse);
  if(v.jsonrpc!=='2.0'||v.id!==id||v.error||!v.result)fail(503,'MCP request failed');
  if(method==='initialize'){
   const proposed=r.headers.get('mcp-session-id');
   if(proposed&&(!/^[!-~]{1,200}$/.test(proposed)))fail(503,'Invalid MCP session');
   session=proposed||undefined;
  }
  return v.result;
 }
 try{
  const init=await rpc('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'Tomny Cloud',version:'0.1.0'}});
  if(!['2025-03-26','2025-06-18','2025-11-25'].includes(init.protocolVersion)||!init.capabilities?.tools)fail(503,'Unsupported MCP protocol or capability');
  version=init.protocolVersion;await rpc('notifications/initialized',{},true);
  const all=[],seen=new Set(),cursors=new Set();let cursor;
  for(let page=0;page<10;page++){
   const list=await rpc('tools/list',cursor?{cursor}:{});
   if(!Array.isArray(list.tools))fail(503,'Invalid MCP tool list');
   for(const t of list.tools){if(typeof t.name!=='string'||seen.has(t.name)||seen.size>=2000)fail(503,'Invalid or duplicate MCP tool');seen.add(t.name);if(p.tools.includes(t.name))all.push(t);}
   cursor=list.nextCursor;if(!cursor)break;
   if(typeof cursor!=='string'||cursor.length>2048||cursors.has(cursor)||page===9)fail(503,'Invalid MCP pagination');cursors.add(cursor);
  }
  const tools=all.slice(0,50).map(t=>({name:t.name,description:String(t.description||'').slice(0,1000),inputSchema:t.inputSchema}));
  if(action==='list')return {tools};
  if(action!=='call'||!p.tools.includes(input.name)||!tools.some(t=>t.name===input.name)||input.confirm!==true||!input.arguments||typeof input.arguments!=='object'||Array.isArray(input.arguments)||JSON.stringify(input.arguments).length>10000)fail(400,'Tool not allowed or explicit consent missing');
  return await rpc('tools/call',{name:input.name,arguments:input.arguments});
 }finally{
  if(session)try{const r=await request(p.resource,{method:'DELETE',headers:{authorization:'Bearer '+access,'Mcp-Session-Id':session,'MCP-Protocol-Version':version},redirect:'error',signal:AbortSignal.timeout(5000)});await r.body?.cancel();}catch{}
 }
}
export async function oauthCallback({url,transaction,cfg,request=fetch,diagnostic=()=>{}}){
 let provider='unknown';
 const report=(stage,extra={})=>{try{diagnostic({stage,provider,...extra});}catch{}};
 if(!cfg){report('CONFIG_UNAVAILABLE');fail(503,'OAuth unavailable');}
 const state=url.searchParams.get('state'),code=url.searchParams.get('code');
 if(!state||!(/^[A-Za-z0-9_-]{43}$/).test(state)||!code||code.length>4096||url.searchParams.has('error')){report('CALLBACK_REJECTED');fail(400,'OAuth callback rejected');}
 const ok=await transaction(async c=>{
  const find=await c.query('SELECT owner_id,connector_id FROM hub_oauth_pending WHERE state_hash=$1 AND expires_at>now()',[hash(state)]);
  if(!find.rowCount){report('STATE_EXPIRED_OR_CONSUMED');fail(400,'Expired or consumed OAuth state');}
  const expected=cfg.providers.get(find.rows[0].connector_id);
  if(expected)provider=expected.id;
  if(!expected||url.pathname!==new URL(expected.redirect).pathname){report('ROUTE_MISMATCH');fail(400,'OAuth callback route mismatch');}
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[find.rows[0].owner_id]);
  const q=await c.query('DELETE FROM hub_oauth_pending WHERE state_hash=$1 AND expires_at>now() RETURNING *',[hash(state)]);
  if(!q.rowCount){report('STATE_EXPIRED_OR_CONSUMED');fail(400,'Expired or consumed OAuth state');}
  const pending=q.rows[0],p=cfg.providers.get(pending.connector_id);
  if(!p){report('CONFIG_UNAVAILABLE');return false;}
  if(url.pathname!==new URL(p.redirect).pathname){report('ROUTE_MISMATCH');return false;}
    let grant,verifier;
  if(p.mode==='shopify-rest'&&!shopifyCallbackValid(p,url)){report('SHOPIFY_CALLBACK_REJECTED');return false;}
  try{verifier=unseal(cfg.key,pendingScope(pending.owner_id,p),pending.verifier_box);}
  catch{report('VERIFIER_UNSEAL_FAILED');return false;}
  try{grant=await exchange(p,{grant_type:'authorization_code',code,redirect_uri:p.redirect,code_verifier:verifier},request);}
    catch(e){report(e?.oauthStage??'TOKEN_EXCHANGE_FAILED',{status:Number.isInteger(e?.httpStatus)?e.httpStatus:undefined,providerError:safeProviderErrors.has(e?.providerError)||(typeof e?.providerError==='string'&&/^[a-z][a-z0-9_]{0,63}$/.test(e.providerError))?e.providerError:undefined,...(e?.grantShape?{grantShape:e.grantShape}:{})});return false;}
  await c.query('INSERT INTO hub_oauth_connections(owner_id,connector_id,token_box,expires_at) VALUES($1,$2,$3,$4) ON CONFLICT(owner_id,connector_id) DO UPDATE SET token_box=excluded.token_box,expires_at=excluded.expires_at,updated_at=now()',[pending.owner_id,p.id,seal(cfg.key,scope(pending.owner_id,p),grant),grant.expiresAt]);
  return true;
 }).catch(e=>{if(e?.status!==400)report('CALLBACK_STORAGE_FAILED');throw e;});
 if(!ok)fail(503,'OAuth exchange failed; restart authorization');
 report('CALLBACK_COMPLETE');
}
export async function oauthMcpRoute({path,method,owner,db,req,res,body,send,transaction,cfg,request=fetch}){
 if(path==='/v1/oauth-mcp'&&method==='GET'){
  if(!cfg){send(res,200,{items:[]});return true;}
  const q=await db.query('SELECT connector_id,expires_at FROM hub_oauth_connections WHERE owner_id=$1',[owner]);
  send(res,200,{items:[...cfg.providers.values()].map(p=>({id:p.id,scopes:p.scopes,connected:q.rows.some(r=>r.connector_id===p.id),expiresAt:q.rows.find(r=>r.connector_id===p.id)?.expires_at??null}))});return true;
 }
 const m=path.match(/^\/v1\/oauth-mcp\/([a-z][a-z0-9-]{0,39})(?:\/(start|tools|call))?$/);
 if(!m)return false;
 if(method==='DELETE'&&!m[2]){
  await transaction(async c=>{await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);await c.query('DELETE FROM hub_oauth_pending WHERE owner_id=$1 AND connector_id=$2',[owner,m[1]]);await c.query('DELETE FROM hub_oauth_connections WHERE owner_id=$1 AND connector_id=$2',[owner,m[1]]);});
  send(res,200,{ok:true});return true;
 }
 const p=cfg?.providers.get(m[1]);if(!p)fail(503,'Connector not configured');
 if(method==='POST'&&m[2]==='start'){
  const i=await body(req);if(i.confirm!==true)fail(400,'Consent required');
      if(p.mode==='asana-mcp'&&i.acknowledgeAsanaMcpScope!==true)fail(400,'Asana MCP authority acknowledgement required');
  if(p.mode==='telegram-bot'){
   const grant=await telegramValidate(p,request,jsonResponse);
   await transaction(async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
    await c.query('DELETE FROM hub_oauth_pending WHERE owner_id=$1 AND connector_id=$2',[owner,p.id]);
    await c.query('INSERT INTO hub_oauth_connections(owner_id,connector_id,token_box,expires_at) VALUES($1,$2,$3,$4) ON CONFLICT(owner_id,connector_id) DO UPDATE SET token_box=excluded.token_box,expires_at=excluded.expires_at,updated_at=now()',[owner,p.id,seal(cfg.key,scope(owner,p),grant),grant.expiresAt]);
   });send(res,200,{ok:true,connected:true});return true;
  }
  const state=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url');
  await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
   await c.query('DELETE FROM hub_oauth_pending WHERE owner_id=$1 AND (connector_id=$2 OR expires_at<=now())',[owner,p.id]);
   await c.query("INSERT INTO hub_oauth_pending(state_hash,owner_id,connector_id,verifier_box,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes')",[hash(state),owner,p.id,seal(cfg.key,pendingScope(owner,p),verifier)]);
  });send(res,200,{url:authorization(p,state,verifier)});return true;
 }
 if(method==='GET'&&m[2]==='tools'||method==='POST'&&m[2]==='call'){
  const input=m[2]==='call'?await body(req):{};
  if(m[2]==='call'&&(input.confirm!==true||!p.tools.includes(input.name)))fail(400,'Tool not allowed or explicit consent missing');
  const value=await transaction(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[owner]);
   const q=await c.query('SELECT token_box FROM hub_oauth_connections WHERE owner_id=$1 AND connector_id=$2',[owner,p.id]);
   if(!q.rowCount)fail(404,'Connect first');
   let grant=unseal(cfg.key,scope(owner,p),q.rows[0].token_box);
      if(Date.parse(grant.expiresAt)<=Date.now()+30000){
    if(p.mode==='telegram-bot'){
     let next;try{next=await telegramValidate(p,request,jsonResponse);}catch(e){return {ok:false,status:e?.status===429?429:409};}
     grant=next;
    }else{
     if(!grant.refresh)fail(409,'Reconnect expired OAuth grant');
     const next=await exchange(p,{grant_type:'refresh_token',refresh_token:grant.refresh},request);
                             grant=p.mode==='hubspot-mcp'?next:{...next,refresh:next.refresh||grant.refresh};
    }
    await c.query('UPDATE hub_oauth_connections SET token_box=$3,expires_at=$4,updated_at=now() WHERE owner_id=$1 AND connector_id=$2',[owner,p.id,seal(cfg.key,scope(owner,p),grant),grant.expiresAt]);
   }
      try{return {ok:true,value:await (p.mode==='telegram-bot'?telegramSession(p,grant.access,m[2]==='tools'?'list':'call',input,request,jsonResponse):p.mode?.endsWith('-rest')?restSession(p,grant.access,m[2]==='tools'?'list':'call',input,request,jsonResponse):mcpSession(p,grant.access,m[2]==='tools'?'list':'call',input,request))};}catch(e){return {ok:false,status:[400,429].includes(e.status)?e.status:503};}
  });if(!value.ok)fail(value.status,'MCP request failed');send(res,200,value.value);return true;
 }
 fail(404,'Unknown connector action');
}
