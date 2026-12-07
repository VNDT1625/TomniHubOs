import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {brokerMcpFacade,brokerMcpProvider} from '../src/broker-mcp-facade.mjs';
import {oauthMcpConfig,seal} from '../src/oauth-mcp.mjs';
const common={clientId:'fixture-id',clientSecret:'fixture-secret',authorize:'https://app.asana.com/-/oauth_authorize',token:'https://app.asana.com/-/oauth_token'};
const rows=[
 {...common,id:'asana',resource:'https://mcp.asana.com/v2/mcp',scopes:[],tools:['get_projects']},
 {...common,id:'asana-api',clientId:'fixture-api',resource:'https://app.asana.com/api/1.0/',scopes:['projects:read'],tools:['list_projects']},
  {...common,id:'slack',clientId:'fixture-slack',authorize:'https://slack.com/oauth/v2/authorize',token:'https://slack.com/api/oauth.v2.access',resource:'https://slack.com/api/',scopes:['channels:read'],tools:['list_channels']},
  {...common,id:'hubspot-mcp',clientId:'fixture-hubspot',authorize:'https://mcp.hubspot.com/oauth/authorize/user',token:'https://mcp.hubspot.com/oauth/v3/token',resource:'https://mcp.hubspot.com/',scopes:[],tools:['get_user_details']},
 {...common,id:'discord',clientId:'fixture-discord',authorize:'https://discord.com/oauth2/authorize',token:'https://discord.com/api/oauth2/token',resource:'https://discord.com/api/v10/',scopes:['guilds'],tools:['list_guilds']},
  {...common,id:'trello',clientId:'fixture-trello',authorize:'https://auth.atlassian.com/authorize',token:'https://auth.atlassian.com/oauth/token',resource:'https://trello.com/1/',scopes:['read:board:trello'],tools:['list_boards']},
 {id:'telegram',botToken:'123456789:AAEfixturetoken_1234567890abcd',resource:'https://api.telegram.org/',scopes:[],tools:['get_me']}
];
test('HTTP MCP facade: all four routes, authenticated owner isolation, rejects writes',async()=>{
 const cfg=oauthMcpConfig({TOMNY_OAUTH_MCP_ENABLED:'true',TOMNY_OAUTH_MCP_ENCRYPTION_KEY:randomBytes(32).toString('base64'),TOMNY_CLOUD_ORIGIN:'https://local.invalid',TOMNY_OAUTH_MCP_PROVIDERS:JSON.stringify(rows)});
 let calls=0;
 const transaction=fn=>fn({query:async(sql,params)=>{
  if(sql.includes('SELECT token_box')){
   const [owner,id]=params;if(owner!=='fixture-owner')return {rowCount:0,rows:[]};
   const p=cfg.providers.get(id),scope='tomny-oauth-mcp:v1:'+owner+':'+id+':'+createHash('sha256').update(JSON.stringify([p.clientId,p.authorize,p.token,p.resource,p.scopes,p.tools,...(p.botToken?['bot:'+createHash('sha256').update(p.botToken).digest('hex')]:[])])).digest('hex');
   return {rowCount:1,rows:[{token_box:seal(cfg.key,scope,{access:id==='telegram'?'123456789:AAEfixturetoken_1234567890abcd':'fixture-grant-'+id,expiresAt:new Date(Date.now()+600000).toISOString()})}]};
  }
  return {rowCount:1,rows:[]};
 }});
 const request=async(url,opts)=>{
  calls++;
  assert.equal(opts.redirect,'error');
  if(url.startsWith('https://mcp.asana.com/')){
   assert.equal(opts.headers.authorization,'Bearer fixture-grant-asana');
   const m=JSON.parse(opts.body);
   if(m.method==='notifications/initialized')return new Response(null,{status:202});
   const result=m.method==='initialize'?{protocolVersion:'2025-03-26',capabilities:{tools:{}}}:m.method==='tools/list'?{tools:[{name:'get_projects',inputSchema:{type:'object'}}]}:{content:[{type:'text',text:'fixture-project'}]};
   return Response.json({jsonrpc:'2.0',id:m.id,result});
  }
  if(url.startsWith('https://app.asana.com/api/1.0/')){assert.equal(opts.headers.authorization,'Bearer fixture-grant-asana-api');return Response.json({data:[{gid:'1',name:'fixture-project'}]});}
       if(url.startsWith('https://mcp.hubspot.com/')){
    const m=JSON.parse(opts.body);
    if(m.method==='notifications/initialized')return new Response(null,{status:202});
    const result=m.method==='initialize'?{protocolVersion:'2025-03-26',capabilities:{tools:{}}}:m.method==='tools/list'?{tools:[{name:'get_user_details',inputSchema:{type:'object'}}]}:{content:[{type:'text',text:'fixture-hubspot-identity'}]};
    return Response.json({jsonrpc:'2.0',id:m.id,result});
   }
   if(url.startsWith('https://trello.com/1/')){assert.equal(opts.headers.authorization,'Bearer fixture-grant-trello');return Response.json([{id:'b1',name:'fixture-board',closed:false}]);}
  if(url.startsWith('https://api.telegram.org/bot')){assert.equal(opts.headers.authorization,undefined);assert.ok(url.endsWith('/getMe'));return Response.json({ok:true,result:{id:42,is_bot:true,username:'fixture_bot',first_name:'Fixture',can_join_groups:true,can_read_all_group_messages:false}});}
     if(url.startsWith('https://discord.com/api/v10/')){assert.equal(opts.headers.authorization,'Bearer fixture-grant-discord');return Response.json([{id:'9',name:'fixture-guild',owner:true}]);}
  assert.equal(opts.headers.authorization,'Bearer fixture-grant-slack');return Response.json({ok:true,channels:[{id:'C1',name:'fixture-channel'}]});
 };
 const host=createServer(async(req,res)=>{
  const send=(_,status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
  const owner=req.headers.authorization==='Bearer fixture-session'?'fixture-owner':req.headers.authorization==='Bearer other-session'?'other':null;
  if(!owner){send(res,401,{error:'Unauthorized'});return;}
  try{const body=async()=>{let raw='';for await(const c of req)raw+=c;return JSON.parse(raw);};
   if(!await brokerMcpFacade({path:req.url,method:req.method,owner,cfg,transaction,req,res,body,send,request}))send(res,404,{});
  }catch{send(res,500,{});}
 });
 await new Promise(resolve=>host.listen(0,'127.0.0.1',resolve));
 try{
  const base='http://127.0.0.1:'+host.address().port;
  const rpc=async(provider,method,params={},token='fixture-session')=>{const response=await fetch(base+'/v1/oauth-mcp/'+provider+'/mcp',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});return {status:response.status,body:await response.json()};};
  for(const [provider,name,args] of [['asana','get_projects',{}],['asana-api','list_projects',{workspace_gid:'123'}],['slack','list_channels',{}],['hubspot-mcp','get_user_details',{}],['discord','list_guilds',{}],['trello','list_boards',{}],['telegram','get_me',{}]]){
   assert.equal((await rpc(provider,'initialize',{protocolVersion:'2025-03-26'})).body.result.capabilities.tools!==undefined,true);
   assert.deepEqual((await rpc(provider,'tools/list')).body.result.tools.map(t=>t.name),[name]);
   assert.equal((await rpc(provider,'tools/call',{name,arguments:args})).body.result.content[0].type,'text');
  }
  const before=calls;
    assert.equal((await rpc('slack','tools/call',{name:'chat.postMessage',arguments:{}})).body.error.code,-32602);
  assert.equal((await rpc('discord','tools/call',{name:'send_message',arguments:{}})).body.error.code,-32602);
   assert.equal((await rpc('hubspot-mcp','tools/call',{name:'create_contact',arguments:{}})).body.error.code,-32602);
   assert.equal(brokerMcpProvider('/v1/oauth-mcp/hubspot-mcp/mcp'),'hubspot-mcp');
   assert.equal((await rpc('trello','tools/call',{name:'create_card',arguments:{}})).body.error.code,-32602);
  assert.equal((await rpc('telegram','tools/call',{name:'send_message',arguments:{chat_id:'-100123'}})).body.error.code,-32602);
  assert.equal(brokerMcpProvider('/v1/oauth-mcp/discord/mcp'),'discord');
   assert.equal(brokerMcpProvider('/v1/oauth-mcp/trello/mcp'),'trello');
  assert.equal(brokerMcpProvider('/v1/oauth-mcp/telegram/mcp'),'telegram');
  assert.equal((await rpc('slack','tools/list',{},'other-session')).body.error.code,-32000);
  assert.equal((await rpc('slack','tools/list',{},'unknown')).status,401);
  assert.equal(calls,before);assert.equal(brokerMcpProvider('/v1/oauth-mcp/hubspot/mcp'),undefined);
 }finally{await new Promise(resolve=>host.close(resolve));}
});
