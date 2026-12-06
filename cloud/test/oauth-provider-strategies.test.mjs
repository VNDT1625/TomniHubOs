import {test} from 'node:test';
import assert from 'node:assert/strict';
import {oauthMcpConfig,authorization,exchange,mcpSession} from '../src/oauth-mcp.mjs';
import {restSession} from '../src/oauth-provider-strategies.mjs';
const base={clientId:'fixture-mcp',clientSecret:'fixture-only',authorize:'https://app.asana.com/-/oauth_authorize',token:'https://app.asana.com/-/oauth_token'};
const mcp={...base,id:'asana',resource:'https://mcp.asana.com/v2/mcp',scopes:['default'],tools:['get_me']};
const api={...base,id:'asana-api',clientId:'fixture-api',resource:'https://app.asana.com/api/1.0/',scopes:['users:read','tasks:read'],tools:['get_me','get_task']};
const slack={...base,id:'slack',clientId:'fixture-slack',authorize:'https://slack.com/oauth/v2_user/authorize',token:'https://slack.com/api/oauth.v2.user.access',resource:'https://slack.com/api/',scopes:['channels:read'],tools:['auth_test','list_channels']};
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
test('Slack top-level user token with nested scopes, denies bot or expanded scope',async()=>{
 const p=get(slack),v={ok:true,token_type:'user',access_token:'fixture-user',authed_user:{scope:'channels:read'}};
 const x=await exchange(p,{grant_type:'authorization_code'},async(url,opt)=>{
  assert.equal(url,slack.token);assert.equal(opt.redirect,'error');assert.match(opt.headers.authorization,/^Basic /);return Response.json(v);
 });
 assert.equal(x.access,'fixture-user');
 for(const bad of [{...v,ok:false},{...v,token_type:'bot'},{...v,authed_user:{scope:'channels:read,chat:write'}},{...v,authed_user:{scope:''}}])await assert.rejects(exchange(p,{},async()=>Response.json(bad)),{status:503});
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
