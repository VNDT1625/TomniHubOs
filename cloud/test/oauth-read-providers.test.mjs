import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {oauthMcpConfig,authorization,exchange} from '../src/oauth-mcp.mjs';
import {readDefinitions} from '../src/oauth-read-providers.mjs';
import {restSession} from '../src/oauth-provider-strategies.mjs';
import {resolveProviderCredentials} from '../src/local-connector-vault.mjs';
import {brokerMcpProvider,brokerMcpFacade} from '../src/broker-mcp-facade.mjs';
const row=id=>({id,...readDefinitions[id],clientId:'fixture-'+id,clientSecret:randomBytes(24).toString('base64url')});
const config=rows=>oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://fixture.invalid',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(rows)});
const get=id=>config([row(id)]).providers.get(id);
const run=(p,name,args,request,confirm=true)=>restSession(p,'fixture-access','call',{name,arguments:args,confirm},request,r=>r.json()).then(x=>JSON.parse(x.content[0].text));
const ids=['outlook','dropbox','notion'];
test('D-067 configs match official fixed endpoints; deny write scopes, tools and URL substitutions',()=>{
 for(const id of ids){
  const p=row(id);
  assert.equal(config([p]).providers.get(id).mode,id+'-rest');
  for(const bad of [{...p,resource:'https://fixture.invalid/'},{...p,authorize:'https://fixture.invalid/authorize'},{...p,token:'https://fixture.invalid/token'},{...p,scopes:[...p.scopes,'write']},{...p,tools:[...p.tools,'delete_file']},{...p,clientSecret:''}])assert.throws(()=>config([bad]));
 }
 const example=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8'));
 for(const id of ids){const v=example.find(x=>x.id===id),d=readDefinitions[id];assert.equal(v.credentialRef,id);for(const k of ['authorize','token','resource','scopes','tools'])assert.deepEqual(v[k],d[k]);assert.equal(v.clientSecret,undefined);}
});
test('provider authorization: personal Outlook PKCE, Dropbox offline PKCE, Notion owner=user capability flow',()=>{
 for(const id of ids){
  const p=get(id),u=new URL(authorization(p,'fixture-state','fixture-verifier'));
  assert.equal(u.origin+u.pathname,p.authorize);assert.equal(u.searchParams.get('state'),'fixture-state');assert.equal(u.searchParams.get('redirect_uri'),'https://fixture.invalid/v1/oauth-mcp/callback');
  assert.equal(u.searchParams.has('resource'),false);
  if(id==='notion'){assert.equal(u.searchParams.get('owner'),'user');assert.equal(u.searchParams.has('scope'),false);assert.equal(u.searchParams.has('code_challenge'),false);}
  else{assert.equal(u.searchParams.get('code_challenge_method'),'S256');assert.equal(u.searchParams.get('code_challenge').length,43);assert.equal(u.searchParams.get('scope'),p.scopes.join(' '));}
  if(id==='outlook')assert.equal(u.searchParams.get('response_mode'),'query');
  if(id==='dropbox')assert.equal(u.searchParams.get('token_access_type'),'offline');
 }
});
test('Outlook and Dropbox form exchange, refresh, Bearer and scope validation',async()=>{
 for(const id of ['outlook','dropbox']){
  const p=get(id),grant={access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:3600,scope:p.scopes.filter(s=>s!=='offline_access').join(' ')};
  const x=await exchange(p,{grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect,code_verifier:'fixture-verifier'},async(url,opt)=>{
   assert.equal(url,p.token);assert.equal(opt.redirect,'error');assert.equal(opt.headers['content-type'],'application/x-www-form-urlencoded');assert.equal(opt.body.get('client_id'),p.clientId);assert.equal(opt.body.get('client_secret'),p.clientSecret);assert.equal(opt.body.get('code_verifier'),'fixture-verifier');return Response.json(grant);
  });assert.equal(x.access,grant.access_token);
  await exchange(p,{grant_type:'refresh_token',refresh_token:x.refresh},async(_u,opt)=>{assert.equal(opt.body.get('grant_type'),'refresh_token');assert.equal(opt.body.get('refresh_token'),x.refresh);return Response.json({...grant,scope:undefined});});
  for(const bad of [{...grant,scope:'write'},{...grant,scope:p.scopes[0]},{...grant,scope:[]},{...grant,token_type:'Bot'}])await assert.rejects(exchange(p,{},async()=>Response.json(bad)),{status:503});
 }
});
test('Notion Basic/JSON code and refresh exchange; rotating refresh and bounded local renewal',async()=>{
 const p=get('notion'),grant={access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'bearer'};
 const result=await exchange(p,{grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect,code_verifier:'unused'},async(url,opt)=>{
  assert.equal(url,p.token);assert.equal(opt.headers.authorization,'Basic '+Buffer.from(p.clientId+':'+p.clientSecret).toString('base64'));assert.equal(opt.headers['Notion-Version'],'2025-09-03');
  assert.deepEqual(JSON.parse(opt.body),{grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect});return Response.json(grant);
 });
 assert.equal(result.refresh,grant.refresh_token);assert.ok(Date.parse(result.expiresAt)<=Date.now()+3600000);
 const next=await exchange(p,{grant_type:'refresh_token',refresh_token:result.refresh},async(_u,opt)=>{assert.deepEqual(JSON.parse(opt.body),{grant_type:'refresh_token',refresh_token:'fixture-refresh'});return Response.json({...grant,refresh_token:'fixture-rotated'});});
 assert.equal(next.refresh,'fixture-rotated');
  await assert.rejects(exchange(p,{},async()=>Response.json({...grant,refresh_token:undefined})),{status:503});
 await assert.rejects(exchange(p,{},async()=>Response.json({...grant,refresh_token:42})),{status:503});
 const nonRotating=await exchange(p,{grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect},async()=>Response.json({...grant,refresh_token:null}));
 assert.equal(nonRotating.refresh,null);assert.ok(Date.parse(nonRotating.expiresAt)<=Date.now()+3600000);
});
test('Outlook reads bounded metadata only; rejects raw URL, missing consent and unavailable scope',async()=>{
 const p=get('outlook');
 const profile=await run(p,'get_me',{},async(u,o)=>{assert.equal(u,p.resource+'me?$select=id,displayName');assert.equal(o.method,'GET');return Response.json({id:'fixture-id',displayName:'Fixture',mail:'omit'});});
  assert.deepEqual(profile,{id:'fixture-id',display_name:'Fixture'});
 await assert.rejects(run(p,'get_me',{},async()=>Response.json({error:'fixture'})),{status:503});
 const mail=await run(p,'list_messages',{},async(u,o)=>{assert.equal(u,p.resource+'me/messages?$top=25&$select=id,subject,receivedDateTime,isRead,hasAttachments');assert.equal(o.redirect,'error');return Response.json({value:Array.from({length:40},()=>({id:'fixture-mail',subject:'x',body:{content:'omit'},bodyPreview:'omit',attachments:['omit']})),'@odata.nextLink':'https://fixture.invalid/never-follow'});});
 assert.equal(mail.messages.length,25);assert.equal(mail.has_more,true);assert.ok(!JSON.stringify(mail).includes('omit'));
 for(const [name,args,confirm] of [['list_messages',{url:'https://fixture.invalid'},true],['send_mail',{},true],['get_me',{},false]])await assert.rejects(run(p,name,args,async()=>assert.fail(),confirm),{status:400});
 const limited=config([{...row('outlook'),scopes:['User.Read']}]).providers.get('outlook');
 assert.deepEqual((await restSession(limited,'fixture','list',{},async()=>assert.fail())).tools.map(x=>x.name),['get_me']);
});
test('Dropbox fixed read-only POST routes, path validation and minimized response',async()=>{
 const p=get('dropbox');
 const profile=await run(p,'get_me',{},async(u,o)=>{assert.equal(u,p.resource+'users/get_current_account');assert.equal(o.method,'POST');assert.equal(o.body,'null');return Response.json({account_id:'fixture',name:{display_name:'Fixture'},email:'omit'});});assert.deepEqual(profile,{id:'fixture',display_name:'Fixture'});
  await assert.rejects(run(p,'get_me',{},async()=>Response.json({name:{display_name:'fixture'}})),{status:503});
 const folder=await run(p,'list_folder',{path:'/Docs'},async(u,o)=>{assert.equal(u,p.resource+'files/list_folder');assert.deepEqual(JSON.parse(o.body),{path:'/Docs',recursive:false,include_deleted:false,limit:25});return Response.json({entries:[{'.tag':'file',id:'fixture',name:'a',path_display:'/Docs/a',size:5,content_hash:'omit'}],cursor:'omit',has_more:true});});
 assert.deepEqual(folder,{entries:[{id:'fixture',kind:'file',name:'a',path:'/Docs/a',size:5}],has_more:true});
 for(const args of [{path:'https://fixture.invalid'},{path:'/../x'},{path:'/x',recursive:true}])await assert.rejects(run(p,'list_folder',args,async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'list_folder',{},async()=>Response.json({entries:[]},{status:429})),{status:429});
});
test('Notion read definition: shared pages and immediate blocks only, pinned API version',async()=>{
 const p=get('notion'),pageId=randomUUID();
 const page={id:pageId,properties:{Name:{type:'title',title:[{plain_text:'Fixture'}]},Other:{type:'email',email:'omit'}},url:'omit'};
 const search=await run(p,'search_pages',{query:'Fixture'},async(u,o)=>{assert.equal(u,p.resource+'search');assert.equal(o.headers['Notion-Version'],'2025-09-03');assert.deepEqual(JSON.parse(o.body),{page_size:25,filter:{property:'object',value:'page'},query:'Fixture'});return Response.json({results:[page],has_more:false});});
 assert.deepEqual(search.pages,[{id:pageId,title:'Fixture',last_edited_time:null}]);
 assert.equal((await run(p,'get_page',{page_id:pageId},async(u,o)=>{assert.equal(u,p.resource+'pages/'+pageId);assert.equal(o.method,'GET');return Response.json(page);})).title,'Fixture');
 const blocks=await run(p,'list_blocks',{block_id:pageId},async(u,o)=>{assert.equal(u,p.resource+'blocks/'+pageId+'/children?page_size=25');return Response.json({results:[{id:pageId,type:'paragraph',paragraph:{rich_text:[{plain_text:'hello',href:'omit'}]},created_by:{id:'omit'}}]});});
 assert.equal(blocks.blocks[0].text,'hello');assert.ok(!JSON.stringify(blocks).includes('omit'));
 await assert.rejects(run(p,'get_page',{page_id:'../../users'},async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'create_page',{},async()=>assert.fail()),{status:400});
});
test('vault refs and facade allowlists remain bound; unregistered providers stay unavailable',async()=>{
 for(const id of ids){
  const {clientId,clientSecret,...p}=row(id),ref={...p,credentialRef:id};
  const rows=resolveProviderCredentials([ref],{TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true'},()=>({[id]:{clientId,clientSecret}}));assert.equal(rows[0].clientId,clientId);
  assert.throws(()=>resolveProviderCredentials([{...ref,credentialRef:'discord'}],{TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true'},()=>assert.fail()));
  const path='/v1/oauth-mcp/'+id+'/mcp';assert.equal(brokerMcpProvider(path),id);
  let output;const common={path,method:'POST',owner:randomUUID(),send:(_r,status,v)=>output={status,v}};
  await brokerMcpFacade({...common,cfg:{providers:new Map()}});assert.equal(output.status,503);
  await brokerMcpFacade({...common,cfg:config([row(id)]),body:async()=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'delete_file',arguments:{}}})});assert.equal(output.v.error.code,-32602);
 }
});
