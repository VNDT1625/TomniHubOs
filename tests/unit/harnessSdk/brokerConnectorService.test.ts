import {describe,it,expect,vi,afterEach} from 'vitest';
import {createBrokerConnectorService,parseBrokerConnectorRequest} from '@process/connectors/brokerConnectorService';
import {configureBrokerRuntimeAccess} from '@process/connectors/brokerRuntimeAccess';
import {McpRegistry} from '@process/resources/mcpRegistry/mcpRegistry';
import type {IMcpServer} from '@/common/config/storage';
const origin='https://broker.example.test',session=()=>({subjectId:'fixture-owner',accessToken:'fixture-account-token'});
afterEach(()=>configureBrokerRuntimeAccess(undefined));
function setup(){
 let rows:IMcpServer[]=[],connected=false;
 const registry=new McpRegistry({get:async()=>rows,set:async(_k,v)=>{rows=v;}});
 const open=vi.fn(async(_url:string)=>{}),probe=vi.fn(async(_s:IMcpServer)=>({success:true,tools:[{name:'get_projects'},{name:'delete_task'}]}));
 const request=vi.fn<typeof fetch>(async(url,init)=>{
  const u=new URL(String(url));expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+session().accessToken);
  expect(init?.redirect).toBe('error');
  if(u.pathname==='/v1/oauth-mcp')return Response.json({items:[{id:'asana',connected,expiresAt:null}]});
  if(u.pathname==='/v1/oauth-mcp/asana/start')return Response.json({url:'https://app.asana.com/-/oauth_authorize?response_type=code&redirect_uri='+encodeURIComponent(origin+'/v1/oauth-mcp/callback')+'&state='+'x'.repeat(43)});
  if(u.pathname==='/v1/oauth-mcp/asana'&&init?.method==='DELETE'){connected=false;return Response.json({ok:true});}
  throw Error('unexpected');
 });
 configureBrokerRuntimeAccess({origin,session,request});
 const service=createBrokerConnectorService({origin,session,registry,open,probe,request});
 return {service,registry,request,probe,open,connect:()=>{connected=true;}};
}
describe('broker connection onboarding',()=>{
 it('accepts only fixed actions and provider ids',()=>{
  expect(parseBrokerConnectorRequest({action:'status'})).toEqual({action:'status'});
  for(const bad of [{action:'start',id:'asana',url:'https://evil.test'},{action:'start',id:'other'},{action:'status',owner:'x'},null])expect(()=>parseBrokerConnectorRequest(bad)).toThrow('BROKER_INVALID_REQUEST');
 });
   it('reports Discord unconfigured until the broker registers it, then opens only the pinned Discord authorize URL',async()=>{
  const f=setup();
  expect(parseBrokerConnectorRequest({action:'start',id:'discord'})).toEqual({action:'start',id:'discord'});
  const before=await f.service.run({action:'status'});
  expect(before.items.find(x=>x.id==='discord')).toMatchObject({configured:false,connected:false,ready:false});
  expect((await f.service.run({action:'start',id:'discord'})).error).toBe('BROKER_NOT_CONFIGURED');
  expect(f.open).not.toHaveBeenCalled();
  f.request.mockImplementation(async(url,init)=>{
   const u=new URL(String(url));expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+session().accessToken);
   if(u.pathname==='/v1/oauth-mcp')return Response.json({items:[{id:'discord',connected:false,expiresAt:null}]});
   if(u.pathname==='/v1/oauth-mcp/discord/start')return Response.json({url:'https://discord.com/oauth2/authorize?response_type=code&redirect_uri='+encodeURIComponent(origin+'/v1/oauth-mcp/callback')+'&state='+'y'.repeat(43)});
   throw Error('unexpected');
  });
  expect((await f.service.run({action:'start',id:'discord'})).error).toBeUndefined();
  expect(f.open).toHaveBeenCalledOnce();
  expect(String(f.open.mock.calls[0][0])).toContain('https://discord.com/oauth2/authorize');
  f.request.mockImplementationOnce(async()=>Response.json({items:[{id:'discord',connected:false}]}))
   .mockImplementationOnce(async()=>Response.json({url:'https://discord.com/oauth2/authorize?redirect_uri=https://evil.test&response_type=code&state='+'y'.repeat(43)}));
  expect((await f.service.run({action:'start',id:'discord'})).error).toBe('BROKER_AUTHORIZATION_URL_DENIED');
  expect(f.open).toHaveBeenCalledOnce();
 });
  it('reports Trello unconfigured until the broker registers it, then opens only the pinned Atlassian authorize URL',async()=>{
  const f=setup();
  expect(parseBrokerConnectorRequest({action:'start',id:'trello'})).toEqual({action:'start',id:'trello'});
  const before=await f.service.run({action:'status'});
  expect(before.items.find(x=>x.id==='trello')).toMatchObject({configured:false,connected:false,ready:false});
  expect((await f.service.run({action:'start',id:'trello'})).error).toBe('BROKER_NOT_CONFIGURED');
  expect(f.open).not.toHaveBeenCalled();
  f.request.mockImplementation(async(url,init)=>{
   const u=new URL(String(url));expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+session().accessToken);
   if(u.pathname==='/v1/oauth-mcp')return Response.json({items:[{id:'trello',connected:false,expiresAt:null}]});
   if(u.pathname==='/v1/oauth-mcp/trello/start')return Response.json({url:'https://auth.atlassian.com/authorize?response_type=code&redirect_uri='+encodeURIComponent(origin+'/v1/oauth-mcp/callback')+'&state='+'y'.repeat(43)});
   throw Error('unexpected');
  });
  expect((await f.service.run({action:'start',id:'trello'})).error).toBeUndefined();
  expect(f.open).toHaveBeenCalledOnce();
  expect(String(f.open.mock.calls[0][0])).toContain('https://auth.atlassian.com/authorize');
  f.request.mockImplementationOnce(async()=>Response.json({items:[{id:'trello',connected:false}]}))
   .mockImplementationOnce(async()=>Response.json({url:'https://auth.atlassian.com/authorize?redirect_uri=https://evil.test&response_type=code&state='+'y'.repeat(43)}));
  expect((await f.service.run({action:'start',id:'trello'})).error).toBe('BROKER_AUTHORIZATION_URL_DENIED');
  expect(f.open).toHaveBeenCalledOnce();
  });
      it('reports D-067/D-068 providers unconfigured until registered, then opens only their pinned authorize URLs',async()=>{
      const cases=[['outlook','https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize'],['onedrive','https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize'],['dropbox','https://www.dropbox.com/oauth2/authorize'],['notion','https://api.notion.com/v1/oauth/authorize'],['zoom','https://zoom.us/oauth/authorize'],['figma','https://www.figma.com/oauth'],['canva','https://www.canva.com/api/oauth/authorize']] as const;
   for(const [id,pinned] of cases){
    const f=setup();
    expect(parseBrokerConnectorRequest({action:'start',id})).toEqual({action:'start',id});
    const before=await f.service.run({action:'status'});
    expect(before.items.find(x=>x.id===id)).toMatchObject({configured:false,connected:false,ready:false});
    expect((await f.service.run({action:'start',id})).error).toBe('BROKER_NOT_CONFIGURED');
    expect(f.open).not.toHaveBeenCalled();
    f.request.mockImplementation(async(url,init)=>{
     const u=new URL(String(url));expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+session().accessToken);
     if(u.pathname==='/v1/oauth-mcp')return Response.json({items:[{id,connected:false,expiresAt:null}]});
     if(u.pathname==='/v1/oauth-mcp/'+id+'/start')return Response.json({url:pinned+'?response_type=code&redirect_uri='+encodeURIComponent(origin+'/v1/oauth-mcp/callback')+'&state='+'z'.repeat(43)});
     throw Error('unexpected');
    });
    expect((await f.service.run({action:'start',id})).error).toBeUndefined();
    expect(f.open).toHaveBeenCalledOnce();
    expect(String(f.open.mock.calls[0][0])).toContain(pinned);
    f.request.mockImplementationOnce(async()=>Response.json({items:[{id,connected:false}]}))
     .mockImplementationOnce(async()=>Response.json({url:pinned+'?redirect_uri=https://evil.test&response_type=code&state='+'z'.repeat(43)}));
    expect((await f.service.run({action:'start',id})).error).toBe('BROKER_AUTHORIZATION_URL_DENIED');
    expect(f.open).toHaveBeenCalledOnce();
   }
  });
      it('reports Shopify unconfigured until registered, then opens only per-shop myshopify.com authorize URLs',async()=>{
   const f=setup();
   expect(parseBrokerConnectorRequest({action:'start',id:'shopify'})).toEqual({action:'start',id:'shopify'});
   const before=await f.service.run({action:'status'});
   expect(before.items.find(x=>x.id==='shopify')).toMatchObject({configured:false,connected:false,ready:false});
   expect((await f.service.run({action:'start',id:'shopify'})).error).toBe('BROKER_NOT_CONFIGURED');
   expect(f.open).not.toHaveBeenCalled();
   const shopUrl=(host:string)=>'https://'+host+'/admin/oauth/authorize?response_type=code&redirect_uri='+encodeURIComponent(origin+'/v1/oauth-mcp/callback')+'&state='+'s'.repeat(43);
   f.request.mockImplementation(async(url,init)=>{
    const u=new URL(String(url));expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+session().accessToken);
    if(u.pathname==='/v1/oauth-mcp')return Response.json({items:[{id:'shopify',connected:false,expiresAt:null}]});
    if(u.pathname==='/v1/oauth-mcp/shopify/start')return Response.json({url:shopUrl('fixture-shop.myshopify.com')});
    throw Error('unexpected');
   });
   expect((await f.service.run({action:'start',id:'shopify'})).error).toBeUndefined();
   expect(f.open).toHaveBeenCalledOnce();
   expect(String(f.open.mock.calls[0][0])).toContain('https://fixture-shop.myshopify.com/admin/oauth/authorize');
   for(const host of ['fixture-shop.myshopify.com.attacker.example','evil.example','myshopify.com']){
    f.request.mockImplementationOnce(async()=>Response.json({items:[{id:'shopify',connected:false}]}))
     .mockImplementationOnce(async()=>Response.json({url:shopUrl(host)}));
    expect((await f.service.run({action:'start',id:'shopify'})).error).toBe('BROKER_AUTHORIZATION_URL_DENIED');
   }
   expect(f.open).toHaveBeenCalledOnce();
  });
   it('blocks Asana MCP authorization from old clients without explicit scope acknowledgement',async()=>{
  const f=setup();
  expect((await f.service.run({action:'start',id:'asana'})).error).toBe('BROKER_ASANA_SCOPE_ACK_REQUIRED');
  expect(f.open).not.toHaveBeenCalled();expect(f.request).not.toHaveBeenCalled();
 });
 it('opens authorized browser URL; enables registry only after grant and live read tool probe',async()=>{
  const f=setup();
  expect((await f.service.run({action:'start',id:'asana',acknowledgeAsanaMcpScope:true})).error).toBeUndefined();
  expect(f.open).toHaveBeenCalledOnce();
  expect(await f.registry.list()).toEqual([]);
  expect((await f.service.run({action:'verify',id:'asana'})).error).toBe('BROKER_AUTHORIZATION_PENDING');
  expect(f.probe).not.toHaveBeenCalled();
  f.connect();
  const result=await f.service.run({action:'verify',id:'asana'});
  expect(result.items.find(x=>x.id==='asana')).toMatchObject({connected:true,ready:true});
  const [server]=await f.registry.list();expect(server.enabled).toBe(true);expect(server.tools?.map(t=>t.name)).toEqual(['get_projects']);
  expect(JSON.stringify(server)).not.toContain(session().accessToken);
  const disconnected=await f.service.run({action:'disconnect',id:'asana'});
  expect(disconnected.items.find(x=>x.id==='asana')).toMatchObject({connected:false,ready:false});
  expect((await f.registry.list())[0].enabled).toBe(false);
 });
 it('refuses authorization URL redirect mismatch or a conflicting saved direct connection',async()=>{
  const f=setup();f.request.mockImplementationOnce(async()=>Response.json({items:[{id:'asana',connected:false}]})).mockImplementationOnce(async()=>Response.json({url:'https://app.asana.com/-/oauth_authorize?redirect_uri=https://evil.test&response_type=code&state='+'x'.repeat(43)}));
  expect((await f.service.run({action:'start',id:'asana',acknowledgeAsanaMcpScope:true})).error).toBe('BROKER_AUTHORIZATION_URL_DENIED');expect(f.open).not.toHaveBeenCalled();
  f.connect();await f.registry.create({name:'connector-asana',transport:{type:'http',url:'https://mcp.asana.com/v2/mcp'},enabled:false,original_json:'{}'});
  expect((await f.service.run({action:'verify',id:'asana'})).error).toBe('BROKER_REGISTRY_CONFLICT');expect(f.probe).not.toHaveBeenCalled();
 });
 it('does not replace existing grants and reports browser launch failure explicitly',async()=>{
   const f=setup();f.open.mockRejectedValueOnce(Error('browser'));
   expect((await f.service.run({action:'start',id:'asana',acknowledgeAsanaMcpScope:true})).error).toBe('BROKER_BROWSER_OPEN_FAILED');
   expect(await f.registry.list()).toEqual([]);
   f.connect();
   expect((await f.service.run({action:'start',id:'asana',acknowledgeAsanaMcpScope:true})).error).toBe('BROKER_ALREADY_CONNECTED');
   expect(f.open).toHaveBeenCalledOnce();
  });
  it('does not open OAuth until Dev public callback ingress is verified',async()=>{
  const f=setup();
  f.request.mockResolvedValueOnce(Response.json({items:[{id:'asana',connected:false}],publicCallbackReady:false}));
  expect((await f.service.run({action:'start',id:'asana',acknowledgeAsanaMcpScope:true})).error).toBe('BROKER_PUBLIC_CALLBACK_PENDING');
  expect(f.open).not.toHaveBeenCalled();
 });
 it('fails closed if no verified read tools or account changes during a request',async()=>{
  const f=setup();f.connect();f.probe.mockResolvedValueOnce({success:true,tools:[{name:'delete_task'}]});
  expect((await f.service.run({action:'verify',id:'asana'})).error).toBe('BROKER_TOOL_DISCOVERY_FAILED');expect((await f.registry.list())[0].enabled).toBe(false);
  let subject='one';
  const service=createBrokerConnectorService({origin,session:()=>({...session(),subjectId:subject}),registry:f.registry,open:f.open,probe:f.probe,request:async()=>{subject='two';return Response.json({items:[]});}});
    expect((await service.run({action:'status'})).error).toBe('BROKER_ACCOUNT_CHANGED');
 });
 it('verifies Telegram bot token in place without opening a browser or requiring public callback',async()=>{
  const f=setup();
  expect(parseBrokerConnectorRequest({action:'start',id:'telegram'})).toEqual({action:'start',id:'telegram'});
  const before=await f.service.run({action:'status'});
  expect(before.items.find(x=>x.id==='telegram')).toMatchObject({configured:false,connected:false,ready:false});
  expect((await f.service.run({action:'start',id:'telegram'})).error).toBe('BROKER_NOT_CONFIGURED');
  let tgConnected=false;
  f.request.mockImplementation(async(url,init)=>{
   const u=new URL(String(url));expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+session().accessToken);
   if(u.pathname==='/v1/oauth-mcp')return Response.json({items:[{id:'telegram',connected:tgConnected,expiresAt:null}],publicCallbackReady:false});
   if(u.pathname==='/v1/oauth-mcp/telegram/start'){expect(JSON.parse(String(init?.body))).toEqual({confirm:true});tgConnected=true;return Response.json({ok:true,connected:true});}
   throw Error('unexpected');
  });
  f.probe.mockResolvedValue({success:true,tools:[{name:'get_me'},{name:'send_message'}]});
  expect((await f.service.run({action:'start',id:'telegram'})).error).toBeUndefined();
  expect(f.open).not.toHaveBeenCalled();
  const result=await f.service.run({action:'verify',id:'telegram'});
  expect(result.items.find(x=>x.id==='telegram')).toMatchObject({connected:true,ready:true});
  const [server]=await f.registry.list();expect(server.name).toBe('connector-telegram');expect(server.tools?.map(t=>t.name)).toEqual(['get_me']);
  expect(JSON.stringify(server)).not.toContain(session().accessToken);
  tgConnected=false;
  f.request.mockImplementationOnce(async()=>Response.json({items:[{id:'telegram',connected:false}]}))
   .mockImplementationOnce(async()=>Response.json({url:'https://evil.test/authorize'}));
  expect((await f.service.run({action:'start',id:'telegram'})).error).toBe('BROKER_VERIFY_FAILED');
  expect(f.open).not.toHaveBeenCalled();
 });
});
