import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createOmniGatewayState } from '@/process/omni-gateway/omniGatewayState';
import { OMNI_CAPABILITY_GROUPS, registerOmniCapabilityTools, type OmniCapabilityBridge } from '@/process/omni-gateway/omniCapabilityTools';

describe('Omni capability gateway', () => {
  it('requests full Desktop permission through the MCP client, not tool input', async () => {
    const state = createOmniGatewayState({now:Date.now,newId:()=> 's',sessionTtlMs:60000});
    state.issueSession({rootPath:'C:/workspace',allowDangerous:false});
    const bridge: OmniCapabilityBridge = {list:async()=>[],close:async()=>{},call:async(_session,_group,_tool,_input,_active,_signal,access)=>{
      try {
        const decision = await access?.requestFullDesktopConsent?.();
        return {content:[{type:'text',text:decision??'deny'}]};
      } catch {return {isError:true,content:[{type:'text',text:'DESKTOP_CHAT_APPROVAL_UNAVAILABLE'}]};}
    }};
    const server = new McpServer({name:'test',version:'1.0.0'});
    registerOmniCapabilityTools(server,{state,bridge,authenticated:()=>true,oauthClientId:'fixture-oauth',getToolPermission:()=>true});
    const [ct,st]=InMemoryTransport.createLinkedPair();
    const client=new Client({name:'chat-fixture',version:'1.0.0'},{capabilities:{elicitation:{form:{}}}});
    let accept=true;
    const ask=vi.fn(async()=>accept?{action:'accept' as const,content:{decision:'always'}}:{action:'decline' as const});
    client.setRequestHandler(ElicitRequestSchema,ask);
    await Promise.all([server.connect(st),client.connect(ct)]);
    try{
      const invoke=()=>client.callTool({name:'omni_capability_call',arguments:{sessionId:'s',group:'desktop',tool:'desktop_session_start',input:{scope:'full_desktop',decision:'always'}}});
      expect((await invoke()).content).toEqual([{type:'text',text:'always'}]);
      expect(ask).toHaveBeenCalledTimes(1);
      accept=false;
      expect((await invoke()).content).toEqual([{type:'text',text:'deny'}]);
      expect(ask).toHaveBeenCalledTimes(2);
    }finally{await client.close();await server.close();}
  });
  it('discovers all capability groups, forwards live schemas and preserves image responses', async () => {
    const state = createOmniGatewayState({ now: Date.now, newId: () => 'session-1', sessionTtlMs: 60000 });
    state.issueSession({ rootPath: 'C:/workspace', allowDangerous: false });
    const permission: Record<string, boolean> = {};
    let authenticated = true;
    const list = vi.fn<OmniCapabilityBridge['list']>(async () => [{
      name: 'desktop_screenshot', inputSchema: { type: 'object', properties: {} },
    }]);
    const call = vi.fn<OmniCapabilityBridge['call']>(async (session, group, tool, input, active) => {
      expect(session.rootPath).toBe('C:/workspace');
      expect(group).toBe('desktop');
      expect(tool).toBe('desktop_screenshot');
      expect(input).toEqual({});
      expect(active()).toBe(true);
      return { content: [{ type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' }] };
    });
    const bridge: OmniCapabilityBridge = { list, call, close: async () => undefined };
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    registerOmniCapabilityTools(server, { state, bridge, authenticated: () => authenticated, getToolPermission: name => permission[name] });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      const invoke = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
      const groups = await invoke('omni_capability_groups', { sessionId: 'session-1' });
      expect(JSON.stringify(groups)).toContain('desktop');
      expect(Object.keys(OMNI_CAPABILITY_GROUPS)).toHaveLength(13);
      const discovery = await invoke('omni_capability_tools', { sessionId: 'session-1', group: 'desktop' });
      expect(JSON.stringify(discovery)).toContain('desktop_screenshot');
      const action = { sessionId: 'session-1', group: 'desktop', tool: 'desktop_screenshot', input: {} };
      expect((await invoke('omni_capability_call', { ...action, sessionId: 'unknown' })).isError).toBe(true);
      authenticated = false;
      expect((await invoke('omni_capability_call', action)).isError).toBe(true);
      authenticated = true;
      permission['capability:desktop'] = false;
      expect((await invoke('omni_capability_call', action)).isError).toBe(true);
      delete permission['capability:desktop'];
      permission.desktop_screenshot = false;
      expect((await invoke('omni_capability_call', action)).isError).toBe(true);
      expect(JSON.stringify(await invoke('omni_capability_tools', { sessionId: 'session-1', group: 'desktop' }))).not.toContain('desktop_screenshot');
      delete permission.desktop_screenshot;
      expect(call).not.toHaveBeenCalled();
      const image = await invoke('omni_capability_call', action);
      expect(image.content).toEqual([{ type: 'image', mimeType: 'image/png', data: 'aW1hZ2U=' }]);
            expect(call).toHaveBeenCalledTimes(1);
      call.mockRejectedValueOnce(new Error('CAPABILITY_APPROVAL_UNAVAILABLE'));
      expect(JSON.stringify(await invoke('omni_capability_call', action))).toContain('CAPABILITY_APPROVAL_UNAVAILABLE');
      call.mockRejectedValueOnce(new Error('private diagnostic details'));
      const hiddenFailure = JSON.stringify(await invoke('omni_capability_call', action));
      expect(hiddenFailure).toContain('CAPABILITY_CALL_FAILED');
      expect(hiddenFailure).not.toContain('private diagnostic details');
      call.mockImplementationOnce(async (_session, _group, _tool, _input, active) => {
        permission.desktop_screenshot = false;
        expect(active()).toBe(false);
        return { content: [{ type: 'text', text: 'private' }] };
      });
      const revoked = await invoke('omni_capability_call', action);
      expect(revoked.isError).toBe(true);
      expect(JSON.stringify(revoked)).not.toContain('private');
    } finally { await client.close(); await server.close(); }
  });

    it('cannot route dedicated cleanup through the generic capability bridge', async () => {
    const state = createOmniGatewayState({ now: Date.now, newId: () => 's', sessionTtlMs: 60000 });
    state.issueSession({ rootPath: 'C:/workspace', allowDangerous: true });
    const original = { name: 'system_manager', inputSchema: { type: 'object' as const, properties: {
      operation: { enum: ['status', 'cleanup_managed', 'cleanup_project_builds', 'storage_clean_temp'] },
    } } };
    const bridge: OmniCapabilityBridge = {
      list: vi.fn(async () => [original, { name: 'storage_cleanup', inputSchema: { type: 'object' } }]),
      call: vi.fn(async () => ({ content: [{ type: 'text', text: 'ok' }] })),
      close: async () => undefined,
    };
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    registerOmniCapabilityTools(server, { state, bridge, authenticated: () => true, getToolPermission: () => true });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      const discovery = await client.callTool({ name: 'omni_capability_tools', arguments: { sessionId: 's', group: 'desktop' } });
      const output = JSON.stringify(discovery);
      expect(output).toContain('system_manager');
      expect(output).toContain('status');
      expect(output).not.toContain('cleanup_managed');
      expect(output).not.toContain('storage_cleanup');
      expect(original.inputSchema.properties.operation.enum).toHaveLength(4);
      for (const [tool, input] of [
        ['storage_cleanup', { scope: 'managed-cache' }],
        ['omni_storage_cleanup', { scope: 'old-temp' }],
        ...['cleanup_managed', 'cleanup_project_builds', 'storage_clean_temp'].map(operation => ['system_manager', { operation }]),
      ]) {
        const denied = await client.callTool({ name: 'omni_capability_call', arguments: { sessionId: 's', group: 'desktop', tool, input } });
        expect(denied.isError).toBe(true);
      }
      expect(bridge.call).not.toHaveBeenCalled();
            const misplacedPackage = await client.callTool({ name: 'omni_capability_call', arguments: { sessionId: 's', group: 'workspace', tool: 'tomny_package_cli', input: {} } });
      expect(misplacedPackage.isError).toBe(true);
      const misplacedSelector = await client.callTool({ name: 'omni_capability_call', arguments: { sessionId: 's', group: 'selector', tool: 'plugin', input: {} } });
      expect(misplacedSelector.isError).toBe(true);
      expect(bridge.call).not.toHaveBeenCalled();
      const status = await client.callTool({ name: 'omni_capability_call', arguments: { sessionId: 's', group: 'desktop', tool: 'system_manager', input: { operation: 'status' } } });
      expect(status.isError).not.toBe(true);
      expect(bridge.call).toHaveBeenCalledOnce();
    } finally { await client.close(); await server.close(); }
  });

    it('routes approved package schema and execution calls through the authenticated bridge only', async () => {
    const state = createOmniGatewayState({ now: Date.now, newId: () => 's', sessionTtlMs: 60000 });
    state.issueSession({ rootPath: 'C:/workspace', allowDangerous: false });
    let authenticated = true;
    const permissions: Record<string, boolean> = {};
    const call = vi.fn<NonNullable<OmniCapabilityBridge['callPackageTool']>>(async (_session, _registryId, _tool, _input, active, _signal, _permission, operation) => {
      expect(active()).toBe(true);
      return { content: [{ type: 'text', text: operation ?? 'call' }] };
    });
    const bridge: OmniCapabilityBridge = { list: async () => [], call: async () => ({ content: [] }), callPackageTool: call, close: async () => undefined };
    const server = new McpServer({ name: 'test', version: '1.0.0' });
    registerOmniCapabilityTools(server, { state, bridge, authenticated: () => authenticated, getToolPermission: name => permissions[name] });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try {
      const args = { sessionId: 's', registryId: 'pkgconn:docs:main', tool: 'search', input: {} };
      const invoke = (overrides: Record<string, unknown> = {}) => client.callTool({ name: 'omni_package_tool_call', arguments: { ...args, ...overrides } });
      expect((await invoke({ sessionId: 'invalid' })).isError).toBe(true);
      authenticated = false;
      expect((await invoke()).isError).toBe(true);
      authenticated = true;
      permissions['capability:packages'] = false;
      expect((await invoke()).isError).toBe(true);
      expect(call).not.toHaveBeenCalled();
      delete permissions['capability:packages'];
      expect((await invoke({ operation: 'describe' })).content).toEqual([{ type: 'text', text: 'describe' }]);
      expect((await invoke()).content).toEqual([{ type: 'text', text: 'call' }]);
      permissions.omni_package_tool_call = false;
      expect((await invoke()).isError).toBe(true);
      expect(call).toHaveBeenCalledTimes(2);
    } finally { await client.close(); await server.close(); }
  });

  it('does not advertise Main-only tools from a standalone rescue gateway', async () => {
    const server = new McpServer({ name: 'rescue', version: '1.0.0' });
    const state = createOmniGatewayState({ now: Date.now, newId: () => 's', sessionTtlMs: 60000 });
    registerOmniCapabilityTools(server, { state, authenticated: () => true, getToolPermission: () => undefined });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);
    try { expect(client.getServerCapabilities()?.tools).toBeUndefined(); }
    finally { await client.close(); await server.close(); }
  });
});
