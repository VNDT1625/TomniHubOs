import {describe,it,expect} from 'vitest';
import {CONNECTOR_CATALOG,canConfigureConnector,connectorRegistryName} from '@/common/integrations/connectorCatalog';
import {buildConnectedConnectorTurn} from '@process/toolselect/connectedConnectorGuide';
import {renderComposedToolGuide} from '@process/toolselect/builtinToolCatalog';
import {createConnectorToolIndex} from '@process/connectors/toolIndex';
import {createToolAnnotationCache} from '@process/connectors/toolClass';
import {createConnectorToolGate} from '@process/connectors/gate';
import type {IMcpServer} from '@/common/config/storage';

// Synthetic metadata only: these fixtures are not provider discovery or account tests.
describe('all catalog identities: shared connector boundary',()=>{
  it('accounts for all 50 identities without treating catalog entries as connected',()=>{
    expect(CONNECTOR_CATALOG).toHaveLength(55);
         expect(new Set(CONNECTOR_CATALOG.map(p=>p.id)).size).toBe(50);
    expect(CONNECTOR_CATALOG.filter(canConfigureConnector)).toHaveLength(29);
    expect(CONNECTOR_CATALOG.filter(p=>!canConfigureConnector(p))).toHaveLength(26);
  });
  for(const preset of CONNECTOR_CATALOG){
    it(preset.id+' — no unverified auto-attachment; full authorized guide after supported setup',async()=>{
      const name=connectorRegistryName(preset), id='fixture-'+preset.id;
      const url=preset.url??'https://fixture.invalid/mcp';
      const tools=Array.from({length:7},(_,i)=>({name:'fixture_'+i,description:'Fixture operation '+i}));
      const server={id,name,enabled:true,last_test_status:'connected',transport:{type:'http',url},tools} as IMcpServer;
      const select=(candidate:IMcpServer)=>buildConnectedConnectorTurn({servers:[candidate],request:preset.name,attachRequested:true});
      expect(select({...server,enabled:false})).toBeUndefined();
      expect(select({...server,last_test_status:'failed'})).toBeUndefined();
      if(!canConfigureConnector(preset)){
        expect(select(server)).toBeUndefined();
        return;
      }
      expect(select(server)?.attachedServerIds).toEqual([id]);
      expect(select(server)?.hint).toBe('');
      const guide=renderComposedToolGuide({mode:'surface',patterns:['mcp__'+name+'__*']},[{name,registryId:id,url,toolGuide:tools}]);
      for(const tool of tools)expect(guide).toContain('mcp__'+name+'__'+tool.name);
      expect(guide).not.toContain('inputSchema');
      expect(renderComposedToolGuide({mode:'surface',patterns:[]},[{name,registryId:id,url,toolGuide:tools}])).toBe('');
      let enabled=true;
      const index=createConnectorToolIndex({catalogServers:async()=>[{...server,enabled}],enabledMcp:async()=>[],annotations:createToolAnnotationCache()});
      const gate=createConnectorToolGate(index);
      const tool='mcp__'+name+'__fixture_6';
      expect((await index.resolve(tool))?.available).toBe(true);
      expect((await gate.evaluate({requestId:'fixture',tool,input:{}})).action).toBe('ask');
      enabled=false;
      expect((await gate.evaluate({requestId:'fixture',tool,input:{}})).action).toBe('deny');
    });
  }
});
