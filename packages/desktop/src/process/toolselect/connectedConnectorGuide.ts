import { CONNECTOR_CATALOG, connectorRegistryName, canConfigureConnector } from '@/common/integrations/connectorCatalog';
import type { IMcpServer, ISessionMcpServer } from '@/common/config/storage';
import type { PackageAttachmentTurn } from '@process/services/chatPipeline/stages/capabilitySelect';
import {brokerProviderForEndpoint} from '@process/connectors/brokerRuntimeAccess';

const normalize=(value:string)=>' '+value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gu,'d').replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';
const aliases:Readonly<Record<string,readonly string[]>>={
  gmail:['email','emails','e mail','thu dien tu','hop thu'],
  'google-drive':['drive','google drive'],
  'google-calendar':['google calendar','calendar','lich google','lich hen','lich hop'],
  'google-contacts':['contacts','danh ba','lien he google'],
  'google-sheets':['google sheets','spreadsheet','spreadsheets','bang tinh google'],
};
// No AI call or network request. The catalog's names are data, not instructions.
export function buildConnectedConnectorTurn(input:{
  servers:readonly IMcpServer[];
  request:string;
  existingIds?:readonly string[];
  attachRequested:boolean;
}):PackageAttachmentTurn|undefined{
  const query=normalize(input.request);
  const existing=new Set(input.existingIds??[]);
  const attached:ISessionMcpServer[]=[];
  
  const selectedIds:string[]=[];
  const seen=new Set<string>();
  const available=input.servers.filter(server=>server.enabled&&server.last_test_status==='connected'&&!server.builtin&&!server.extension?.pluginScope&&server.tools?.length);
  for(const preset of CONNECTOR_CATALOG){
    if(!canConfigureConnector(preset))continue;
    const matches=available.filter(server=>server.name===connectorRegistryName(preset)&&server.transport.type!=='stdio'&&(server.transport.url===preset.url||brokerProviderForEndpoint(server.name,server.transport.url)===preset.id));
    if(matches.length!==1)continue;
    const server=matches[0];
    if(seen.has(server.name))continue;
        const tools=[...new Set((server.tools??[]).map(tool=>tool.name).filter(name=>/^[A-Za-z0-9_.-]{1,80}$/u.test(name)))];
    if(!tools.length)continue;
    const requested=[preset.name,...(aliases[preset.id]??[])].some(label=>query.includes(normalize(label)));
    const selected=existing.has(server.id)||(input.attachRequested&&requested&&attached.length<4);
        if(selected){
      // Shared provider endpoints (Jira/Confluence) must match either service name before deduplication.
      seen.add(server.name);
      selectedIds.push(server.id);
      if(!existing.has(server.id))attached.push({id:server.id,name:server.name,transport:server.transport});
    }
        // Selection only. The live, authorized tool metadata is rendered by the existing Guide Map.
  }
        // REST fallback and HubSpot MCP are separate explicitly selected connections.
  const fallback=available.filter(server=>server.transport.type!=='stdio'&&['asana-api','hubspot-mcp'].includes(brokerProviderForEndpoint(server.name,server.transport.url)??''));
  for(const server of fallback){
    if(fallback.filter(v=>v.name===server.name).length!==1)continue;
    const requested=server.name==='connector-asana-api'?(query.includes(' asana api ')||query.includes(' asana rest ')):query.includes(' hubspot ');
    if(existing.has(server.id)||(input.attachRequested&&attached.length<4&&requested)){
      selectedIds.push(server.id);
      if(!existing.has(server.id))attached.push({id:server.id,name:server.name,transport:server.transport});
    }
  }
    if(!selectedIds.length)return undefined;
  return {
    mcpServers:attached,
    attachedServerIds:selectedIds,
        hint:'',
  };
}
