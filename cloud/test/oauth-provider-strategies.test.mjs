import {test} from 'node:test';
import assert from 'node:assert/strict';
import {oauthMcpConfig,authorization,exchange,mcpSession} from '../src/oauth-mcp.mjs';
import {restSession,telegramSession,telegramValidate,validBotToken} from '../src/oauth-provider-strategies.mjs';
import {resolveProviderCredentials} from '../src/local-connector-vault.mjs';
const base={clientId:'fixture-mcp',clientSecret:'fixture-only',authorize:'https://app.asana.com/-/oauth_authorize',token:'https://app.asana.com/-/oauth_token'};
const mcp={...base,id:'asana',resource:'https://mcp.asana.com/v2/mcp',scopes:['default'],tools:['get_me']};
const api={...base,id:'asana-api',clientId:'fixture-api',resource:'https://app.asana.com/api/1.0/',scopes:['users:read','tasks:read'],tools:['get_me','get_task']};
const slack={...base,id:'slack',clientId:'fixture-slack',authorize:'https://slack.com/oauth/v2/authorize',token:'https://slack.com/api/oauth.v2.access',resource:'https://slack.com/api/',scopes:['channels:read'],tools:['auth_test','list_channels']};
const discord={...base,id:'discord',clientId:'fixture-discord',authorize:'https://discord.com/oauth2/authorize',token:'https://discord.com/api/oauth2/token',resource:'https://discord.com/api/v10/',scopes:['identify','guilds','guilds.members.read','connections'],tools:['get_me','list_guilds','get_guild_member','list_connections']};
const trello={...base,id:'trello',clientId:'fixture-trello',authorize:'https://auth.atlassian.com/authorize',token:'https://auth.atlassian.com/oauth/token',resource:'https://trello.com/1/',scopes:['read:member:trello','read:board:trello','read:organization:trello','offline_access'],tools:['get_me','list_boards','list_lists','list_cards','list_workspaces']};
const telegramToken='123456789:AAEfixturetoken_1234567890abcd';
const telegram={id:'telegram',botToken:telegramToken,resource:'https://api.telegram.org/',scopes:[],tools:['get_me','get_chat','get_chat_member_count','get_chat_administrators']};
const config=(rows)=>oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:Buffer.alloc(32,1).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://test.example.com',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(rows)});
const get=p=>config([p]).providers.get(p.id);
test('reject shared Asana registration, wrong endpoint and write tool',()=>{
 assert.throws(()=>config([mcp,{...api,clientId:mcp.clientId}]));
 assert.throws(()=>get({...api,resource:mcp.resource}));
 assert.throws(()=>get({...mcp,tools:['delete_task']}));
 assert.throws(()=>get({...slack,tools:['chat.postMessage']}));
});
test('Asana authorizations have separate resource audiences',()=>{
 const a=new URL(authorization(get(mcp),'state','verifier'));
 const b=new URL(authorization(get(api),'state','verifier'));
 assert.equal(a.searchParams.get('resource'),'https://mcp.asana.com/v2');
 assert.equal(b.searchParams.has('resource'),false);
 assert.equal(b.searchParams.get('scope'),'users:read tasks:read');
});
test('Slack authed_user token with nested scopes, denies bot-only or expanded scope',async()=>{
 const p=get(slack),v={ok:true,token_type:'bot',access_token:'fixture-bot',authed_user:{access_token:'fixture-user',scope:'channels:read'}};
 const x=await exchange(p,{grant_type:'authorization_code'},async(url,opt)=>{
  assert.equal(url,slack.token);assert.equal(opt.redirect,'error');assert.match(opt.headers.authorization,/^Basic /);return Response.json(v);
 });
 assert.equal(x.access,'fixture-user');
  for(const bad of [{...v,ok:false},{...v,authed_user:{scope:'channels:read'}},{...v,authed_user:{access_token:'fixture-user',scope:'channels:read,chat:write'}},{...v,authed_user:{access_token:'fixture-user',scope:''}}])await assert.rejects(exchange(p,{},async()=>Response.json(bad)),{status:503});
});
test('Slack authorization and token exchange omit PKCE parameters',async()=>{
 const p=get(slack);
 const a=new URL(authorization(p,'state','verifier'));
 assert.equal(a.searchParams.has('code_challenge'),false);
  assert.equal(a.searchParams.has('code_challenge_method'),false);
 assert.equal(a.searchParams.has('scope'),false);
 assert.equal(a.searchParams.get('user_scope'),'channels:read');
 await exchange(p,{grant_type:'authorization_code',code_verifier:'verifier'},async(url,opt)=>{
  assert.equal(new URLSearchParams(opt.body).has('code_verifier'),false);
        return Response.json({ok:true,token_type:'bot',access_token:'fixture-bot',authed_user:{access_token:'fixture-user',scope:'channels:read'}});
 });
});
test('Asana REST fixed routes, no arbitrary URL or extra args',async()=>{
 const p=get(api),run=(input,request)=>restSession(p,'fixture','call',input,request,r=>r.json());
 const result=await run({name:'get_task',arguments:{task_gid:'123'},confirm:true},async(url,opt)=>{
  assert.equal(url,'https://app.asana.com/api/1.0/tasks/123?opt_fields=gid,name,completed,due_on');assert.equal(opt.redirect,'error');return Response.json({data:{gid:'123'}});
 });
 assert.deepEqual(JSON.parse(result.content[0].text),{gid:'123'});
 await assert.rejects(run({name:'get_task',arguments:{task_gid:'../users'},confirm:true},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run({name:'get_me',arguments:{},confirm:false},()=>{throw Error('unexpected');}),{status:400});
});
test('Asana REST bounded projects and tasks list with separate scopes',async()=>{
 const p=get({...api,scopes:['users:read','tasks:read','projects:read','workspaces:read'],tools:['get_me','list_projects','list_tasks']});
 const run=(name,args,request)=>restSession(p,'fixture','call',{name,arguments:args,confirm:true},request,r=>r.json());
 for(const [name,args,path] of [['list_projects',{workspace_gid:'123'},'/api/1.0/workspaces/123/projects'],['list_tasks',{project_gid:'456'},'/api/1.0/projects/456/tasks']]){
  const result=await run(name,args,async url=>{assert.equal(new URL(url).pathname,path);assert.equal(new URL(url).searchParams.get('limit'),'10');return Response.json({data:[{gid:'1',name:'fixture'}]});});
  assert.equal(JSON.parse(result.content[0].text).length,1);
 }
 await assert.rejects(run('list_projects',{workspace_gid:'../bad'},()=>{throw Error('unexpected');}),{status:400});
});
test('Slack bounded public channels and rate limit',async()=>{
 const p=get(slack),input={name:'list_channels',arguments:{},confirm:true},run=request=>restSession(p,'fixture','call',input,request,r=>r.json());
 const result=await run(async(url,opt)=>{assert.equal(new URL(url).pathname,'/api/conversations.list');assert.equal(new URL(url).searchParams.get('types'),'public_channel');return Response.json({ok:true,channels:[{id:'C1',name:'test',secret:'omit'}]});});
 assert.deepEqual(JSON.parse(result.content[0].text),{channels:[{id:'C1',name:'test'}],cursor:''});
 await assert.rejects(run(async()=>new Response(null,{status:429})),{status:429});
});
test('Slack history needs its own read scope and observes conservative pilot rate limit',async()=>{
 const p=get({...slack,scopes:['channels:read','channels:history'],tools:['list_channels','read_channel_history']});
 const input={name:'read_channel_history',arguments:{channel:'C123'},confirm:true};
 const run=(provider,request)=>restSession(provider,'fixture','call',input,request,r=>r.json());
 await assert.rejects(run(get(slack),()=>{throw Error('unexpected');}),{status:400});
 const result=await run(p,async url=>{
  assert.equal(new URL(url).pathname,'/api/conversations.history');assert.equal(new URL(url).searchParams.get('limit'),'5');
  return Response.json({ok:true,messages:[{ts:'1',text:'fixture'}]});
 });
 assert.deepEqual(JSON.parse(result.content[0].text),{messages:[{ts:'1',text:'fixture'}]});
 await assert.rejects(run(p,()=>{throw Error('unexpected');}),{status:429});
});
test('Discord config rejects write scope, bot scope, wrong endpoint and write tool',()=>{
 assert.throws(()=>get({...discord,scopes:['identify','guilds.join']}));
 assert.throws(()=>get({...discord,scopes:['identify','bot']}));
 assert.throws(()=>get({...discord,resource:'https://discord.com/api/'}));
 assert.throws(()=>get({...discord,tools:['get_me','send_message']}));
 assert.throws(()=>get({...discord,scopes:[]}));
});
test('Discord authorization is PKCE code flow with space-joined read scopes and shared callback',()=>{
 const u=new URL(authorization(get(discord),'state','verifier'));
 assert.equal(u.origin+u.pathname,'https://discord.com/oauth2/authorize');
 assert.equal(u.searchParams.get('response_type'),'code');
 assert.equal(u.searchParams.get('scope'),'identify guilds guilds.members.read connections');
 assert.equal(u.searchParams.get('code_challenge_method'),'S256');
 assert.equal(u.searchParams.has('resource'),false);
 assert.equal(u.searchParams.get('redirect_uri'),'https://test.example.com/v1/oauth-mcp/callback');
});
test('Discord token exchange accepts Bearer grant with subset scopes, rejects expanded scope and non-Bearer',async()=>{
 const p=get(discord);
 const ok=await exchange(p,{grant_type:'authorization_code'},async(url,opt)=>{
  assert.equal(url,discord.token);assert.equal(opt.redirect,'error');
  assert.equal(new URLSearchParams(opt.body).get('client_secret'),'fixture-only');
  return Response.json({access_token:'fixture-access',token_type:'Bearer',expires_in:604800,refresh_token:'fixture-refresh',scope:'identify guilds'});
 });
 assert.equal(ok.access,'fixture-access');
 for(const bad of [
  {access_token:'x',token_type:'Bearer',expires_in:604800,scope:'identify email'},
  {access_token:'x',token_type:'Bot',expires_in:604800,scope:'identify'},
  {access_token:'x',token_type:'Bearer',expires_in:0,scope:'identify'},
 ])await assert.rejects(exchange(p,{},async()=>Response.json(bad)),{status:503});
});
test('Discord REST fixed routes minimize identity, guild, member and connection data',async()=>{
 const p=get(discord),run=(name,args,request)=>restSession(p,'fixture','call',{name,arguments:args,confirm:true},request,r=>r.json());
 const me=await run('get_me',{},async(url,opt)=>{
  assert.equal(url,'https://discord.com/api/v10/users/@me');
  assert.equal(opt.headers['user-agent'],'TomnyHubOS/1.0 (+https://omni-mcp.xyz)');
  return Response.json({id:'111',username:'fixture-user',global_name:'Fixture',email:'must-not-leak@example.com',mfa_enabled:true});
 });
 assert.deepEqual(JSON.parse(me.content[0].text),{id:'111',username:'fixture-user',global_name:'Fixture'});
 const guilds=await run('list_guilds',{},async url=>{
  assert.equal(url,'https://discord.com/api/v10/users/@me/guilds');
  return Response.json(Array.from({length:30},(_,i)=>({id:String(i),name:'g'+i,owner:i===0,permissions:'8',features:['X']})));
 });
 const parsedGuilds=JSON.parse(guilds.content[0].text).guilds;
 assert.equal(parsedGuilds.length,25);assert.deepEqual(parsedGuilds[0],{id:'0',name:'g0',owner:true});
 const member=await run('get_guild_member',{guild_id:'123456789012345678'},async url=>{
  assert.equal(url,'https://discord.com/api/v10/users/@me/guilds/123456789012345678/member');
  return Response.json({nick:'Fix',joined_at:'2026-01-01T00:00:00.000Z',roles:['222','bad-role'],user:{id:'111',email:'must-not-leak@example.com'}});
 });
 assert.deepEqual(JSON.parse(member.content[0].text),{nick:'Fix',joined_at:'2026-01-01T00:00:00.000Z',roles:['222']});
 const connections=await run('list_connections',{},async url=>{
  assert.equal(url,'https://discord.com/api/v10/users/@me/connections');
  return Response.json([{type:'github',id:'42',name:'fixture-gh',verified:true,access_token:'must-not-leak'}]);
 });
 assert.deepEqual(JSON.parse(connections.content[0].text),{connections:[{type:'github',id:'42',name:'fixture-gh',verified:true}]});
 await assert.rejects(run('get_guild_member',{guild_id:'../users/@me'},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('get_me',{extra:1},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('get_me',{},async()=>new Response(null,{status:429})),{status:429});
});
test('Discord tools require their own scopes',async()=>{
 const p=get({...discord,scopes:['identify'],tools:['get_me','list_guilds']});
 const listed=await restSession(p,'fixture','list',{},async()=>{throw Error('unexpected');},r=>r.json());
 assert.deepEqual(listed.tools.map(t=>t.name),['get_me']);
 await assert.rejects(restSession(p,'fixture','call',{name:'list_guilds',arguments:{},confirm:true},()=>{throw Error('unexpected');},r=>r.json()),{status:400});
});
test('Trello config rejects write scopes, wrong endpoints and write tool',()=>{
 assert.throws(()=>get({...trello,scopes:['read:member:trello','write:board:trello']}));
 assert.throws(()=>get({...trello,scopes:['read:member:trello','write:member:trello']}));
 assert.throws(()=>get({...trello,resource:'https://trello.com/'}));
 assert.throws(()=>get({...trello,token:'https://auth.atlassian.com/authorize/oauth/token'}));
 assert.throws(()=>get({...trello,tools:['get_me','create_card']}));
 assert.throws(()=>get({...trello,scopes:[]}));
});
test('Trello authorization is PKCE code flow with consent prompt, offline access and shared callback',()=>{
 const u=new URL(authorization(get(trello),'state','verifier'));
 assert.equal(u.origin+u.pathname,'https://auth.atlassian.com/authorize');
 assert.equal(u.searchParams.get('response_type'),'code');
 assert.equal(u.searchParams.get('scope'),'read:member:trello read:board:trello read:organization:trello offline_access');
 assert.equal(u.searchParams.get('prompt'),'consent');
 assert.equal(u.searchParams.get('code_challenge_method'),'S256');
 assert.equal(u.searchParams.has('resource'),false);
 assert.equal(u.searchParams.get('redirect_uri'),'https://test.example.com/v1/oauth-mcp/callback');
});
test('Trello token exchange uses JSON body and accepts Bearer grant with subset scopes, rejects expanded scope and non-Bearer',async()=>{
 const p=get(trello);
 const ok=await exchange(p,{grant_type:'authorization_code',code:'fixture-code',redirect_uri:'https://test.example.com/v1/oauth-mcp/callback',code_verifier:'fixture-verifier'},async(url,opt)=>{
  assert.equal(url,trello.token);assert.equal(opt.redirect,'error');
  assert.equal(opt.headers['content-type'],'application/json');
  const body=JSON.parse(opt.body);
  assert.equal(body.client_secret,'fixture-only');assert.equal(body.grant_type,'authorization_code');assert.equal(body.code_verifier,'fixture-verifier');
  return Response.json({access_token:'fixture-access',token_type:'Bearer',expires_in:3600,refresh_token:'fixture-refresh',scope:'read:member:trello read:board:trello offline_access'});
 });
 assert.equal(ok.access,'fixture-access');
 for(const bad of [
  {access_token:'x',token_type:'Bearer',expires_in:3600,scope:'read:member:trello write:board:trello'},
  {access_token:'x',token_type:'MAC',expires_in:3600,scope:'read:member:trello'},
  {access_token:'x',token_type:'Bearer',expires_in:0,scope:'read:member:trello'},
 ])await assert.rejects(exchange(p,{},async()=>Response.json(bad)),{status:503});
});
test('Trello REST fixed routes minimize member, board, list, card and workspace data',async()=>{
 const p=get(trello),run=(name,args,request)=>restSession(p,'fixture','call',{name,arguments:args,confirm:true},request,r=>r.json());
 const board='0123456789abcdef01234567';
 const me=await run('get_me',{},async(url,opt)=>{
  assert.equal(url,'https://trello.com/1/members/me?fields=id,username,fullName');
  assert.equal(opt.headers.authorization,'Bearer fixture');
  return Response.json({id:'m1',username:'fixture-user',fullName:'Fixture User',email:'must-not-leak@example.com',avatarUrl:'https://example.com/a.png'});
 });
 assert.deepEqual(JSON.parse(me.content[0].text),{id:'m1',username:'fixture-user',full_name:'Fixture User'});
 const boards=await run('list_boards',{},async url=>{
  assert.equal(url,'https://trello.com/1/members/me/boards?fields=id,name,closed&filter=open');
  return Response.json(Array.from({length:30},(_,i)=>({id:String(i),name:'b'+i,closed:false,desc:'must-not-leak'})));
 });
 const parsedBoards=JSON.parse(boards.content[0].text).boards;
 assert.equal(parsedBoards.length,25);assert.deepEqual(parsedBoards[0],{id:'0',name:'b0',closed:false});
 const lists=await run('list_lists',{board_id:board},async url=>{
  assert.equal(url,'https://trello.com/1/boards/'+board+'/lists?fields=id,name,closed');
  return Response.json([{id:'l1',name:'To Do',closed:false,idBoard:board}]);
 });
 assert.deepEqual(JSON.parse(lists.content[0].text),{lists:[{id:'l1',name:'To Do',closed:false}]});
 const cards=await run('list_cards',{board_id:board},async url=>{
  assert.equal(url,'https://trello.com/1/boards/'+board+'/cards?fields=id,name,idList,due,dueComplete,closed');
  return Response.json([{id:'c1',name:'Card',idList:'l1',due:'2026-12-10T00:00:00.000Z',dueComplete:false,closed:false,desc:'must-not-leak'}]);
 });
 assert.deepEqual(JSON.parse(cards.content[0].text),{cards:[{id:'c1',name:'Card',list_id:'l1',due:'2026-12-10T00:00:00.000Z',due_complete:false,closed:false}]});
 const workspaces=await run('list_workspaces',{},async url=>{
  assert.equal(url,'https://trello.com/1/members/me/organizations?fields=id,name,displayName');
  return Response.json([{id:'w1',name:'ws',displayName:'Workspace',website:'must-not-leak'}]);
 });
 assert.deepEqual(JSON.parse(workspaces.content[0].text),{workspaces:[{id:'w1',name:'ws',display_name:'Workspace'}]});
 await assert.rejects(run('list_cards',{board_id:'../members/me'},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('list_cards',{board_id:'short'},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('get_me',{extra:1},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('list_boards',{},async()=>Response.json({boards:[]})),{status:503});
 await assert.rejects(run('get_me',{},async()=>new Response(null,{status:429})),{status:429});
});
test('Trello tools require their own scopes',async()=>{
 const p=get({...trello,scopes:['read:member:trello','offline_access'],tools:['get_me','list_boards']});
 const listed=await restSession(p,'fixture','list',{},async()=>{throw Error('unexpected');},r=>r.json());
 assert.deepEqual(listed.tools.map(t=>t.name),['get_me']);
 await assert.rejects(restSession(p,'fixture','call',{name:'list_boards',arguments:{},confirm:true},()=>{throw Error('unexpected');},r=>r.json()),{status:400});
});
test('MCP accepts SSE response and paginated approved tools only',async()=>{
 const p=get(mcp);
 const result=await mcpSession(p,'fixture','list',{},async(url,opt)=>{
  assert.equal(url,p.resource);
  const i=JSON.parse(opt.body);
  if(i.method==='notifications/initialized')return new Response(null,{status:202});
  const value=i.method==='initialize'?{protocolVersion:'2025-03-26',capabilities:{tools:{}}}:i.params.cursor?{tools:[{name:'get_me',inputSchema:{type:'object'}}]}:{tools:[{name:'delete_task'}],nextCursor:'next'};
  return new Response('data: '+JSON.stringify({jsonrpc:'2.0',id:i.id,result:value})+'\n\n',{headers:{'content-type':'text/event-stream'}});
 });
  assert.deepEqual(result.tools.map(t=>t.name),['get_me']);
});
test('Telegram config accepts only bot-token mode with fixed resource and read tools',()=>{
 const p=get(telegram);assert.equal(p.mode,'telegram-bot');assert.equal(p.botToken,telegramToken);
 assert.equal(validBotToken(telegramToken),true);
 for(const bad of ['','123:short','abc:AAEfixturetoken_1234567890abcd','123456789:AAE fixturetoken_1234567890abcd',123456789])assert.equal(validBotToken(bad),false);
 assert.throws(()=>get({...telegram,scopes:['bot']}));
 assert.throws(()=>get({...telegram,resource:'https://api.telegram.org'}));
 assert.throws(()=>get({...telegram,resource:'https://evil.example.com/'}));
 assert.throws(()=>get({...telegram,tools:['get_me','send_message']}));
 assert.throws(()=>get({...telegram,tools:[]}));
 assert.throws(()=>get({...telegram,botToken:'123:short'}));
 assert.throws(()=>get({...telegram,clientSecret:'fixture-only'}));
 assert.throws(()=>get({...telegram,authorize:'https://api.telegram.org/'}));
});
test('Telegram vault resolution requires DPAPI bot token and rejects inline tokens',()=>{
 const env={TOMNY_OAUTH_DPAPI_LOCAL_ENABLED:'true'};
 const rows=resolveProviderCredentials([{id:'telegram',credentialRef:'telegram',resource:'https://api.telegram.org/',scopes:[],tools:['get_me']}],env,()=>({telegram:{botToken:telegramToken}}));
 assert.equal(rows[0].botToken,telegramToken);
 assert.throws(()=>resolveProviderCredentials([{id:'telegram',credentialRef:'telegram',botToken:telegramToken}],env,()=>({telegram:{botToken:telegramToken}})));
 assert.throws(()=>resolveProviderCredentials([{id:'telegram',credentialRef:'telegram'}],env,()=>({telegram:{botToken:'123:short'}})));
 assert.throws(()=>resolveProviderCredentials([{id:'telegram',credentialRef:'telegram'}],env,()=>({})));
});
test('Telegram validate seals a rolling grant only for a live bot token',async()=>{
 const p=get(telegram);
 const grant=await telegramValidate(p,async(url,opt)=>{
  assert.equal(url,'https://api.telegram.org/bot'+telegramToken+'/getMe');assert.equal(opt.redirect,'error');assert.equal(opt.headers.authorization,undefined);
  return Response.json({ok:true,result:{id:42,is_bot:true,username:'fixture_bot',first_name:'Fixture'}});
 },r=>r.json());
 assert.equal(grant.access,telegramToken);
 const days=(Date.parse(grant.expiresAt)-Date.now())/86400000;assert.ok(days>364&&days<=365);
 await assert.rejects(telegramValidate(p,async()=>Response.json({ok:false,error_code:401,description:'Unauthorized'},{status:401}),r=>r.json()),e=>e.status===503&&e.message==='Telegram grant rejected'&&!e.message.includes(telegramToken)&&!e.message.includes('Unauthorized'));
 await assert.rejects(telegramValidate(p,async()=>Response.json({ok:true,result:{id:42,is_bot:false}}),r=>r.json()),{status:503});
});
test('Telegram read tools minimize bot, chat, count and administrator data',async()=>{
 const p=get(telegram),run=(name,args,request)=>telegramSession(p,telegramToken,'call',{name,arguments:args,confirm:true},request,r=>r.json());
 const listed=await telegramSession(p,telegramToken,'list',{},async()=>{throw Error('unexpected');},r=>r.json());
 assert.deepEqual(listed.tools.map(t=>t.name),['get_me','get_chat','get_chat_member_count','get_chat_administrators']);
 const me=await run('get_me',{},async(url,opt)=>{
  assert.equal(url,'https://api.telegram.org/bot'+telegramToken+'/getMe');assert.equal(opt.method,'GET');assert.equal(opt.headers.authorization,undefined);
  return Response.json({ok:true,result:{id:42,is_bot:true,username:'fixture_bot',first_name:'Fixture',can_join_groups:true,can_read_all_group_messages:false,supports_inline_queries:true}});
 });
 assert.deepEqual(JSON.parse(me.content[0].text),{id:42,username:'fixture_bot',first_name:'Fixture',can_join_groups:true,can_read_all_group_messages:false});
 const chat=await run('get_chat',{chat_id:'@fixture_channel'},async url=>{
  assert.equal(url,'https://api.telegram.org/bot'+telegramToken+'/getChat?chat_id=%40fixture_channel');
  return Response.json({ok:true,result:{id:-100123,type:'channel',title:'Fixture Channel',username:'fixture_channel',description:'d'.repeat(300),photo:{small_file_id:'must-not-leak'},pinned_message:{text:'must-not-leak'}}});
 });
 assert.deepEqual(JSON.parse(chat.content[0].text),{id:-100123,type:'channel',title:'Fixture Channel',username:'fixture_channel',description:'d'.repeat(200)});
 const count=await run('get_chat_member_count',{chat_id:'-100123'},async url=>{
  assert.equal(new URL(url).pathname,'/bot'+telegramToken+'/getChatMemberCount');assert.equal(new URL(url).searchParams.get('chat_id'),'-100123');
  return Response.json({ok:true,result:128});
 });
 assert.deepEqual(JSON.parse(count.content[0].text),{count:128});
 const admins=await run('get_chat_administrators',{chat_id:'-100123'},async url=>{
  assert.equal(new URL(url).pathname,'/bot'+telegramToken+'/getChatAdministrators');
  return Response.json({ok:true,result:Array.from({length:30},(_,i)=>({user:{id:1000+i,is_bot:i===0,first_name:'must-not-leak'},status:i===0?'creator':'administrator',custom_title:'must-not-leak'}))});
 });
 const parsed=JSON.parse(admins.content[0].text).administrators;
 assert.equal(parsed.length,25);assert.deepEqual(parsed[0],{user_id:1000,status:'creator',is_bot:true});assert.deepEqual(parsed[1],{user_id:1001,status:'administrator',is_bot:false});
 await assert.rejects(run('get_chat',{chat_id:'../getMe'},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('get_chat',{chat_id:'@bad'},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('send_message',{chat_id:'-100123'},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('get_me',{extra:1},()=>{throw Error('unexpected');}),{status:400});
 await assert.rejects(run('get_me',{},async()=>Response.json({ok:false,error_code:429,description:'Too Many Requests'},{status:429})),{status:429});
 await assert.rejects(run('get_chat_member_count',{chat_id:'-100123'},async()=>Response.json({ok:true,result:'128'})),{status:503});
});
