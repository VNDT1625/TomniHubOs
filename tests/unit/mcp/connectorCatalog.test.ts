import {describe,expect,it} from 'vitest';
import {CONNECTOR_CATALOG,CONNECTOR_CATEGORIES,CONNECTOR_PRIORITY,connectorPriority,REMOTE_CONNECTOR_PRESETS,connectorRegistryName,isRemoteConnectorPreset} from '@/common/integrations/connectorCatalog';

describe('connector directory',()=>{
  it('contains exactly the 50 agreed service identities in six groups',()=>{
    expect(CONNECTOR_CATALOG).toHaveLength(55);
    expect(new Set(CONNECTOR_CATALOG.map(p=>p.id)).size).toBe(50);
    expect(CONNECTOR_CATEGORIES.map(category=>CONNECTOR_CATALOG.filter(p=>p.category===category).length)).toEqual([10,12,9,6,12,6]);
    expect(CONNECTOR_CATALOG.filter(p=>p.setup==='blender').map(p=>p.id)).toEqual(['blender']);
  });
    it('keeps the product priority complete and separate from authorization capability',()=>{
    expect(CONNECTOR_PRIORITY.every(id=>CONNECTOR_CATALOG.some(p=>p.id===id))).toBe(true);
    expect(CONNECTOR_PRIORITY.map(connectorPriority)).toEqual(CONNECTOR_PRIORITY.map((_,i)=>i));
    expect(connectorPriority('github')).toBe(CONNECTOR_PRIORITY.length);
  });
  it('offers only documented credential-free HTTPS endpoints and shares Atlassian registry identity',()=>{
    expect(REMOTE_CONNECTOR_PRESETS).toHaveLength(17);
    expect(new Set(REMOTE_CONNECTOR_PRESETS.map(connectorRegistryName)).size).toBe(16);
    for(const preset of CONNECTOR_CATALOG){
      expect(new URL(preset.documentation).protocol).toBe('https:');
      if(preset.url){
        const address=new URL(preset.url);
        expect(address.protocol).toBe('https:');
        expect(address.username+address.password+address.hash).toBe('');
        for(const key of address.searchParams.keys())expect(['read_only','oauth']).toContain(key);
      }
    }
    const jira=CONNECTOR_CATALOG.find(p=>p.id==='jira')!;
    const confluence=CONNECTOR_CATALOG.find(p=>p.id==='confluence')!;
    expect(connectorRegistryName(jira)).toBe(connectorRegistryName(confluence));
    expect(jira.url).toBe(confluence.url);
    expect(CONNECTOR_CATALOG.find(p=>p.id==='supabase')?.url).toContain('read_only=true');
  });
  it('does not treat provider approval, registered OAuth or local packages as ready',()=>{
    for(const preset of CONNECTOR_CATALOG.filter(p=>p.setup!=='remote')){
      expect(isRemoteConnectorPreset(preset)).toBe(false);
    }
    expect(CONNECTOR_CATALOG.find(p=>p.id==='figma')?.setup).toBe('approved-client');
    expect(CONNECTOR_CATALOG.find(p=>p.id==='gmail')?.setup).toBe('registered-oauth');
    expect(CONNECTOR_CATALOG.find(p=>p.id==='unity')?.setup).toBe('signed-package');
  });
});
