import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {oauthMcpConfig,authorization,exchange,oauthCallback,seal} from '../src/oauth-mcp.mjs';
import {readDefinitions} from '../src/oauth-read-providers.mjs';
import {restSession,shopifyCallbackValid} from '../src/oauth-provider-strategies.mjs';
import {resolveProviderCredentials} from '../src/local-connector-vault.mjs';
import {brokerMcpProvider,brokerMcpFacade} from '../src/broker-mcp-facade.mjs';
const row=id=>({id,...readDefinitions[id],clientId:'fixture-'+id,clientSecret:randomBytes(24).toString('base64url')});
const d067=new Set(['outlook','onedrive','dropbox','notion']);
const localEnv={TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true',TOMNY_CLOUD_ORIGIN:'https://omni-mcp.xyz'};
const config=rows=>{
 const vault={},local=rows.some(r=>d067.has(r.id));
 const declared=rows.map(r=>{if(!d067.has(r.id))return r;const {clientId,clientSecret,mode,...rest}=r;vault[r.id]={clientId,clientSecret};return {...rest,credentialRef:r.id};});
 return oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://fixture.invalid',...(local?localEnv:{}),TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(declared)},()=>vault);
};
const get=id=>config([row(id)]).providers.get(id);
const run=(p,name,args,request,confirm=true)=>restSession(p,'fixture-access','call',{name,arguments:args,confirm},request,r=>r.json()).then(x=>JSON.parse(x.content[0].text));
const ids=['outlook','onedrive','dropbox','notion','zoom','figma','canva'];
test('D-067/D-068 configs match official fixed endpoints; deny write scopes, tools and URL substitutions',()=>{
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
  assert.equal(u.origin+u.pathname,p.authorize);assert.equal(u.searchParams.get('state'),'fixture-state');assert.equal(u.searchParams.get('redirect_uri'),d067.has(id)?'https://omni-mcp.xyz/v1/oauth-mcp/callback':'https://fixture.invalid/v1/oauth-mcp/callback');
  assert.equal(u.searchParams.has('resource'),false);
    if(id==='notion'){assert.equal(u.searchParams.get('owner'),'user');assert.equal(u.searchParams.has('scope'),false);assert.equal(u.searchParams.has('code_challenge'),false);}
  else if(id==='zoom'){assert.equal(u.searchParams.has('scope'),false);assert.equal(u.searchParams.has('code_challenge'),false);assert.equal(u.searchParams.has('code_challenge_method'),false);}
  else{assert.equal(u.searchParams.get('code_challenge_method'),'S256');assert.equal(u.searchParams.get('code_challenge').length,43);assert.equal(u.searchParams.get('scope'),p.scopes.join(' '));}
     if(['outlook','onedrive'].includes(id))assert.equal(u.searchParams.get('response_mode'),'query');
  if(id==='dropbox')assert.equal(u.searchParams.get('token_access_type'),'offline');
 }
});
test('Outlook and Dropbox form exchange, refresh, Bearer and scope validation',async()=>{
 for(const id of ['outlook','onedrive','dropbox']){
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
test('OneDrive reads bounded item metadata only; rejects path ids, write tools and unavailable scope',async()=>{
 const p=get('onedrive');
 const profile=await run(p,'get_me',{},async(u,o)=>{assert.equal(u,p.resource+'me?$select=id,displayName');assert.equal(o.method,'GET');return Response.json({id:'fixture-id',displayName:'Fixture',mail:'omit'});});
 assert.deepEqual(profile,{id:'fixture-id',display_name:'Fixture'});
 const root=await run(p,'list_drive_items',{},async(u,o)=>{assert.equal(u,p.resource+'me/drive/root/children?$top=25&$select=id,name,size,file,folder,lastModifiedDateTime');assert.equal(o.redirect,'error');return Response.json({value:[{id:'01FIXTURE',name:'Docs',size:0,folder:{childCount:3},webUrl:'omit',lastModifiedDateTime:'2026-12-07T01:00:00Z'},{id:'1234ABC!42',name:'a.txt',size:5,file:{mimeType:'text/plain'},'@microsoft.graph.downloadUrl':'omit'}],'@odata.nextLink':'https://fixture.invalid/never-follow'});});
 assert.deepEqual(root,{items:[{id:'01FIXTURE',name:'Docs',kind:'folder',size:0,mime_type:null,child_count:3,modified_at:'2026-12-07T01:00:00Z'},{id:'1234ABC!42',name:'a.txt',kind:'file',size:5,mime_type:'text/plain',child_count:null,modified_at:null}],has_more:true});
 const folder=await run(p,'list_drive_items',{item_id:'01FIXTURE'},async(u)=>{assert.equal(u,p.resource+'me/drive/items/01FIXTURE/children?$top=25&$select=id,name,size,file,folder,lastModifiedDateTime');return Response.json({value:[]});});
 assert.deepEqual(folder,{items:[],has_more:false});
 const one=await run(p,'get_drive_item',{item_id:'1234ABC!42'},async(u)=>{assert.equal(u,p.resource+'me/drive/items/1234ABC!42?$select=id,name,size,file,folder,lastModifiedDateTime,createdDateTime');return Response.json({id:'1234ABC!42',name:'a.txt',size:5,file:{mimeType:'text/plain'},createdDateTime:'2026-12-01T01:00:00Z',lastModifiedDateTime:'2026-12-07T01:00:00Z',webUrl:'omit',parentReference:{path:'omit'}});});
 assert.deepEqual(one,{id:'1234ABC!42',name:'a.txt',kind:'file',size:5,mime_type:'text/plain',child_count:null,modified_at:'2026-12-07T01:00:00Z',created_at:'2026-12-01T01:00:00Z'});
 assert.ok(!JSON.stringify([root,one]).includes('omit'));
 await assert.rejects(run(p,'get_drive_item',{item_id:'../secret'},async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'get_drive_item',{item_id:'a/b'},async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'list_drive_items',{item_id:'x',extra:true},async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'delete_item',{item_id:'01FIXTURE'},async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'list_drive_items',{},async()=>Response.json({value:[]},{status:429})),{status:429});
 await assert.rejects(run(p,'get_drive_item',{item_id:'01FIXTURE'},async()=>Response.json({error:'fixture'})),{status:503});
 const limited=config([{...row('onedrive'),scopes:['User.Read']}]).providers.get('onedrive');
 assert.deepEqual((await restSession(limited,'fixture','list',{},async()=>assert.fail())).tools.map(x=>x.name),['get_me']);
 assert.equal(brokerMcpProvider('/v1/oauth-mcp/onedrive/mcp'),'onedrive');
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
test('Zoom and Canva Basic form exchange; exact scope attestation',async()=>{
 for(const id of ['zoom','canva']){
  const p=get(id),grant={access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,scope:p.scopes.join(' ')};
  const x=await exchange(p,{grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect,code_verifier:'fixture-verifier'},async(url,opt)=>{
   assert.equal(url,p.token);assert.equal(opt.headers.authorization,'Basic '+Buffer.from(p.clientId+':'+p.clientSecret).toString('base64'));assert.equal(opt.headers['content-type'],'application/x-www-form-urlencoded');
   assert.equal(opt.body.get('client_id'),null);assert.equal(opt.body.get('client_secret'),null);
   assert.equal(opt.body.get('code_verifier'),id==='zoom'?null:'fixture-verifier');return Response.json(grant);
  });assert.equal(x.access,'fixture-access');assert.equal(x.refresh,'fixture-refresh');
  await exchange(p,{grant_type:'refresh_token',refresh_token:x.refresh},async(url,opt)=>{assert.equal(url,p.token);assert.equal(opt.body.get('grant_type'),'refresh_token');return Response.json({...grant,refresh_token:'fixture-rotated'});});
  for(const bad of [{...grant,scope:undefined},{...grant,scope:p.scopes[0]},{...grant,scope:p.scopes.join(' ')+' write'},{...grant,token_type:'Bot'},{...grant,expires_in:0}])await assert.rejects(exchange(p,{},async()=>Response.json(bad)),{status:503});
 }
});
test('Figma Basic exchange, dedicated refresh endpoint and 90-day grant bound',async()=>{
 const p=get('figma'),grant={access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'bearer',expires_in:7776000,user_id_string:'omit'};
 const result=await exchange(p,{grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect,code_verifier:'fixture-verifier'},async(url,opt)=>{
  assert.equal(url,p.token);assert.equal(opt.headers.authorization,'Basic '+Buffer.from(p.clientId+':'+p.clientSecret).toString('base64'));assert.equal(opt.body.get('client_id'),null);assert.equal(opt.body.get('code_verifier'),'fixture-verifier');return Response.json(grant);
 });
 assert.equal(result.refresh,'fixture-refresh');assert.ok(Date.parse(result.expiresAt)<=Date.now()+604800000);assert.ok(Date.parse(result.expiresAt)>Date.now()+600000000);
 const next=await exchange(p,{grant_type:'refresh_token',refresh_token:result.refresh},async(url,opt)=>{assert.equal(url,'https://api.figma.com/v1/oauth/refresh');assert.equal(opt.body.get('grant_type'),null);assert.equal(opt.body.get('refresh_token'),'fixture-refresh');assert.equal(opt.body.get('client_id'),null);return Response.json({access_token:'fixture-next',token_type:'bearer',expires_in:7776000});});
 assert.equal(next.access,'fixture-next');assert.equal(next.refresh,null);
 for(const bad of [{...grant,expires_in:7776001},{...grant,expires_in:undefined},{...grant,refresh_token:42},{...grant,token_type:'Bot'}])await assert.rejects(exchange(p,{},async()=>Response.json(bad)),{status:503});
});
test('Zoom reads bounded meeting metadata only; no join links, passwords or email',async()=>{
 const p=get('zoom');
 const profile=await run(p,'get_me',{},async(u,o)=>{assert.equal(u,p.resource+'users/me');assert.equal(o.method,'GET');return Response.json({id:'fixture-user',display_name:'Fixture User',email:'omit',pmi:1234567890,type:2,timezone:'Asia/Ho_Chi_Minh'});});
 assert.deepEqual(profile,{id:'fixture-user',display_name:'Fixture User',type:2,timezone:'Asia/Ho_Chi_Minh'});
 const list=await run(p,'list_meetings',{},async(u)=>{assert.equal(u,p.resource+'users/me/meetings?type=scheduled&page_size=25');return Response.json({meetings:Array.from({length:40},()=>({id:12345678901,topic:'Standup',type:2,start_time:'2026-12-08T02:00:00Z',duration:30,timezone:'Asia/Ho_Chi_Minh',join_url:'omit',password:'omit'})),next_page_token:'omit-token'});});
 assert.equal(list.meetings.length,25);assert.equal(list.has_more,true);assert.ok(!JSON.stringify(list).includes('omit'));
 const one=await run(p,'get_meeting',{meeting_id:'12345678901'},async(u)=>{assert.equal(u,p.resource+'meetings/12345678901');return Response.json({id:12345678901,topic:'Review',type:2,status:'waiting',start_time:'2026-12-08T02:00:00Z',duration:60,timezone:'Asia/Ho_Chi_Minh',agenda:'Weekly',join_url:'omit',start_url:'omit',password:'omit',host_email:'omit'});});
 assert.deepEqual(one,{id:12345678901,topic:'Review',type:2,status:'waiting',start_time:'2026-12-08T02:00:00Z',duration:60,timezone:'Asia/Ho_Chi_Minh',agenda:'Weekly'});
 for(const args of [{meeting_id:'123'},{meeting_id:'../../users'},{meeting_id:'12345678901',extra:true}])await assert.rejects(run(p,'get_meeting',args,async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'list_meetings',{},async()=>Response.json({meetings:[]},{status:429})),{status:429});
 await assert.rejects(run(p,'create_meeting',{},async()=>assert.fail()),{status:400});
});
test('Figma reads identity and file metadata only; no content, thumbnails or creator data',async()=>{
 const p=get('figma');
 const profile=await run(p,'get_me',{},async(u)=>{assert.equal(u,p.resource+'me');return Response.json({id:'123456789',handle:'fixture',email:'omit',img_url:'omit'});});
 assert.deepEqual(profile,{id:'123456789',handle:'fixture'});
 const meta=await run(p,'get_file_metadata',{file_key:'AbCdEfGh1234567890'},async(u,o)=>{assert.equal(u,p.resource+'files/AbCdEfGh1234567890/meta');assert.equal(o.method,'GET');return Response.json({file:{name:'Homepage',folder_name:'Product',last_touched_at:'2026-12-07T01:00:00Z',creator:{handle:'omit'},last_touched_by:{handle:'omit'},thumbnail_url:'omit',editorType:'figma',version:'123',role:'owner',link_access:'inherit',url:'omit'}});});
 assert.deepEqual(meta,{name:'Homepage',folder_name:'Product',last_touched_at:'2026-12-07T01:00:00Z',editor_type:'figma',version:'123',role:'owner',link_access:'inherit'});
 assert.ok(!JSON.stringify(meta).includes('omit'));
 for(const args of [{file_key:'short'},{file_key:'../me'},{file_key:'AbCdEfGh1234567890',depth:1}])await assert.rejects(run(p,'get_file_metadata',args,async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'get_file_metadata',{file_key:'AbCdEfGh1234567890'},async()=>Response.json({file:{}})),{status:503});
});
test('Canva reads design and folder metadata only; no temporary URLs',async()=>{
 const p=get('canva');
 const profile=await run(p,'get_me',{},async(u)=>{assert.equal(u,p.resource+'users/me');return Response.json({team_user:{user_id:'fixture-user',team_id:'fixture-team'}});});
 assert.deepEqual(profile,{user_id:'fixture-user',team_id:'fixture-team'});
 const designs=await run(p,'list_designs',{query:'poster sale'},async(u)=>{assert.equal(u,p.resource+'designs?limit=25&query=poster%20sale');return Response.json({items:Array.from({length:40},()=>({id:'DAGfixture',title:'Poster',page_count:3,created_at:1765000000,updated_at:1765100000,design_types:['doc'],urls:{edit_url:'omit'},thumbnail:{url:'omit'}})),continuation:'omit-token'});});
 assert.equal(designs.designs.length,25);assert.equal(designs.has_more,true);assert.ok(!JSON.stringify(designs).includes('omit'));
 const items=await run(p,'list_folder_items',{},async(u)=>{assert.equal(u,p.resource+'folders/root/items?limit=25');return Response.json({items:[{type:'folder',folder:{id:'FAfixture',name:'Brand',updated_at:1765100000,thumbnail:{url:'omit'}}},{type:'design',design:{id:'DAGfixture',title:'Poster',updated_at:1765100000,urls:{view_url:'omit'}}},{type:'image',image:{id:'MAfixture',name:'Logo',updated_at:1765100000}}]});});
 assert.deepEqual(items,{items:[{type:'folder',id:'FAfixture',name:'Brand',updated_at:1765100000},{type:'design',id:'DAGfixture',name:'Poster',updated_at:1765100000},{type:'image',id:'MAfixture',name:'Logo',updated_at:1765100000}],has_more:false});
 for(const args of [{folder_id:'../root'},{folder_id:'FA fixture'}])await assert.rejects(run(p,'list_folder_items',args,async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'list_designs',{query:'x'.repeat(256)},async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'create_design',{},async()=>assert.fail()),{status:400});
});

test('Box OAuth uses root_readonly and the documented confidential-client flow',()=>{
  const p=get('box');
  assert.equal(p.mode,'box-rest');
  assert.equal(p.authorize,'https://account.box.com/api/oauth2/authorize');
  assert.equal(p.token,'https://api.box.com/oauth2/token');
  assert.equal(p.resource,'https://api.box.com/2.0/');
  assert.deepEqual(p.scopes,['root_readonly']);
  assert.deepEqual(p.tools,['list_root_items','get_file_metadata','get_folder_metadata']);
  const u=new URL(authorization(p,'fixture-state','fixture-verifier'));
  assert.equal(u.searchParams.get('scope'),'root_readonly');
  assert.equal(u.searchParams.get('state'),'fixture-state');
  assert.equal(u.searchParams.has('code_challenge'),false);
  assert.equal(u.searchParams.has('code_challenge_method'),false);
  const example=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8'));
  const v=example.find(x=>x.id==='box');
  assert.equal(v.credentialRef,'box');
  assert.deepEqual(v.scopes,p.scopes);
  assert.deepEqual(v.tools,p.tools);
  assert.throws(()=>config([{...row('box'),scopes:['root_readwrite']}]));
  assert.throws(()=>config([{...row('box'),tools:[...p.tools,'upload_file']}]));
});
test('Box OAuth exchanges and rotates a refresh token without unsupported PKCE fields',async()=>{
  const p=get('box'),form={grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect,code_verifier:'must-not-be-sent'};
  const grant={access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600};
  const result=await exchange(p,form,async(url,opt)=>{
    assert.equal(url,p.token);
    assert.equal(opt.body.get('client_id'),p.clientId);
    assert.equal(opt.body.get('client_secret'),p.clientSecret);
    assert.equal(opt.body.get('code_verifier'),null);
    return Response.json(grant);
  });
  assert.equal(result.refresh,'fixture-refresh');
  const refreshed=await exchange(p,{grant_type:'refresh_token',refresh_token:'old-refresh'},async(url,opt)=>{
    assert.equal(url,p.token);assert.equal(opt.body.get('refresh_token'),'old-refresh');
    return Response.json({...grant,refresh_token:'new-refresh'});
  });
  assert.equal(refreshed.refresh,'new-refresh');
  await assert.rejects(exchange(p,form,async()=>Response.json({...grant,refresh_token:undefined})),{status:503});
  await assert.rejects(exchange(p,{grant_type:'refresh_token',refresh_token:'old-refresh'},async()=>Response.json({...grant,refresh_token:'old-refresh'})),{status:503});
});
test('Box REST adapter exposes bounded metadata only and never downloads files',async()=>{
  const p=get('box');
  const item={id:'12345',type:'file',name:'report.pdf',size:4096,created_at:'2026-12-01T00:00:00Z',modified_at:'2026-12-06T00:00:00Z',shared_link:'https://box.example/private',content:'do-not-return'};
  const list=await run(p,'list_root_items',{},async(u,o)=>{
    assert.equal(u,p.resource+'folders/0/items?limit=25&offset=0&fields=id,type,name,size,created_at,modified_at');
    assert.equal(o.method,'GET');assert.equal(o.headers.authorization,'Bearer fixture-access');assert.equal(o.redirect,'error');
    return Response.json({entries:Array.from({length:40},(_,i)=>({...item,id:String(12345+i)})),total_count:40});
  });
  assert.equal(list.items.length,25);assert.equal(list.has_more,true);assert.ok(!JSON.stringify(list).includes('shared_link'));assert.ok(!JSON.stringify(list).includes('content'));
  const file=await run(p,'get_file_metadata',{file_id:'12345'},async(u,o)=>{
    assert.equal(u,p.resource+'files/12345?fields=id,type,name,size,created_at,modified_at');assert.equal(o.method,'GET');
    return Response.json(item);
  });
  assert.deepEqual(file,{item_id:'12345',type:'file',name:'report.pdf',size:4096,created_at:'2026-12-01T00:00:00Z',modified_at:'2026-12-06T00:00:00Z'});
  const folder=await run(p,'get_folder_metadata',{folder_id:'0'},async(u,o)=>{
    assert.equal(u,p.resource+'folders/0?fields=id,type,name,created_at,modified_at');assert.equal(o.method,'GET');
    return Response.json({id:'0',type:'folder',name:'All Files',created_at:'2026-12-01T00:00:00Z',modified_at:'2026-12-06T00:00:00Z'});
  });
  assert.equal(folder.type,'folder');
  for(const args of [{file_id:'../files'},{file_id:'bad'},{file_id:'12345',extra:true}])await assert.rejects(run(p,'get_file_metadata',args,async()=>assert.fail()),{status:400});
  for(const args of [{folder_id:'../folders'},{folder_id:'bad'},{folder_id:'0',extra:true}])await assert.rejects(run(p,'get_folder_metadata',args,async()=>assert.fail()),{status:400});
  await assert.rejects(run(p,'download_file',{file_id:'12345'},async()=>assert.fail()),{status:400});
});
test('Box DPAPI binding and broker route remain provider-specific',async()=>{
  const {clientId,clientSecret,mode,...provider}=row('box'),ref={...provider,credentialRef:'box'};
  const rows=resolveProviderCredentials([ref],localEnv,()=>({box:{clientId,clientSecret}}));
  assert.equal(rows[0].clientId,clientId);
  assert.throws(()=>resolveProviderCredentials([{...ref,credentialRef:'asana'}],localEnv,()=>assert.fail()));
  assert.equal(brokerMcpProvider('/v1/oauth-mcp/box/mcp'),'box');
  let output;
  await brokerMcpFacade({path:'/v1/oauth-mcp/box/mcp',method:'POST',owner:'fixture-owner',cfg:{providers:new Map()},send:(_r,status,value)=>output={status,value}});
  assert.equal(output.status,503);
  const tools=await restSession(get('box'),'fixture-access','list',{},async()=>assert.fail());
  assert.deepEqual(tools.tools.map(t=>t.name),['list_root_items','get_file_metadata','get_folder_metadata']);
});
test('Microsoft enterprise uses a work-school OAuth authority and read-only Graph scopes',()=>{
  const p=get('microsoft-enterprise');
  assert.equal(p.mode,'microsoft-enterprise-rest');
  assert.equal(p.authorize,'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize');
  assert.equal(p.token,'https://login.microsoftonline.com/organizations/oauth2/v2.0/token');
  assert.equal(p.resource,'https://graph.microsoft.com/v1.0/');
  assert.deepEqual(p.scopes,['Sites.Read.All','Team.ReadBasic.All','Channel.ReadBasic.All','offline_access']);
  assert.deepEqual(p.tools,['search_sites','get_site','list_joined_teams','list_channels']);
  const u=new URL(authorization(p,'fixture-state','fixture-verifier'));
  assert.equal(u.searchParams.get('scope'),p.scopes.join(' '));
  assert.equal(u.searchParams.get('code_challenge_method'),'S256');
  assert.equal(u.searchParams.has('resource'),false);
  const example=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8'));
  const v=example.find(x=>x.id==='microsoft-enterprise');
  assert.equal(v.credentialRef,'microsoft-enterprise');
  assert.deepEqual(v.scopes,p.scopes);
  assert.deepEqual(v.tools,p.tools);
  assert.equal(v.clientSecret,undefined);
  assert.throws(()=>config([{...row('microsoft-enterprise'),scopes:[...p.scopes,'Files.ReadWrite.All']}]));
  assert.throws(()=>config([{...row('microsoft-enterprise'),tools:[...p.tools,'send_message']}]));
});
test('Microsoft enterprise OAuth requires every delegated read scope and offline refresh',async()=>{
  const p=get('microsoft-enterprise'),form={grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect,code_verifier:'fixture-verifier'};
  const grant={access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:3600,scope:p.scopes.join(' ')};
  const result=await exchange(p,form,async(url,opt)=>{
    assert.equal(url,p.token);
    assert.equal(opt.body.get('client_id'),p.clientId);
    assert.equal(opt.body.get('client_secret'),p.clientSecret);
    assert.equal(opt.body.get('code_verifier'),'fixture-verifier');
    return Response.json(grant);
  });
  assert.equal(result.access,'fixture-access');
  assert.equal(result.refresh,'fixture-refresh');
  await assert.rejects(exchange(p,form,async()=>Response.json({...grant,scope:'Sites.Read.All Team.ReadBasic.All offline_access'})),{status:503});
  await assert.rejects(exchange(p,form,async()=>Response.json({...grant,refresh_token:undefined})),{status:503});
});
test('Microsoft enterprise reads bounded SharePoint and Teams metadata only',async()=>{
  const p=get('microsoft-enterprise');
  const siteId='contoso.sharepoint.com,123e4567-e89b-12d3-a456-426614174000,123e4567-e89b-12d3-a456-426614174001';
  const teamId='123e4567-e89b-12d3-a456-426614174000';
  const site={id:siteId,displayName:'Finance',createdDateTime:'2026-12-01T00:00:00Z',lastModifiedDateTime:'2026-12-06T00:00:00Z',webUrl:'https://contoso.sharepoint.com/sites/Finance'};
  const sites=await run(p,'search_sites',{query:'Finance'},async(u,o)=>{
    assert.equal(u,p.resource+'sites?search=Finance');assert.equal(o.method,'GET');assert.equal(o.headers.authorization,'Bearer fixture-access');assert.equal(o.redirect,'error');
    return Response.json({value:Array.from({length:40},()=>site),'@odata.nextLink':'https://graph.microsoft.com/next'});
  });
  assert.equal(sites.sites.length,25);assert.equal(sites.has_more,true);assert.ok(!JSON.stringify(sites).includes('webUrl'));
  const one=await run(p,'get_site',{site_id:siteId},async(u,o)=>{
    assert.equal(u,p.resource+'sites/'+siteId+'?$select=id,displayName,createdDateTime,lastModifiedDateTime');assert.equal(o.method,'GET');
    return Response.json(site);
  });
  assert.deepEqual(one,{site_id:siteId,display_name:'Finance',created_at:'2026-12-01T00:00:00Z',modified_at:'2026-12-06T00:00:00Z'});
  const teams=await run(p,'list_joined_teams',{},async(u,o)=>{
    assert.equal(u,p.resource+'me/joinedTeams');assert.equal(o.method,'GET');
    return Response.json({value:Array.from({length:30},(_,i)=>({id:teamId,displayName:'Team '+i,isArchived:false})),'@odata.nextLink':'https://graph.microsoft.com/next'});
  });
  assert.equal(teams.teams.length,25);assert.equal(teams.has_more,true);
  const channels=await run(p,'list_channels',{team_id:teamId},async(u,o)=>{
    assert.equal(u,p.resource+'teams/'+teamId+'/channels');assert.equal(o.method,'GET');
    return Response.json({value:[{id:'channel-1',displayName:'General',membershipType:'standard'}]});
  });
  assert.deepEqual(channels.channels,[{channel_id:'channel-1',display_name:'General',membership_type:'standard'}]);
  for(const args of [{query:''},{query:'x'.repeat(201)},{query:'Finance',extra:true}])await assert.rejects(run(p,'search_sites',args,async()=>assert.fail()),{status:400});
  for(const args of [{site_id:'../../sites'},{site_id:'bad'},{site_id:siteId,extra:true}])await assert.rejects(run(p,'get_site',args,async()=>assert.fail()),{status:400});
  for(const args of [{team_id:'../../teams'},{team_id:'bad'},{team_id:teamId,extra:true}])await assert.rejects(run(p,'list_channels',args,async()=>assert.fail()),{status:400});
  await assert.rejects(run(p,'create_team',{},async()=>assert.fail()),{status:400});
});
test('Microsoft enterprise vault and broker route are isolated from consumer Microsoft clients',async()=>{
  const {clientId,clientSecret,mode,...provider}=row('microsoft-enterprise'),ref={...provider,credentialRef:'microsoft-enterprise'};
  const rows=resolveProviderCredentials([ref],localEnv,()=>({'microsoft-enterprise':{clientId,clientSecret}}));
  assert.equal(rows[0].clientId,clientId);
  assert.throws(()=>resolveProviderCredentials([{...ref,credentialRef:'outlook'}],localEnv,()=>assert.fail()));
  assert.equal(brokerMcpProvider('/v1/oauth-mcp/microsoft-enterprise/mcp'),'microsoft-enterprise');
  assert.notEqual(get('microsoft-enterprise').authorize,get('outlook').authorize);
  let output;
  await brokerMcpFacade({path:'/v1/oauth-mcp/microsoft-enterprise/mcp',method:'POST',owner:'fixture-owner',cfg:{providers:new Map()},send:(_r,status,value)=>output={status,value}});
  assert.equal(output.status,503);
  const tools=await restSession(get('microsoft-enterprise'),'fixture-access','list',{},async()=>assert.fail());
  assert.deepEqual(tools.tools.map(t=>t.name),['search_sites','get_site','list_joined_teams','list_channels']);
});
test('Google Cloud uses a separate least-privilege offline OAuth client',()=>{
  const p=get('google-cloud');
  assert.equal(p.mode,'google-cloud-rest');
  assert.equal(p.authorize,'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(p.token,'https://oauth2.googleapis.com/token');
  assert.equal(p.resource,'https://cloudresourcemanager.googleapis.com/v3/');
  assert.deepEqual(p.scopes,['https://www.googleapis.com/auth/cloud-platform.read-only']);
  assert.deepEqual(p.tools,['search_projects','get_project']);
  const u=new URL(authorization(p,'fixture-state','fixture-verifier'));
  assert.equal(u.searchParams.get('scope'),p.scopes.join(' '));
  assert.equal(u.searchParams.get('access_type'),'offline');
  assert.equal(u.searchParams.get('prompt'),'consent');
  assert.equal(u.searchParams.get('code_challenge_method'),'S256');
  assert.equal(u.searchParams.has('resource'),false);
  assert.equal(u.searchParams.has('include_granted_scopes'),false);
  const example=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8'));
  const v=example.find(x=>x.id==='google-cloud');
  assert.equal(v.credentialRef,'google-cloud');
  assert.deepEqual(v.scopes,p.scopes);
  assert.deepEqual(v.tools,p.tools);
  assert.equal(v.clientSecret,undefined);
  assert.throws(()=>config([{...row('google-cloud'),scopes:['https://www.googleapis.com/auth/cloud-platform']}]));
  assert.throws(()=>config([{...row('google-cloud'),tools:[...p.tools,'create_project']}]));
});
test('Google Cloud OAuth exchange requires exact read-only scope and offline refresh token',async()=>{
  const p=get('google-cloud'),form={grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect,code_verifier:'fixture-verifier'};
  const grant={access_token:'fixture-access',refresh_token:'fixture-refresh',token_type:'Bearer',expires_in:3600,scope:p.scopes.join(' ')};
  const result=await exchange(p,form,async(url,opt)=>{
    assert.equal(url,p.token);
    assert.equal(opt.body.get('client_id'),p.clientId);
    assert.equal(opt.body.get('client_secret'),p.clientSecret);
    assert.equal(opt.body.get('code_verifier'),'fixture-verifier');
    return Response.json(grant);
  });
  assert.equal(result.access,'fixture-access');
  assert.equal(result.refresh,'fixture-refresh');
  await assert.rejects(exchange(p,form,async()=>Response.json({...grant,scope:'https://www.googleapis.com/auth/cloud-platform'})),{status:503});
  await assert.rejects(exchange(p,form,async()=>Response.json({...grant,refresh_token:undefined})),{status:503});
});
test('Google Cloud Resource Manager reads bounded project metadata only',async()=>{
  const p=get('google-cloud');
  const sample={name:'projects/123456789',projectId:'fixture-project',displayName:'Fixture Project',state:'ACTIVE',createTime:'2026-12-07T00:00:00Z',parent:'organizations/123456',labels:{sensitive:'omit'},tags:{sensitive:'omit'}};
  const list=await run(p,'search_projects',{query:'displayName:Fixture'},async(u,o)=>{
    assert.equal(u,p.resource+'projects:search?pageSize=25&query=displayName%3AFixture');
    assert.equal(o.method,'GET');assert.equal(o.headers.authorization,'Bearer fixture-access');assert.equal(o.redirect,'error');
    return Response.json({projects:Array.from({length:40},()=>sample),nextPageToken:'omit-token'});
  });
  assert.equal(list.projects.length,25);assert.equal(list.has_more,true);assert.ok(!JSON.stringify(list).includes('omit'));
  const one=await run(p,'get_project',{project_id:'fixture-project'},async(u,o)=>{
    assert.equal(u,p.resource+'projects/fixture-project');assert.equal(o.method,'GET');
    return Response.json(sample);
  });
  assert.deepEqual(one,{project_id:'fixture-project',resource_name:'projects/123456789',display_name:'Fixture Project',state:'ACTIVE',create_time:'2026-12-07T00:00:00Z',parent:'organizations/123456'});
  for(const args of [{query:'x'.repeat(201)},{query:'displayName:Fixture',extra:true}])await assert.rejects(run(p,'search_projects',args,async()=>assert.fail()),{status:400});
  for(const args of [{project_id:'../projects'},{project_id:'bad'},{project_id:'fixture-project',extra:true}])await assert.rejects(run(p,'get_project',args,async()=>assert.fail()),{status:400});
  await assert.rejects(run(p,'create_project',{},async()=>assert.fail()),{status:400});
  await assert.rejects(run(p,'get_project',{project_id:'fixture-project'},async()=>Response.json({error:'denied'},{status:403})),{status:503});
});
test('Google Cloud vault binding and broker route are provider-specific',async()=>{
    const {clientId,clientSecret,mode,...provider}=row('google-cloud'),ref={...provider,credentialRef:'google-cloud'};
  const rows=resolveProviderCredentials([ref],localEnv,()=>({'google-cloud':{clientId,clientSecret}}));
    assert.equal(rows[0].clientId,clientId);
  assert.throws(()=>resolveProviderCredentials([{...ref,credentialRef:'asana'}],localEnv,()=>assert.fail()));
  assert.equal(brokerMcpProvider('/v1/oauth-mcp/google-cloud/mcp'),'google-cloud');
  let output;
  await brokerMcpFacade({path:'/v1/oauth-mcp/google-cloud/mcp',method:'POST',owner:'fixture-owner',cfg:{providers:new Map()},send:(_r,status,value)=>output={status,value}});
  assert.equal(output.status,503);
  const tools=await restSession(get('google-cloud'),'fixture-access','list',{},async()=>assert.fail());
  assert.deepEqual(tools.tools.map(t=>t.name),['search_projects','get_project']);
});
const shopRow=()=>({id:'shopify',shopDomain:'fixture-shop.myshopify.com',scopes:['read_products'],tools:['get_shop','list_products','get_product'],clientId:'fixture-shopify',clientSecret:randomBytes(24).toString('base64url')});
const getShop=()=>config([shopRow()]).providers.get('shopify');
test('D-069 Shopify config derives per-shop hosts from the vault domain only; deny substitutions',()=>{
 const p=getShop();
 assert.equal(p.mode,'shopify-rest');
 assert.equal(p.authorize,'https://fixture-shop.myshopify.com/admin/oauth/authorize');
 assert.equal(p.token,'https://fixture-shop.myshopify.com/admin/oauth/access_token');
 assert.equal(p.resource,'https://fixture-shop.myshopify.com/admin/api/2025-10/');
 const base=shopRow();
 for(const bad of [{...base,shopDomain:'fixture-shop.myshopify.com.attacker.example'},{...base,shopDomain:'https://fixture-shop.myshopify.com'},{...base,shopDomain:'Fixture-Shop.myshopify.com'},{...base,shopDomain:undefined},{...base,authorize:'https://fixture.invalid/authorize'},{...base,token:'https://fixture.invalid/token'},{...base,resource:'https://fixture.invalid/'},{...base,scopes:['read_products','write_products']},{...base,scopes:['read_orders']},{...base,tools:[...base.tools,'update_product']},{...base,clientSecret:''}])assert.throws(()=>config([bad]));
 const example=JSON.parse(readFileSync(new URL('../connectors/local-dpapi-providers.example.json',import.meta.url),'utf8'));
 const v=example.find(x=>x.id==='shopify');assert.equal(v.credentialRef,'shopify');assert.deepEqual(v.scopes,['read_products']);assert.deepEqual(v.tools,['get_shop','list_products','get_product']);assert.equal(v.authorize,undefined);assert.equal(v.shopDomain,undefined);assert.equal(v.clientSecret,undefined);
 const {clientId,clientSecret,shopDomain,...ref}=base;
 const rows=resolveProviderCredentials([{...ref,credentialRef:'shopify'}],{TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true'},()=>({shopify:{clientId,clientSecret,shopDomain}}));assert.equal(rows[0].shopDomain,shopDomain);
 assert.throws(()=>resolveProviderCredentials([{...ref,credentialRef:'shopify',shopDomain}],{TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true'},()=>assert.fail()));
 assert.throws(()=>resolveProviderCredentials([{...ref,credentialRef:'shopify'}],{TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true'},()=>({shopify:{clientId,clientSecret,shopDomain:'evil.example'}})));
 assert.equal(brokerMcpProvider('/v1/oauth-mcp/shopify/mcp'),'shopify');
});
test('Shopify authorization: per-shop host, comma scope, state nonce, no PKCE',()=>{
 const p=getShop(),u=new URL(authorization(p,'fixture-state','fixture-verifier'));
 assert.equal(u.origin+u.pathname,'https://fixture-shop.myshopify.com/admin/oauth/authorize');
 assert.equal(u.searchParams.get('client_id'),p.clientId);
 assert.equal(u.searchParams.get('scope'),'read_products');
 assert.equal(u.searchParams.get('state'),'fixture-state');
 assert.equal(u.searchParams.get('redirect_uri'),'https://fixture.invalid/v1/oauth-mcp/callback');
 assert.equal(u.searchParams.has('code_challenge'),false);
 assert.equal(u.searchParams.has('code_challenge_method'),false);
 assert.equal(u.searchParams.has('resource'),false);
});
test('Shopify expiring-token exchange and refresh; exact read scope attestation',async()=>{
 const p=getShop(),grant={access_token:'fixture-access',refresh_token:'fixture-refresh',scope:'read_products',expires_in:86400,refresh_token_expires_in:7776000};
 const x=await exchange(p,{grant_type:'authorization_code',code:'fixture-code',redirect_uri:p.redirect,code_verifier:'fixture-verifier'},async(url,opt)=>{
  assert.equal(url,p.token);assert.equal(opt.redirect,'error');assert.equal(opt.headers['content-type'],'application/x-www-form-urlencoded');assert.equal(opt.headers.authorization,undefined);
  assert.equal(opt.body.get('client_id'),p.clientId);assert.equal(opt.body.get('client_secret'),p.clientSecret);assert.equal(opt.body.get('code'),'fixture-code');
  assert.equal(opt.body.get('expiring'),'1');assert.equal(opt.body.get('grant_type'),null);assert.equal(opt.body.get('code_verifier'),null);assert.equal(opt.body.get('redirect_uri'),null);
  return Response.json(grant);
 });
 assert.equal(x.access,'fixture-access');assert.equal(x.refresh,'fixture-refresh');
 assert.ok(Date.parse(x.expiresAt)<=Date.now()+86400000);assert.ok(Date.parse(x.expiresAt)>Date.now()+80000000);
 const next=await exchange(p,{grant_type:'refresh_token',refresh_token:x.refresh},async(url,opt)=>{
  assert.equal(url,p.token);assert.equal(opt.body.get('grant_type'),'refresh_token');assert.equal(opt.body.get('refresh_token'),'fixture-refresh');assert.equal(opt.body.get('expiring'),null);assert.equal(opt.body.get('client_secret'),p.clientSecret);
  return Response.json({...grant,access_token:'fixture-next',refresh_token:'fixture-rotated'});
 });
 assert.equal(next.access,'fixture-next');assert.equal(next.refresh,'fixture-rotated');
 for(const bad of [{...grant,scope:'write_products'},{...grant,scope:'read_products,write_products'},{...grant,scope:'read_orders'},{...grant,scope:''},{...grant,scope:undefined},{...grant,refresh_token:undefined},{...grant,refresh_token:42},{...grant,expires_in:0},{...grant,expires_in:7776001},{...grant,refresh_token_expires_in:7776001},{...grant,access_token:'has space'}])await assert.rejects(exchange(p,{},async()=>Response.json(bad)),{status:503});
});
test('Shopify callback: shop binding and HMAC-SHA256 validation',async()=>{
 const p=getShop(),state='x'.repeat(43);
 const sign=params=>{const esc=s=>s.replace(/%/g,'%25').replace(/&/g,'%26').replace(/=/g,'%3D');const msg=Object.entries(params).sort(([a],[b])=>a<b?-1:1).map(([k,v])=>esc(k)+'='+esc(v)).join('&');return createHmac('sha256',p.clientSecret).update(msg).digest('hex');};
 const params={code:'fixture-code',host:'Zml4dHVyZQ',shop:p.shopDomain,state,timestamp:'1765100000'};
 const good=new URL('https://fixture.invalid/v1/oauth-mcp/callback');for(const [k,v] of Object.entries({...params,hmac:sign(params)}))good.searchParams.set(k,v);
 assert.equal(shopifyCallbackValid(p,good),true);
 const tampered=new URL(good);tampered.searchParams.set('code','fixture-other');assert.equal(shopifyCallbackValid(p,tampered),false);
 const wrongShop={...params,shop:'other-shop.myshopify.com'};const wrong=new URL('https://fixture.invalid/v1/oauth-mcp/callback');for(const [k,v] of Object.entries({...wrongShop,hmac:sign(wrongShop)}))wrong.searchParams.set(k,v);
 assert.equal(shopifyCallbackValid(p,wrong),false);
 const noHmac=new URL(good);noHmac.searchParams.delete('hmac');assert.equal(shopifyCallbackValid(p,noHmac),false);
 // End-to-end: a tampered callback never reaches the token exchange.
 const cfg=config([shopRow()]),provider=cfg.providers.get('shopify');
 const pendingScope='tomny-oauth-mcp:v1:owner:shopify:'+createHmac('sha256','x').update('').digest('hex');
 let queries=0;
 const transaction=fn=>fn({query:async(sql)=>{queries++;if(sql.startsWith('SELECT owner_id'))return {rowCount:1,rows:[{owner_id:'owner',connector_id:'shopify'}]};if(sql.startsWith('DELETE FROM hub_oauth_pending'))return {rowCount:1,rows:[{owner_id:'owner',connector_id:'shopify',verifier_box:'invalid'}]};return {rowCount:1,rows:[]};}});
  const forged=new URL(good);forged.searchParams.set('code','fixture-forged');
 await assert.rejects(oauthCallback({url:forged,cfg,transaction,request:()=>{throw Error('unexpected exchange');}}),{status:503});
 assert.ok(queries>=2);
 assert.equal(provider.shopDomain,p.shopDomain);assert.ok(pendingScope.length>0);assert.equal(typeof seal,'function');
});
test('Shopify reads fixed GraphQL metadata only; no descriptions, images or customer data',async()=>{
 const p=getShop();
 const shop=await run(p,'get_shop',{},async(u,o)=>{assert.equal(u,p.resource+'graphql.json');assert.equal(o.method,'POST');assert.equal(o.headers['x-shopify-access-token'],'fixture-access');assert.equal(o.headers.authorization,undefined);assert.deepEqual(JSON.parse(o.body),{query:'{shop{name myshopifyDomain currencyCode plan{displayName}}}'});return Response.json({data:{shop:{name:'Fixture Shop',myshopifyDomain:'fixture-shop.myshopify.com',currencyCode:'VND',plan:{displayName:'Basic'},email:'omit',billingAddress:{address1:'omit'}}}});});
 assert.deepEqual(shop,{name:'Fixture Shop',domain:'fixture-shop.myshopify.com',currency:'VND',plan:'Basic'});
 const list=await run(p,'list_products',{},async(u,o)=>{const b=JSON.parse(o.body);assert.ok(b.query.includes('products(first:25'));assert.equal(b.variables,undefined);return Response.json({data:{products:{nodes:Array.from({length:40},(_,i)=>({id:'gid://shopify/Product/'+(100+i),title:'Item '+i,status:'ACTIVE',updatedAt:'2026-12-07T01:00:00Z',description:'omit',featuredImage:{url:'omit'}})),pageInfo:{hasNextPage:true}}}});});
 assert.equal(list.products.length,25);assert.equal(list.has_more,true);assert.ok(!JSON.stringify(list).includes('omit'));
 const one=await run(p,'get_product',{product_id:'123456789'},async(u,o)=>{assert.deepEqual(JSON.parse(o.body).variables,{id:'gid://shopify/Product/123456789'});return Response.json({data:{product:{id:'gid://shopify/Product/123456789',title:'Shoes',status:'ACTIVE',updatedAt:'2026-12-07T01:00:00Z',description:'omit',variants:{nodes:[{id:'gid://shopify/ProductVariant/1',title:'42',price:'1500000.00',sku:'omit'}]}}}});});
 assert.deepEqual(one,{id:'gid://shopify/Product/123456789',title:'Shoes',status:'ACTIVE',updated_at:'2026-12-07T01:00:00Z',variants:[{id:'gid://shopify/ProductVariant/1',title:'42',price:'1500000.00'}]});
 for(const args of [{product_id:'gid://shopify/Product/1'},{product_id:'../1'},{product_id:'123',extra:true}])await assert.rejects(run(p,'get_product',args,async()=>assert.fail()),{status:400});
 await assert.rejects(run(p,'get_shop',{},async()=>Response.json({errors:[{message:'omit'}]})),{status:503});
 await assert.rejects(run(p,'list_products',{},async()=>Response.json({data:{products:{nodes:[]}}},{status:429})),{status:429});
 await assert.rejects(run(p,'update_product',{},async()=>assert.fail()),{status:400});
});
test('vault refs and facade allowlists remain bound; unregistered providers stay unavailable',async()=>{
 for(const id of ids){
  const {clientId,clientSecret,mode,...p}=row(id),ref={...p,credentialRef:id};
  const rows=resolveProviderCredentials([ref],localEnv,()=>({[id]:{clientId,clientSecret}}));assert.equal(rows[0].clientId,clientId);
  assert.throws(()=>resolveProviderCredentials([{...ref,credentialRef:'discord'}],localEnv,()=>assert.fail()));
  const path='/v1/oauth-mcp/'+id+'/mcp';assert.equal(brokerMcpProvider(path),id);
  let output;const common={path,method:'POST',owner:randomUUID(),send:(_r,status,v)=>output={status,v}};
  await brokerMcpFacade({...common,cfg:{providers:new Map()}});assert.equal(output.status,503);
  await brokerMcpFacade({...common,cfg:config([row(id)]),body:async()=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'delete_file',arguments:{}}})});assert.equal(output.v.error.code,-32602);
 }
});
