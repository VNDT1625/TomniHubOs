import {afterEach,describe,expect,it,vi} from 'vitest';
import {configureBrokerRuntimeAccess,createBrokerRuntimeFetch,brokerProviderForEndpoint} from '@process/connectors/brokerRuntimeAccess';
import {createCoreChatToolDispatcher} from '@process/agentRuntime/harness/coreChatToolDispatcher';
const origin='https://broker.example.test';
const url=(provider:string)=>origin+'/v1/oauth-mcp/'+provider+'/mcp';
const session=()=>({subjectId:'fixture-account',accessToken:'fixture-account-token'});
afterEach(()=>configureBrokerRuntimeAccess(undefined));
describe('Main-owned broker runtime transport',()=>{
 it('pins the provider name, HTTPS origin and path',()=>{
    expect(brokerProviderForEndpoint('connector-asana',url('asana'),origin)).toBe('asana');
        expect(brokerProviderForEndpoint('connector-hubspot-mcp',url('hubspot-mcp'),origin)).toBe('hubspot-mcp');
  expect(brokerProviderForEndpoint('connector-discord',url('discord'),origin)).toBe('discord');
      expect(brokerProviderForEndpoint('connector-trello',url('trello'),origin)).toBe('trello');
     expect(brokerProviderForEndpoint('connector-telegram',url('telegram'),origin)).toBe('telegram');
       expect(brokerProviderForEndpoint('connector-outlook',url('outlook'),origin)).toBe('outlook');
    expect(brokerProviderForEndpoint('connector-onedrive',url('onedrive'),origin)).toBe('onedrive');
   expect(brokerProviderForEndpoint('connector-dropbox',url('dropbox'),origin)).toBe('dropbox');
      expect(brokerProviderForEndpoint('connector-notion',url('notion'),origin)).toBe('notion');
   expect(brokerProviderForEndpoint('connector-zoom',url('zoom'),origin)).toBe('zoom');
   expect(brokerProviderForEndpoint('connector-figma',url('figma'),origin)).toBe('figma');
      expect(brokerProviderForEndpoint('connector-canva',url('canva'),origin)).toBe('canva');
   expect(brokerProviderForEndpoint('connector-shopify',url('shopify'),origin)).toBe('shopify');
  for(const [name,endpoint] of [['connector-slack',url('asana')],['connector-asana',url('asana')+'?next=1'],['connector-asana','http://broker.example.test/v1/oauth-mcp/asana/mcp'],['connector-asana','https://evil.example.test/v1/oauth-mcp/asana/mcp']]){
   expect(brokerProviderForEndpoint(name,endpoint,origin)).toBeUndefined();
  }
 });
 it('refuses account changes, external authorization and token echoes',async()=>{
  const request=vi.fn<typeof fetch>(async()=>Response.json({ok:true}));
  let subject='fixture-account';
  const fetcher=createBrokerRuntimeFetch({origin,session:()=>({...session(),subjectId:subject}),request},'connector-asana',url('asana'));
  await expect(fetcher(url('slack'))).rejects.toThrow('BROKER_DESTINATION_CHANGED');
  await expect(fetcher(url('asana'),{headers:{Authorization:'Bearer other'}})).rejects.toThrow('BROKER_EXTERNAL_AUTH_DENIED');
  expect(request).not.toHaveBeenCalled();
  request.mockImplementationOnce(async()=>{subject='other';return Response.json({ok:true});});
  await expect(fetcher(url('asana'))).rejects.toThrow('BROKER_ACCOUNT_CHANGED');
  request.mockImplementationOnce(async()=>Response.json({echo:session().accessToken}));
  await expect(fetcher(url('asana'))).rejects.toThrow('BROKER_CREDENTIAL_ECHO');
 });
 it('calls each broker MCP server through the actual Agent dispatcher and normal authorization seam',async()=>{
    const tools={asana:'get_projects','asana-api':'list_projects',slack:'list_channels','hubspot-mcp':'get_user_details',discord:'list_guilds',trello:'list_boards',telegram:'get_me',outlook:'list_messages',onedrive:'list_drive_items',dropbox:'list_folder',notion:'search_pages',zoom:'list_meetings',figma:'get_file_metadata',canva:'list_designs',shopify:'list_products'};
  let invocations=0;
  const request=vi.fn<typeof fetch>(async(destination,init)=>{
   const p=new URL(String(destination)).pathname.split('/')[3] as keyof typeof tools;
   expect(new Headers(init?.headers).get('authorization')).toBe('Bearer '+session().accessToken);
   expect(init?.redirect).toBe('error');
   if(init?.method==='GET'||init?.method==='DELETE')return new Response(null,{status:405});
   const msg=JSON.parse(String(init?.body));
   if(msg.id===undefined)return new Response(null,{status:202});
   let result:unknown;
   if(msg.method==='initialize')result={protocolVersion:msg.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'broker-'+p,version:'1.0.0'}};
   else if(msg.method==='tools/list')result={tools:[{name:tools[p],description:'Read fixture',inputSchema:{type:'object'}}]};
   else if(msg.method==='tools/call'){invocations++;expect(msg.params.name).toBe(tools[p]);result={content:[{type:'text',text:'fixture-'+p}]};}
   else result={};
   return Response.json({jsonrpc:'2.0',id:msg.id,result});
  });
  configureBrokerRuntimeAccess({origin,session,request});
  const servers=Object.entries(tools).map(([p,tool])=>({name:'connector-'+p,url:url(p),transport:'streamable_http' as const,registryId:'fixture-'+p,toolGuide:[{name:tool,description:'Read fixture'}]}));
  const names=servers.map(server=>'mcp__'+server.name+'__'+server.toolGuide[0].name);
  let denied=false;
  const authorize=vi.fn(async()=>{if(denied)throw Error('DENIED');});
  const dispatcher=createCoreChatToolDispatcher({servers,patterns:names,signal:new AbortController().signal,refresh:async server=>server,authorize});
  try{
   expect((await dispatcher.list()).map(t=>t.tool)).toEqual(names);
   for(const [i,name] of names.entries()){
    expect((await dispatcher.describe(name)).inputSchema).toEqual({type:'object'});
    expect(await dispatcher.invoke(name,{},'fixture-'+i)).toEqual([{type:'text',text:'fixture-'+Object.keys(tools)[i]}]);
   }
   denied=true;
   await expect(dispatcher.invoke(names[2],{},'denied')).rejects.toThrow('DENIED');
                        expect(invocations).toBe(15);
            expect(authorize).toHaveBeenCalledTimes(16);
   expect(JSON.stringify(servers)).not.toContain(session().accessToken);
  }finally{await dispatcher.close();}
 });
});
