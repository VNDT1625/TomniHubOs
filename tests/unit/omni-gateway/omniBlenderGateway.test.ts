import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createOmniGatewayState } from '@/process/omni-gateway/omniGatewayState';
import { registerOmniBlenderTools, type OmniBlenderBridge } from '@/process/omni-gateway/omniBlenderTools';

const createPair = async (bridge?: OmniBlenderBridge, permissions?: Record<string, boolean>) => {
  const state = createOmniGatewayState({ now: () => Date.now(), newId: () => 's-123', sessionTtlMs: 60000 });
  state.issueSession({ rootPath: 'C:/workspace', allowDangerous: false });
  const server = new McpServer({ name: 'test', version: '1.0.0' });
  registerOmniBlenderTools(server, { state, bridge, permissions });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server };
};

const message = (value: unknown) => {
  const result = value as { content: Array<{ text?: string }>; isError?: boolean };
  return { text: result.content[0]?.text ?? '', error: result.isError === true };
};

describe('ChatGPT Web -> Omni MCP -> Blender connector facade', () => {
  it('registers status, tool discovery and structured calls on the same MCP host', async () => {
    const { client, server } = await createPair();
    try {
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toEqual(['omni_blender_status', 'omni_blender_tools', 'omni_blender_call']);
    } finally { await client.close(); await server.close(); }
  });

  it('fails closed on the rescue sidecar; never reaches an unconfigured Blender', async () => {
    const { client, server } = await createPair();
    try {
      const response = message(await client.callTool({ name: 'omni_blender_call',
        arguments: { sessionId: 's-123', tool: 'scene_summary', input: {} } }));
      expect(response).toEqual({ text: expect.stringContaining('BLENDER_GATEWAY_UNAVAILABLE'), error: true });
    } finally { await client.close(); await server.close(); }
  });

  it('requires an active MCP bootstrap session and respects explicit tool denial', async () => {
    const bridge: OmniBlenderBridge = { status: vi.fn(async () => ({ enabled: true })),
      tools: vi.fn(async () => ({})), call: vi.fn(async () => ({ ok: true })) };
    const { client, server } = await createPair(bridge, { omni_blender_call: false });
    try {
      expect(message(await client.callTool({ name: 'omni_blender_status',
        arguments: { sessionId: 'bad-session' } })).error).toBe(true);
      expect(message(await client.callTool({ name: 'omni_blender_call',
        arguments: { sessionId: 's-123', tool: 'scene_summary' } })).error).toBe(true);
      expect(bridge.call).not.toHaveBeenCalled();
    } finally { await client.close(); await server.close(); }
  });

    it('shows no tools when Blender Support is absent and rejects cached calls after removal',async()=>{
    let installed=false;
    const bridge:OmniBlenderBridge={
      availability:async()=>({state:installed?'ready':'not-installed',packageId:'com.tomni.connector.blender'}),
      status:vi.fn(async()=>({enabled:true})),tools:vi.fn(async()=>({tools:[{name:'scene_summary'}]})),
      call:vi.fn(async()=>({ok:true})),
    };
    const {client,server}=await createPair(bridge);
    const invoke=(name:string,extra:Record<string,unknown>={})=>client.callTool({name,arguments:{sessionId:'s-123',...extra}});
    try{
      expect(message(await invoke('omni_blender_status')).text).toContain('PACKAGE_NOT_INSTALLED');
      expect(message(await invoke('omni_blender_tools')).text).not.toContain('scene_summary');
      expect(message(await invoke('omni_blender_call',{tool:'scene_summary'})).text).toContain('PACKAGE_NOT_INSTALLED');
      expect(bridge.call).not.toHaveBeenCalled();
      installed=true;
      expect(message(await invoke('omni_blender_tools')).text).toContain('scene_summary');
      expect(message(await invoke('omni_blender_call',{tool:'scene_summary'})).error).toBe(false);
      installed=false;
      expect(message(await invoke('omni_blender_tools')).text).not.toContain('scene_summary');
      expect(message(await invoke('omni_blender_call',{tool:'scene_summary'})).error).toBe(true);
      expect(bridge.call).toHaveBeenCalledOnce();
    }finally{await client.close();await server.close();}
  });
  it('forwards bounded structured arguments only to the Main-owned adapter', async () => {
    const bridge: OmniBlenderBridge = {
      status: vi.fn(async () => ({ enabled: true })),
      tools: vi.fn(async () => ({ tools: [{ name: 'scene_summary' }] })),
      call: vi.fn(async () => ({ content: [{ type: 'text', text: '{"objects":1}' }] })),
    };
    const { client, server } = await createPair(bridge);
    try {
      const response = message(await client.callTool({ name: 'omni_blender_call',
        arguments: { sessionId: 's-123', tool: 'scene_summary', input: { depth: 1 } } }));
      expect(response).toEqual({ text: '{"objects":1}', error: false });
      expect(bridge.call).toHaveBeenCalledWith('s-123', 'scene_summary', { depth: 1 });
      const refused = message(await client.callTool({ name: 'omni_blender_call',
        arguments: { sessionId: 's-123', tool: 'bad.tool', input: {} } }));
      expect(refused.error).toBe(true);
      expect(bridge.call).toHaveBeenCalledTimes(1);
    } finally { await client.close(); await server.close(); }
  });
});
