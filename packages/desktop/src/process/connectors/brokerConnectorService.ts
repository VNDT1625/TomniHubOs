import type {BrokerConnectorId,BrokerConnectorRequest,BrokerConnectorResponse,BrokerConnectorStatus} from '@/common/types/platform/electron';
import type {McpRegistry} from '@process/resources/mcpRegistry/mcpRegistry';
import type {IMcpServer} from '@/common/config/storage';
import type {McpTestResult} from '@process/resources/nativePlatform/mcpDrivers';
import {isBrokerReadTool,brokerProviderForEndpoint} from './brokerRuntimeAccess';
const ids=['asana','asana-api','slack','hubspot-mcp','discord','trello','telegram','outlook','onedrive','dropbox','notion','zoom','figma','canva','shopify'] as const;
const labels={'asana':'Asana MCP','asana-api':'Asana API','slack':'Slack','hubspot-mcp':'HubSpot MCP','discord':'Discord','trello':'Trello','telegram':'Telegram','outlook':'Outlook','onedrive':'OneDrive','dropbox':'Dropbox','notion':'Notion','zoom':'Zoom','figma':'Figma','canva':'Canva','shopify':'Shopify'};
const authorize={asana:'https://app.asana.com/-/oauth_authorize','asana-api':'https://app.asana.com/-/oauth_authorize',slack:'https://slack.com/oauth/v2/authorize','hubspot-mcp':'https://mcp.hubspot.com/oauth/authorize/user',discord:'https://discord.com/oauth2/authorize',trello:'https://auth.atlassian.com/authorize',telegram:'https://api.telegram.org/',outlook:'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',onedrive:'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',dropbox:'https://www.dropbox.com/oauth2/authorize',notion:'https://api.notion.com/v1/oauth/authorize',zoom:'https://zoom.us/oauth/authorize',figma:'https://www.figma.com/oauth',canva:'https://www.canva.com/api/oauth/authorize',shopify:'https://shop.myshopify.com/admin/oauth/authorize'};
type Session={subjectId:string;accessToken:string};
type Ports={origin:string|null;session:()=>Session;registry:Pick<McpRegistry,'list'|'create'|'recordTest'|'toggle'|'invalidateConnectorEndpoint'>;probe:(server:IMcpServer)=>Promise<McpTestResult>;open:(url:string)=>Promise<void>;request?:typeof fetch};
export function parseBrokerConnectorRequest(raw:unknown):BrokerConnectorRequest{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('BROKER_INVALID_REQUEST');
 const v=raw as Record<string,unknown>;
 if(v.action==='status'&&Object.keys(v).length===1)return {action:'status'};
 if(v.action==='start'&&v.id==='asana'&&Object.keys(v).length===3&&v.acknowledgeAsanaMcpScope===true)return {action:'start',id:'asana',acknowledgeAsanaMcpScope:true};
  if((v.action==='start'||v.action==='verify'||v.action==='disconnect')&&Object.keys(v).length===2&&ids.includes(v.id as BrokerConnectorId))return {action:v.action,id:v.id as BrokerConnectorId};
 throw Error('BROKER_INVALID_REQUEST');
}
export function createBrokerConnectorService(p:Ports){
 let busy=false;
 const empty=():BrokerConnectorStatus[]=>ids.map((id):BrokerConnectorStatus=>({id,configured:false,connected:false,ready:false,expiresAt:null}));
 const endpoint=(id:BrokerConnectorId)=>p.origin+'/v1/oauth-mcp/'+id+'/mcp';
 async function run(input:BrokerConnectorRequest):Promise<BrokerConnectorResponse>{
  if(!p.origin)return {items:empty(),error:'BROKER_NOT_CONFIGURED'};
  if(busy)return {items:[],error:'BROKER_BUSY'};
  busy=true;
  try{
   const s=p.session();
   const assertOwner=()=>{if(p.session().subjectId!==s.subjectId)throw Error('BROKER_ACCOUNT_CHANGED');};
   const call=async(path:string,method='GET',payload?:unknown)=>{
    assertOwner();
    const u=new URL(p.origin+path);
    if(u.origin!==p.origin||u.protocol!=='https:'||u.username||u.password||u.hash||u.search)throw Error('BROKER_DESTINATION_DENIED');
    const res=await (p.request??fetch)(u,{method,headers:{authorization:'Bearer '+s.accessToken,...(payload===undefined?{}:{'content-type':'application/json'})},body:payload===undefined?undefined:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!res.ok){await res.body?.cancel();throw Error('BROKER_REQUEST_FAILED');}
    const reader=res.body?.getReader();if(!reader)throw Error('BROKER_INVALID_RESPONSE');const chunks:Uint8Array[]=[];let n=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>65536)throw Error('BROKER_RESPONSE_LIMIT');chunks.push(value);}}finally{await reader.cancel().catch(():undefined=>undefined);reader.releaseLock();}
    const raw=Buffer.concat(chunks).toString('utf8');if(raw.includes(s.accessToken)||raw.includes(JSON.stringify(s.accessToken).slice(1,-1)))throw Error('BROKER_CREDENTIAL_ECHO');
    assertOwner();return JSON.parse(raw);
   };
   const status=async():Promise<BrokerConnectorStatus[]>=>{
    const value=await call('/v1/oauth-mcp');if(!Array.isArray(value.items)||value.items.length>20)throw Error('BROKER_INVALID_RESPONSE');
    const servers=await p.registry.list();assertOwner();
    return ids.map(id=>{
     const row=value.items.find((v:unknown)=>v&&typeof v==='object'&&(v as {id?:unknown}).id===id);
     const connected=row?.connected===true;
     const ready=connected&&servers.some(server=>server.name==='connector-'+id&&server.transport.type!=='stdio'&&server.transport.url===endpoint(id)&&server.enabled&&server.last_test_status==='connected');
     return {id,configured:!!row,connected,ready,callbackReady:value.publicCallbackReady!==false,expiresAt:typeof row?.expiresAt==='string'&&Number.isFinite(Date.parse(row.expiresAt))?row.expiresAt:null};
    });
   };
   if(input.action==='status')return {items:await status()};
   const id=input.id,route='/v1/oauth-mcp/'+id;
       if(input.action==='start'){
     if(id==='asana'&&input.acknowledgeAsanaMcpScope!==true)throw Error('BROKER_ASANA_SCOPE_ACK_REQUIRED');
    const current=(await status()).find(v=>v.id===id);if(!current?.configured)throw Error('BROKER_NOT_CONFIGURED');
        if(current.connected)throw Error('BROKER_ALREADY_CONNECTED');
    if(id==='telegram'){
     const verified=await call(route+'/start','POST',{confirm:true});
     if(verified?.ok!==true||verified?.connected!==true||verified?.url!==undefined)throw Error('BROKER_VERIFY_FAILED');
     assertOwner();return {items:await status()};
    }
    if(current.callbackReady===false)throw Error('BROKER_PUBLIC_CALLBACK_PENDING');
    const result=await call(route+'/start','POST',{confirm:true,...(id==='asana'?{acknowledgeAsanaMcpScope:true}:{})});
    let u:URL;
     try{u=new URL(result.url);}catch{throw Error('BROKER_AUTHORIZATION_URL_DENIED');}
          const expected=new URL(authorize[id]);
    const redirect=u.searchParams.get('redirect_uri');
    const expectedRedirect=id==='hubspot-mcp'?'https://omni-mcp.xyz/oauth/callback/hubspot':(p.origin==='https://127.0.0.1:18443'?'https://omni-mcp.xyz':p.origin)+'/v1/oauth-mcp/callback';
    // Shopify authorize hosts are per-shop; the broker vault owns the shop
    // value, so pin the anchored myshopify.com pattern + fixed path here
    // and let the broker re-validate shop + HMAC at the callback.
    const authorizePinned=id==='shopify'?(/^https:\/\/[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/.test(u.origin)&&u.pathname==='/admin/oauth/authorize'):(u.origin===expected.origin&&u.pathname===expected.pathname);
    if(!authorizePinned||u.username||u.password||u.hash||redirect!==expectedRedirect||!(/^[A-Za-z0-9_-]{43}$/.test(u.searchParams.get('state')??''))||u.searchParams.get('response_type')!=='code'||(id==='hubspot-mcp'&&u.searchParams.get('code_challenge_method')!=='S256'))throw Error('BROKER_AUTHORIZATION_URL_DENIED');
    assertOwner();
     try{await p.open(u.href);}catch{throw Error('BROKER_BROWSER_OPEN_FAILED');}
     assertOwner();
    return {items:await status()};
   }
   if(input.action==='disconnect'){
    await p.registry.invalidateConnectorEndpoint(endpoint(id));assertOwner();
    await call(route,'DELETE');return {items:await status()};
   }
   const current=(await status()).find(v=>v.id===id);if(!current?.connected)throw Error('BROKER_AUTHORIZATION_PENDING');
   const name='connector-'+id, url=endpoint(id);
   if(brokerProviderForEndpoint(name,url,p.origin)!==id)throw Error('BROKER_DESTINATION_DENIED');
   const matches=(await p.registry.list()).filter(v=>v.name===name);
   assertOwner();
   if(matches.length>1||matches.some(v=>v.builtin||v.extension||v.transport.type==='stdio'||v.transport.url!==url||Object.keys(v.transport.headers??{}).length))throw Error('BROKER_REGISTRY_CONFLICT');
   let server=matches[0];
   if(!server)server=await p.registry.create({name,description:labels[id],enabled:false,transport:{type:'http',url},original_json:JSON.stringify({mcpServers:{[name]:{type:'http',url}}})});
   assertOwner();
   const result=await p.probe(server);assertOwner();
   const tools=(result.tools??[]).filter(t=>isBrokerReadTool(name,url,t.name));
   const success=result.success&&tools.length>0;
   const saved=await p.registry.recordTest(server.id,{success,tools,error:success?undefined:'BROKER_TOOL_DISCOVERY_FAILED'},server.transport,server.updated_at);
   assertOwner();
   if(!success)throw Error('BROKER_TOOL_DISCOVERY_FAILED');
   if(!saved.enabled)await p.registry.toggle(saved.id);
   return {items:await status()};
  }catch(e){const code=e instanceof Error&&/^BROKER_[A-Z_]+$/.test(e.message)?e.message:'BROKER_UNAVAILABLE';return {items:[],error:code};}
  finally{busy=false;}
 }
 return {run};
}
