// Main-owned broker transport. The account credential never enters registry, renderer or CLI schemas.
import {packagedCloudServiceOrigin} from '@/common/config/cloudUpdateBuildConfig';
const reads={
 'hubspot-mcp':['get_user_details'],
 asana:['get_me','get_projects','get_tasks','get_my_tasks','get_project','get_task'],
 'asana-api':['get_me','get_task','list_projects','list_tasks'],
   slack:['auth_test','list_channels','read_channel_history'],
 discord:['get_me','list_guilds','get_guild_member','list_connections'],
  trello:['get_me','list_boards','list_lists','list_cards','list_workspaces'],
  telegram:['get_me','get_chat','get_chat_member_count','get_chat_administrators'],
  outlook:['get_me','list_messages'],
 onedrive:['get_me','list_drive_items','get_drive_item'],
 dropbox:['get_me','list_folder'],
  notion:['search_pages','get_page','list_blocks'],
 zoom:['get_me','list_meetings','get_meeting'],
 figma:['get_me','get_file_metadata'],
  canva:['get_me','list_designs','list_folder_items'],
 shopify:['get_shop','list_products','get_product'],
} as const;
type Provider=keyof typeof reads;
type Session={subjectId:string;accessToken:string};
type Ports={origin:string|null;session:()=>Session;request?:typeof fetch};
let ports:Ports|undefined;
export function configureBrokerRuntimeAccess(value:Ports|undefined){ports=value;}
export function brokerProviderForEndpoint(name:string,endpoint:string,origin=ports?.origin??packagedCloudServiceOrigin()):Provider|undefined{
 if(!origin)return undefined;
 let u:URL;
 try{u=new URL(endpoint);}catch{return undefined;}
 if(u.origin!==origin||u.protocol!=='https:'||u.username||u.password||u.hash||u.search)return undefined;
 const p=/^\/v1\/oauth-mcp\/(asana|asana-api|slack|hubspot-mcp|discord|trello|telegram|outlook|onedrive|dropbox|notion|zoom|figma|canva|shopify)\/mcp$/.exec(u.pathname)?.[1] as Provider|undefined;
 return p&&name==='connector-'+p?p:undefined;
}
export function isBrokerReadTool(name:string,endpoint:string,tool:string):boolean{
 const provider=brokerProviderForEndpoint(name,endpoint);
 return !!provider&&(reads[provider] as readonly string[]).includes(tool);
}
export function createBrokerRuntimeFetch(value:Ports,name:string,endpoint:string){
 if(!brokerProviderForEndpoint(name,endpoint,value.origin))throw Error('BROKER_DESTINATION_DENIED');
 return async(destination:string|URL,init?:RequestInit):Promise<Response>=>{
  if(new URL(destination).href!==new URL(endpoint).href)throw Error('BROKER_DESTINATION_CHANGED');
  const session=value.session(),headers=new Headers(init?.headers);
  if(headers.has('authorization'))throw Error('BROKER_EXTERNAL_AUTH_DENIED');
  headers.set('authorization','Bearer '+session.accessToken);
  const request=value.request??fetch;
  const response=await request(endpoint,{...init,headers,redirect:'error',signal:AbortSignal.any([AbortSignal.timeout(30000),...(init?.signal?[init.signal]:[])])});
  if(value.session().subjectId!==session.subjectId){await response.body?.cancel();throw Error('BROKER_ACCOUNT_CHANGED');}
  // The facade only returns bounded sanitized JSON; never let an echoed session reach a tool or renderer.
  if(response.body&&response.headers.get('content-type')?.includes('application/json')){
   const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
   try{while(true){const {done,value:chunk}=await reader.read();if(done)break;size+=chunk.byteLength;if(size>262144)throw Error('BROKER_RESPONSE_LIMIT');chunks.push(chunk);}}
   finally{await reader.cancel().catch(():undefined=>undefined);reader.releaseLock();}
   const raw=Buffer.concat(chunks).toString('utf8');
   if(raw.includes(session.accessToken)||raw.includes(JSON.stringify(session.accessToken).slice(1,-1)))throw Error('BROKER_CREDENTIAL_ECHO');
   if(value.session().subjectId!==session.subjectId)throw Error('BROKER_ACCOUNT_CHANGED');
   const safeHeaders=new Headers({'content-type':'application/json'});
   return new Response(raw,{status:response.status,headers:safeHeaders});
  }
  if(response.status===202||response.status===204){await response.body?.cancel();return new Response(null,{status:response.status});}
  await response.body?.cancel();
  return new Response(null,{status:response.status>=400?response.status:502});
 };
}
export function brokerRuntimeFetch(name:string,endpoint:string){
 if(!ports||!brokerProviderForEndpoint(name,endpoint,ports.origin))return undefined;
 return createBrokerRuntimeFetch(ports,name,endpoint);
}
