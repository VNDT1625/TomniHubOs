import {describe,it,expect} from 'vitest';
import {createConnectorToolIndex} from '@process/connectors/toolIndex';
import {createConnectorToolGate} from '@process/connectors/gate';
import {createToolAnnotationCache} from '@process/connectors/toolClass';
// Negative fixture only, never a real OAuth or data read.
const cases=[
 ['AS-01','asana','get_projects'],
 ['AS-02','asana','get_tasks'],
 ['AS-03','asana-api','list_tasks'],
 ['SL-01','slack','list_channels'],
 ['SL-02','slack','read_channel_history'],
 ['G-01','gmail','search_threads'],
 ['G-02','google-drive','search_files'],
 ['G-03','google-calendar','list_events'],
 ['G-04','google-contacts','search_contacts'],
 ['G-05','google-sheets','get_values'],
] as const;
describe('acceptance negative preflight — missing or unverified connector is denied',()=>{
 for(const [id,provider,tool] of cases)it(id+' — refuses without an enabled, verified connection',async()=>{
  const name='connector-'+provider,qualified='mcp__'+name+'__'+tool;
  for(const catalog of [[],[{id:'fixture',name,enabled:false,last_test_status:'connected',tools:[{name:tool}]}],[{id:'fixture',name,enabled:true,last_test_status:'failed',tools:[{name:tool}]}]]){
   const gate=createConnectorToolGate(createConnectorToolIndex({catalogServers:async()=>catalog,enabledMcp:async()=>[],annotations:createToolAnnotationCache()}));
   expect(await gate.evaluate({requestId:id,tool:qualified,input:{}})).toMatchObject({action:'deny',reason:'CONNECTOR_NOT_ENABLED_OR_TOOL_NOT_VERIFIED'});
  }
 });
});
