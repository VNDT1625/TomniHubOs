import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {oauthMcpConfig,oauthCallback,authorization,exchange,HUBSPOT_CALLBACK,isOauthCallbackPath,seal} from '../src/oauth-mcp.mjs';
import {resolveProviderCredentials} from '../src/local-connector-vault.mjs';
const base={TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:Buffer.alloc(32,1).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://cloud.example.test'};
const p={id:'hubspot',clientId:'fixture',clientSecret:'fixture-secret',authorize:'https://app.hubspot.com/oauth/authorize',token:'https://api.hubapi.com/oauth/2026-03/token',resource:'https://api.hubapi.com/',scopes:['oauth'],tools:[]};
const hubspotMcp={id:'hubspot-mcp',clientId:'mcp-fixture',clientSecret:'fixture-secret',authorize:'https://mcp.hubspot.com/oauth/authorize/user',token:'https://mcp.hubspot.com/oauth/v3/token',resource:'https://mcp.hubspot.com/',scopes:[],tools:['get_user_details']};
test('HubSpot project static config matches current platform and owner scope/redirect contract',()=>{
 const root=new URL('../connectors/hubspot-project/',import.meta.url);
 const project=JSON.parse(readFileSync(new URL('hsproject.json',root),'utf8'));
 const app=JSON.parse(readFileSync(new URL('src/app/app-hsmeta.json',root),'utf8'));
 assert.deepEqual(project,{name:'tomny-connectors',srcDir:'src',platformVersion:'2026.09'});
 assert.equal(app.type,'app');assert.match(app.uid,/^[A-Za-z0-9_.-]{1,64}$/);
 assert.equal(app.config.name,'Tomny Connectors');assert.equal(app.config.distribution,'marketplace');
 assert.equal(app.config.auth.type,'oauth');assert.deepEqual(app.config.auth.redirectUrls,[HUBSPOT_CALLBACK]);
 assert.deepEqual(app.config.auth.requiredScopes,['oauth',...['contacts','companies','deals','tickets'].flatMap(o=>['read','write'].map(a=>'crm.objects.'+o+'.'+a))]);
 assert.deepEqual(app.config.auth.optionalScopes,[]);assert.deepEqual(app.config.auth.conditionallyRequiredScopes,[]);
});
test('HubSpot callback uses exact public URL; existing route remains available',()=>{
 const cfg=oauthMcpConfig({...base,TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([p,{...p,id:'other'}])});
 assert.equal(cfg.providers.get('hubspot').redirect,HUBSPOT_CALLBACK);
 assert.equal(new URL(authorization(cfg.providers.get('hubspot'),'state','verifier')).searchParams.get('redirect_uri'),HUBSPOT_CALLBACK);
 assert.equal(cfg.providers.get('other').redirect,'https://cloud.example.test/v1/oauth-mcp/callback');
 assert.equal(isOauthCallbackPath('/oauth/callback/hubspot'),true);
 assert.equal(isOauthCallbackPath('/v1/oauth-mcp/callback'),true);
 assert.equal(isOauthCallbackPath('/oauth/callback/other'),false);
});
test('HubSpot MCP uses its own registered callback and S256, distinct from Projects CRM',()=>{
 const m=hubspotMcp;
 const cfg=oauthMcpConfig({...base,TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([p,m])});
 const u=new URL(authorization(cfg.providers.get('hubspot-mcp'),'state','verifier'));
 assert.equal(u.searchParams.get('redirect_uri'),HUBSPOT_CALLBACK);
 assert.equal(u.searchParams.get('code_challenge_method'),'S256');
 assert.equal(u.searchParams.has('scope'),false);
   assert.notEqual(cfg.providers.get('hubspot-mcp').clientId,cfg.providers.get('hubspot').clientId);
});
test('HubSpot MCP token grants reject unconfigured scopes and require a rotating refresh token',async()=>{
 const provider=oauthMcpConfig({...base,TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([hubspotMcp])}).providers.get('hubspot-mcp');
 assert.ok(provider);
 const grant=await exchange(provider,{grant_type:'authorization_code',code:'fixture-code',redirect_uri:HUBSPOT_CALLBACK,code_verifier:'fixture-verifier'},async(url,opt)=>{
  assert.equal(url,provider.token);assert.equal(opt.redirect,'error');
  const body=new URLSearchParams(opt.body);assert.equal(body.get('client_id'),hubspotMcp.clientId);assert.equal(body.get('client_secret'),hubspotMcp.clientSecret);
  assert.equal(body.get('redirect_uri'),HUBSPOT_CALLBACK);assert.equal(body.get('code_verifier'),'fixture-verifier');
  return Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:1800});
 });
 assert.equal(grant.refresh,'fixture-refresh');
   await assert.rejects(exchange(provider,{grant_type:'authorization_code',code:'fixture-code'},async()=>Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:1800,scope:'crm.objects.contacts.write'})),e=>e.status===503&&e.oauthStage==='TOKEN_SCOPE_REJECTED');
  await assert.rejects(exchange(provider,{grant_type:'authorization_code',code:'fixture-code'},async()=>Response.json({access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:1800,scope:{write:true}})),e=>e.status===503&&e.oauthStage==='TOKEN_SCOPE_REJECTED');
 await assert.rejects(exchange(provider,{grant_type:'authorization_code',code:'fixture-code'},async()=>Response.json({access_token:'fixture-access',token_type:'Bearer',expires_in:1800})),e=>e.status===503&&e.oauthStage==='TOKEN_GRANT_REJECTED');
 const rotated=await exchange(provider,{grant_type:'refresh_token',refresh_token:'fixture-refresh'},async()=>Response.json({access_token:'fixture-next',refresh_token:'fixture-rotated',token_type:'Bearer',expires_in:1800}));
 assert.equal(rotated.refresh,'fixture-rotated');
 await assert.rejects(exchange(provider,{grant_type:'refresh_token',refresh_token:'fixture-refresh'},async()=>Response.json({access_token:'fixture-next',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:1800})),e=>e.status===503&&e.oauthStage==='TOKEN_GRANT_REJECTED');
});
test('HubSpot MCP network and timeout failures are generic and never echo credentials',async()=>{
 const provider=oauthMcpConfig({...base,TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([hubspotMcp])}).providers.get('hubspot-mcp');
 assert.ok(provider);
 for(const failure of [new Error('socket timeout fixture-access-token fixture-client-secret'),new DOMException('request aborted fixture-refresh-token','TimeoutError')]){
  await assert.rejects(exchange(provider,{grant_type:'authorization_code',code:'fixture-code'},async()=>{throw failure;}),e=>{
   assert.equal(e.status,503);assert.equal(e.oauthStage,'TOKEN_TRANSPORT_FAILED');assert.equal(e.message,'OAuth exchange failed');
   assert.doesNotMatch(JSON.stringify(e),/fixture-access-token|fixture-client-secret|fixture-refresh-token/);return true;
  });
 }
 await assert.rejects(exchange(provider,{grant_type:'authorization_code',code:'fixture-code'},async()=>Response.json({error:'invalid_client',error_description:'fixture-client-secret'},{status:401})),e=>{
  assert.equal(e.status,503);assert.equal(e.oauthStage,'TOKEN_HTTP_REJECTED');assert.doesNotMatch(JSON.stringify(e),/fixture-client-secret/);return true;
 });
});
test('wrong callback rejects without consuming state or exchanging code',async()=>{
 const cfg=oauthMcpConfig({...base,TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([p])});
 let calls=0;
 await assert.rejects(oauthCallback({url:new URL('https://cloud.example.test/v1/oauth-mcp/callback?state='+'x'.repeat(43)+'&code=fixture'),cfg,transaction:fn=>fn({query:async()=>{calls++;return {rowCount:1,rows:[{owner_id:'owner',connector_id:'hubspot'}]};}}),request:()=>{throw Error('unexpected exchange');}}),{status:400});
 assert.equal(calls,1);
});
test('correct callback consumes state and exchanges with same registered redirect',async()=>{
 const cfg=oauthMcpConfig({...base,TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify([p])});
 const provider=cfg.providers.get('hubspot');
 const {createHash}=await import('node:crypto');
 const tag='tomny-oauth-mcp:v1:owner:hubspot:'+createHash('sha256').update(JSON.stringify([provider.clientId,provider.authorize,provider.token,provider.resource,provider.scopes,provider.tools])).digest('hex');
 const pending={owner_id:'owner',connector_id:'hubspot',verifier_box:seal(cfg.key,tag+':pending','fixture-verifier')};
 let consumed=0,stored=0;
 await oauthCallback({url:new URL(HUBSPOT_CALLBACK+'?state='+'x'.repeat(43)+'&code=fixture'),cfg,transaction:fn=>fn({query:async sql=>{
  if(sql.startsWith('SELECT owner_id'))return {rowCount:1,rows:[pending]};
  if(sql.startsWith('DELETE')){consumed++;return {rowCount:1,rows:[pending]};}
  if(sql.startsWith('INSERT'))stored++;
  return {rowCount:1,rows:[]};
 }}),request:async(url,opt)=>{assert.equal(opt.body.get('redirect_uri'),HUBSPOT_CALLBACK);return Response.json({access_token:'fixture-token',token_type:'bearer',expires_in:1800});}});
 assert.equal(consumed,1);assert.equal(stored,1);
});
test('local DPAPI references opt-in and bind provider identity; cannot mix credentials',()=>{
 const fake={'asana-mcp':{clientId:'fixture-mcp',clientSecret:'fixture-secret'},'asana-api':{clientId:'fixture-api',clientSecret:'fixture-secret'}};
 const env={TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true'},row={id:'asana',credentialRef:'asana-mcp'};
 assert.throws(()=>resolveProviderCredentials([row],{},()=>fake));
 assert.throws(()=>resolveProviderCredentials([{...row,credentialRef:'asana-api'}],env,()=>fake));
 assert.throws(()=>resolveProviderCredentials([{...row,clientId:'inline'}],env,()=>fake));
 assert.throws(()=>resolveProviderCredentials([{id:'hubspot',credentialRef:'hubspot-mcp'}],env,()=>fake));
 assert.equal(resolveProviderCredentials([row,{id:'asana-api',credentialRef:'asana-api'}],env,()=>fake)[1].clientId,'fixture-api');
});
