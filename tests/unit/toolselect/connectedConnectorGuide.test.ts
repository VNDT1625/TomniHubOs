import {describe,it,expect} from 'vitest';
import {buildConnectedConnectorTurn} from '@process/toolselect/connectedConnectorGuide';
import type {IMcpServer} from '@/common/config/storage';
const gmail={id:'gmail-id',name:'connector-gmail',enabled:true,last_test_status:'connected',transport:{type:'http',url:'https://gmailmcp.googleapis.com/mcp/v1'},tools:['search_threads','get_thread','get_message','send_message','list_labels','list_drafts'].map(name=>({name,description:'long description should not be included'}))} as IMcpServer;
const drive={...gmail,id:'drive-id',name:'connector-google-drive',transport:{type:'http',url:'https://drivemcp.googleapis.com/mcp/v1'},tools:[{name:'search_files'},{name:'read_file_content'}]} as IMcpServer;
describe('connected connector selection without a separate guide',()=>{
  it('selects Gmail for a Vietnamese email request before the first model call, without selecting unrelated Drive',()=>{
    const result=buildConnectedConnectorTurn({servers:[gmail,drive],request:'đọc email gần nhất',attachRequested:true})!;
    expect(result.attachedServerIds).toEqual(['gmail-id']);
    expect(result.mcpServers.map(s=>s.name)).toEqual(['connector-gmail']);
        expect(result.hint).toBe('');
  });
  it('keeps an attached connector, does not duplicate it, and does not attach merely for unrelated chat',()=>{
    const result=buildConnectedConnectorTurn({servers:[gmail,drive],request:'xin chào',existingIds:['gmail-id'],attachRequested:true})!;
    expect(result.mcpServers).toEqual([]);
    expect(result.attachedServerIds).toEqual(['gmail-id']);
    expect(buildConnectedConnectorTurn({servers:[gmail],request:'xin chào',attachRequested:true})).toBeUndefined();
  });
  it('excludes disabled, unverified, wrong endpoint and ambiguous presets, and respects custom toolsets',()=>{
    expect(buildConnectedConnectorTurn({servers:[{...gmail,enabled:false}],request:'Gmail',attachRequested:true})).toBeUndefined();
    expect(buildConnectedConnectorTurn({servers:[{...gmail,last_test_status:'failed'}],request:'Gmail',attachRequested:true})).toBeUndefined();
    expect(buildConnectedConnectorTurn({servers:[{...gmail,transport:{type:'http',url:'https://example.org'}}],request:'Gmail',attachRequested:true})).toBeUndefined();
    expect(buildConnectedConnectorTurn({servers:[gmail,{...gmail,id:'duplicate'}],request:'Gmail',attachRequested:true})).toBeUndefined();
    expect(buildConnectedConnectorTurn({servers:[gmail],request:'Gmail',attachRequested:false})).toBeUndefined();
  });
});
