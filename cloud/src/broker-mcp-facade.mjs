// Stateless read-only MCP facade over the existing authenticated OAuth broker.
// Account identity must be verified by the server before dispatch. No agent-supplied owner or URL.
import {oauthMcpRoute} from './oauth-mcp.mjs';
const approved=new Set(['asana','asana-api','slack','hubspot-mcp','google-cloud','microsoft-enterprise','box','discord','trello','telegram','outlook','onedrive','dropbox','notion','zoom','figma','canva','shopify']);
const names={'hubspot-mcp':new Set(['get_user_details']),asana:new Set(['get_me','get_projects','get_tasks','get_my_tasks','get_project','get_task']),'asana-api':new Set(['get_me','get_task','list_projects','list_tasks']),slack:new Set(['auth_test','list_channels','read_channel_history']),discord:new Set(['get_me','list_guilds','get_guild_member','list_connections']),trello:new Set(['get_me','list_boards','list_lists','list_cards','list_workspaces']),telegram:new Set(['get_me','get_chat','get_chat_member_count','get_chat_administrators']),outlook:new Set(['get_me','list_messages']),onedrive:new Set(['get_me','list_drive_items','get_drive_item']),dropbox:new Set(['get_me','list_folder']),notion:new Set(['search_pages','get_page','list_blocks']),zoom:new Set(['get_me','list_meetings','get_meeting']),figma:new Set(['get_me','get_file_metadata']),canva:new Set(['get_me','list_designs','list_folder_items']),shopify:new Set(['get_shop','list_products','get_product']),'google-cloud':new Set(['search_projects','get_project']),'microsoft-enterprise':new Set(['search_sites','get_site','list_joined_teams','list_channels']),box:new Set(['list_root_items','get_file_metadata','get_folder_metadata'])};
export function brokerMcpProvider(path){
 const m=/^\/v1\/oauth-mcp\/(asana|asana-api|slack|hubspot-mcp|google-cloud|microsoft-enterprise|box|discord|trello|telegram|outlook|onedrive|dropbox|notion|zoom|figma|canva|shopify)\/mcp$/.exec(path);
 return m?.[1];
}
export async function brokerMcpFacade({path,method,owner,cfg,db,transaction,req,res,body,send,request=fetch}){
 const provider=brokerMcpProvider(path);if(!provider)return false;
 if(!approved.has(provider)||!owner||!cfg?.providers.has(provider)){send(res,503,{error:'Broker MCP unavailable'});return true;}
 if(method!=='POST'){send(res,405,{error:'Stateless MCP accepts POST only'});return true;}
 const msg=await body(req);
 const id=msg.id,reply=(result)=>send(res,200,{jsonrpc:'2.0',id,result}),error=(code,message)=>send(res,200,{jsonrpc:'2.0',id:id??null,error:{code,message}});
 if(msg.jsonrpc!=='2.0'||typeof msg.method!=='string'){error(-32600,'Invalid request');return true;}
 if(msg.method==='notifications/initialized'&&id===undefined){res.writeHead(202,{'cache-control':'no-store'});res.end();return true;}
 if(typeof id!=='string'&&typeof id!=='number'){error(-32600,'Request ID required');return true;}
 if(msg.method==='initialize'){const requested=msg.params?.protocolVersion;reply({protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(requested)?requested:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'tomny-broker-'+provider,version:'0.1.0'}});return true;}
 if(msg.method==='ping'){reply({});return true;}
 if(!['tools/list','tools/call'].includes(msg.method)){error(-32601,'Method not found');return true;}
 const calling=msg.method==='tools/call',params=msg.params??{};
 if(calling&&(!names[provider].has(params.name)||!params.arguments||typeof params.arguments!=='object'||Array.isArray(params.arguments)||JSON.stringify(params.arguments).length>10000)){error(-32602,'Read tool not allowed');return true;}
 try{
  let result;
  await oauthMcpRoute({path:'/v1/oauth-mcp/'+provider+(calling?'/call':'/tools'),method:calling?'POST':'GET',owner,db,req,res,transaction,cfg,request,
   body:async()=>({name:params.name,arguments:params.arguments,confirm:true}),
   send:(_res,status,value)=>{if(status!==200)throw Error('Broker unavailable');result=value;}});
  if(!calling){if(!Array.isArray(result?.tools))throw Error('Invalid broker tool list');reply({tools:result.tools.filter(t=>names[provider].has(t.name))});}
  else if(result?.isError||!Array.isArray(result?.content))reply({isError:true,content:[{type:'text',text:'BROKER_TOOL_FAILED'}]});
  else reply(result);
 }catch(e){error(-32000,e?.status===429?'BROKER_RATE_LIMITED':'BROKER_TOOL_UNAVAILABLE');}
 return true;
}
