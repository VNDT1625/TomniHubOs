import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {oauthMcpConfig,oauthMcpRoute,oauthCallback} from '../src/oauth-mcp.mjs';
import {D067_REDIRECT,resolveProviderCredentials} from '../src/local-connector-vault.mjs';
import {createDevBrokerStorage} from '../src/dev-broker-storage.mjs';
const ids=['outlook','dropbox','notion'];
const rows=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8')).filter(x=>ids.includes(x.id));
const env={TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://omni-mcp.xyz'};
const vault=Object.fromEntries(ids.map(id=>[id,{clientId:'fixture-'+id,clientSecret:randomBytes(32).toString('base64url')}]));
const config=(declared=rows,overrides={},loader=()=>vault)=>oauthMcpConfig({...env,...overrides,TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(declared)},loader);
test('D-067 requires exact DPAPI references, no inline or alternate credential lane',()=>{
 assert.equal(rows.length,3);
 let loads=0;const cfg=config(rows,{},()=>{loads++;return vault;});assert.equal(loads,1);
 for(const row of rows){
  assert.equal(cfg.providers.get(row.id).redirect,D067_REDIRECT);
  for(const bad of [{...row,credentialRef:undefined},{...row,credentialRef:'discord'},{...row,clientId:'fixture'},{...row,clientSecret:'fixture'},{...row,botToken:'fixture'},{...row,redirect:'https://fixture.invalid'},{...row,mode:'other'}]){
   assert.throws(()=>config([bad],{},()=>assert.fail('must reject before reading vault')),/D-067/);
  }
  assert.throws(()=>config([row],{TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'false'},()=>assert.fail()),/D-067/);
  for(const origin of ['http://omni-mcp.xyz','https://fixture.invalid','https://omni-mcp.xyz.evil.invalid','https://omni-mcp.xyz:443','https://omni-mcp.xyz/other'])assert.throws(()=>config([row],{TOMNY_CLOUD_ORIGIN:origin},()=>assert.fail()));
  assert.throws(()=>config([row],{},()=>({})),/credentials unavailable/);
  assert.throws(()=>resolveProviderCredentials([row],env,()=>({[row.id]:{clientId:'fixture',clientSecret:'short'}})),/credentials unavailable/);
 }
 assert.equal(config(rows,{TOMNY_CLOUD_ORIGIN:'https://omni-mcp.xyz/'}).providers.size,3);
});
for(const row of rows)test(row.id+' start/callback/read/disconnect: owner scope, state replay and encrypted storage',async()=>{
 const cfg=config([row]),p=cfg.providers.get(row.id),store=createDevBrokerStorage(':memory:'),owner=randomUUID(),other=randomUUID();
 const root='/v1/oauth-mcp/'+row.id,secretText=randomBytes(32).toString('base64url');
 let exchanges=0,reads=0;
 const grant={access_token:secretText,refresh_token:randomBytes(24).toString('base64url'),token_type:'bearer',expires_in:3600,...(row.id==='notion'?{}:{scope:p.scopes.filter(x=>x!=='offline_access').join(' ')})};
 const request=async(url,opts)=>{
  assert.equal(opts.redirect,'error');
  if(url===p.token){
   exchanges++;const b=row.id==='notion'?JSON.parse(opts.body):Object.fromEntries(opts.body);
   assert.equal(b.redirect_uri,D067_REDIRECT);assert.equal(b.grant_type,'authorization_code');
   if(row.id!=='notion')assert.equal(b.code_verifier.length,43);
   return Response.json(grant);
  }
  reads++;assert.equal(opts.headers.authorization,'Bearer '+secretText);assert.ok(url.startsWith(p.resource));
  if(row.id==='outlook')return Response.json({id:'fixture',displayName:'Fixture'});
  if(row.id==='dropbox')return Response.json({account_id:'fixture',name:{display_name:'Fixture'}});
  return Response.json({results:[],has_more:false});
 };
 const invoke=async(path,method,input={},actor=owner)=>{
  let result;await oauthMcpRoute({path,method,owner:actor,cfg,...store,body:async()=>input,send:(_r,status,value)=>result={status,value},request});return result;
 };
 try{
  await assert.rejects(invoke(root+'/start','POST',{confirm:false}),{status:400});
  const start=await invoke(root+'/start','POST',{confirm:true});
  const auth=new URL(start.value.url);assert.equal(auth.searchParams.get('redirect_uri'),D067_REDIRECT);
  assert.equal(auth.searchParams.has('client_secret'),false);
  const callback=new URL(D067_REDIRECT);callback.searchParams.set('state',auth.searchParams.get('state'));callback.searchParams.set('code','fixture-code');
  const wrong=new URL(callback);wrong.pathname='/oauth/callback/hubspot';
  await assert.rejects(oauthCallback({url:wrong,cfg,transaction:store.transaction,request}),{status:400});assert.equal(exchanges,0);
  await oauthCallback({url:callback,cfg,transaction:store.transaction,request});assert.equal(exchanges,1);
  await assert.rejects(oauthCallback({url:callback,cfg,transaction:store.transaction,request}),{status:400});assert.equal(exchanges,1);
  const stored=await store.db.query('SELECT token_box FROM hub_oauth_connections WHERE owner_id=$1 AND connector_id=$2',[owner,row.id]);assert.equal(stored.rowCount,1);assert.ok(!stored.rows[0].token_box.includes(secretText));assert.equal(stored.rows[0].token_box.split('.').length,3);
  const status=await invoke('/v1/oauth-mcp','GET');assert.equal(status.value.items[0].connected,true);assert.ok(!JSON.stringify(status).includes(secretText));
  assert.equal((await invoke('/v1/oauth-mcp','GET',{},other)).value.items[0].connected,false);
  const name=p.tools[0],input={name,arguments:{},confirm:true};
  await assert.rejects(invoke(root+'/call','POST',input,other),{status:404});assert.equal(reads,0);
  await assert.rejects(invoke(root+'/call','POST',{...input,confirm:false}),{status:400});
  await assert.rejects(invoke(root+'/call','POST',{...input,name:'delete_file'}),{status:400});
  assert.equal((await invoke(root+'/call','POST',input)).status,200);assert.equal(reads,1);
  await invoke(root,'DELETE',{},other);assert.equal((await invoke('/v1/oauth-mcp','GET')).value.items[0].connected,true);
  await invoke(root,'DELETE');assert.equal((await invoke('/v1/oauth-mcp','GET')).value.items[0].connected,false);
  await assert.rejects(invoke(root+'/call','POST',input),{status:404});assert.equal(reads,1);
 }finally{store.close();}
});
