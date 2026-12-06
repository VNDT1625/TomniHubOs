import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createToolSelectorServer } from '@process/resources/builtinMcp/toolSelectorServer';
import type { ISelectionLog } from '@process/toolselect/selectionLog';
import type { IToolSelector } from '@process/toolselect/toolSelector';

const clients: Client[] = [];

const connect = async (
  overrides: {
    allowedPatterns?: readonly string[];
    sceneDiscovery?: Parameters<typeof createToolSelectorServer>[0]['sceneDiscovery'];
    readSkill?: (
      name: string,
      resource?: string
    ) => Promise<{
      name: string;
      description: string;
      resource: string;
      content: string;
    }>;
  } = {}
): Promise<Client> => {
  const toolSelector: IToolSelector = {
    shortlist: async () => [
      {
        entry: { id: 'skill:writer', source: 'skill', name: 'writer', description: 'Writes reports' },
        score: 3,
        reason: 'keyword match: report',
      },
    ],
    select: vi.fn(),
  };
  const selectionLog: ISelectionLog = {
    hashRequest: vi.fn(),
    record: vi.fn(async (request, chosen, succeeded) => ({
      requestHash: request,
      requestSnippet: request,
      chosen,
      succeeded,
      at: 1,
    })),
    recall: vi.fn(async () => undefined),
    all: vi.fn(async () => []),
  };
  const server = createToolSelectorServer(
    {
      toolSelector,
      selectionLog,
      sceneDiscovery: overrides.sceneDiscovery,
      readSkill:
        overrides.readSkill ??
        (async (name, resource = 'SKILL.md') => ({
          name,
          description: 'Writes reports',
          resource,
          content: '# Report workflow\nVerify sources.',
        })),
    },
    overrides.allowedPatterns
  );
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'skill-workflow-test', version: '1.0.0' });
  await client.connect(clientTransport);
  clients.push(client);
  return client;
};

const text = (result: Awaited<ReturnType<Client['callTool']>>): string => {
  const block = result.content[0];
  return block?.type === 'text' ? block.text : '';
};

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

describe('Skill Workflow MCP server', () => {
  it('validates theme proposals through real MCP calls without writing configuration', async () => {
    const client = await connect({ allowedPatterns: ['ui_guide', 'ui_customize'] });
    expect(text(await client.callTool({ name: 'ui_guide', arguments: {} }))).toContain('tomny-theme');
    const result = await client.callTool({
      name: 'ui_customize',
      arguments: { proposal: JSON.stringify({ version: 1, name: 'Compact', padding: 8 }) },
    });
    expect(JSON.parse(text(result))).toMatchObject({ status: 'validated' });
    expect(JSON.parse(text(result)).block).toContain('tomny-theme');
    expect(
      (
        await client.callTool({
          name: 'ui_customize',
          arguments: { proposal: JSON.stringify({ version: 1, name: 'Invalid', css: 'body{}' }) },
        })
      ).isError
    ).toBe(true);
    const restricted = await connect({ allowedPatterns: ['tools_search'] });
    expect((await restricted.listTools()).tools.map((t) => t.name)).not.toContain('ui_customize');
  });
  it('exposes scene discovery and prepares validated scenes through real MCP calls', async () => {
    const search = vi.fn(async () => ({
      results: [{ id: 'tomny:space.saturnv', name: 'Saturn V', availability: 'ready', assetId: 'space.saturnv' }],
      sources: [],
      reviewedCount: 3,
      credit: 'Powered by Poly Haven',
      note: '',
    }));
    const info = vi.fn(async () => ({
      id: 'tomny:space.saturnv',
      name: 'Saturn V',
      availability: 'ready',
      assetId: 'space.saturnv',
      provider: 'NASA',
      license: 'NASA media guidelines',
      sourceUrl: 'https://science.nasa.gov/3d-resources/',
      tags: ['rocket'],
    }));
    const client = await connect({
      sceneDiscovery: { search, info } as unknown as Parameters<typeof createToolSelectorServer>[0]['sceneDiscovery'],
    });
    const tools = await client.listTools();
    expect(tools.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['search_3d_models', 'get_3d_model_info', 'load_3d_model'])
    );
    const result = await client.callTool({ name: 'search_3d_models', arguments: { query: 'tên lửa' } });
    expect(JSON.parse(text(result)).results[0].assetId).toBe('space.saturnv');
    expect(search).toHaveBeenCalledWith('tên lửa', {});
    expect(
      JSON.parse(text(await client.callTool({ name: 'get_3d_model_info', arguments: { id: 'tomny:space.saturnv' } })))
        .provider
    ).toBe('NASA');
    const prepared = JSON.parse(
      text(await client.callTool({ name: 'load_3d_model', arguments: { id: 'tomny:space.saturnv' } }))
    );
    expect(prepared.status).toBe('prepared');
    expect(prepared.block.assets[0].asset).toBe('space.saturnv');
    expect(prepared.geometry.status).toBe('not-inspected');
    expect(prepared.sceneGuide.effects.kinds).toContain('flame');
    expect(prepared.sceneGuide.keyframes).toContain('position');
    expect(
      (await client.callTool({ name: 'load_3d_model', arguments: { id: 'https://example.com/model.glb' } })).isError
    ).toBe(true);
    const restricted = await connect({ allowedPatterns: ['tools_search'] });
    expect((await restricted.listTools()).tools.map((t) => t.name)).not.toContain('load_3d_model');
  });
    it('accepts batch scene search and prepares selected IDs with one shared guide',async()=>{
    const searchMany=vi.fn(async()=>({groups:[],sources:[],credit:'fixture',note:''}));
    const client=await connect({sceneDiscovery:{search:vi.fn(),info:vi.fn(),searchMany} as unknown as Parameters<typeof createToolSelectorServer>[0]['sceneDiscovery']});
    const search=await client.callTool({name:'search_3d_models',arguments:{queries:['Saturn V','Mobile Launcher']}});
    expect(search.isError).not.toBe(true);
    expect(searchMany).toHaveBeenCalledExactlyOnceWith(['Saturn V','Mobile Launcher'],{limit:5});
    const result=JSON.parse(text(await client.callTool({name:'load_3d_model',arguments:{ids:['tomny:space.saturnv','tomny:space.saturnv','invalid-id']}})));
    expect(result.status).toBe('partial');
    expect(result.results).toHaveLength(2);
    expect(result.results[0].block.assets[0].asset).toBe('space.saturnv');
    expect(result.results[0].sceneGuide).toBeUndefined();
    expect(result.sceneGuide).toBeDefined();
    expect((await client.callTool({name:'search_3d_models',arguments:{query:'rocket',queries:['rocket']}})).isError).toBe(true);
    expect((await client.callTool({name:'load_3d_model',arguments:{id:'tomny:space.saturnv',ids:['tomny:space.saturnv']}})).isError).toBe(true);
  });
  it('discovers, reads and selects a skill before execution', async () => {
    const client = await connect();

    expect(text(await client.callTool({ name: 'tools_search', arguments: { query: 'write report' } }))).toContain(
      'skill:writer'
    );
    expect(text(await client.callTool({ name: 'skills_read', arguments: { name: 'writer' } }))).toContain(
      'Verify sources'
    );
    const selected = text(
      await client.callTool({
        name: 'skills_select',
        arguments: { goal: 'write report', names: ['writer'], mode: 'replace' },
      })
    );
    expect(selected).toContain('"phase": "prepared"');
    expect(selected).toContain('Report workflow');
    expect(text(await client.callTool({ name: 'skills_status', arguments: {} }))).toContain('writer');
    const finished = await client.callTool({
      name: 'skills_finish',
      arguments: { goal: 'write report', succeeded: true },
    });
    expect(JSON.parse(text(finished))).toMatchObject({ phase: 'finished', succeeded: true });
    expect(text(await client.callTool({ name: 'skills_status', arguments: {} }))).toBe('[]');
  });

  it('returns a tool error when skill instructions cannot be read', async () => {
    const client = await connect({ readSkill: async () => Promise.reject(new Error('Unknown skill')) });

    const result = await client.callTool({ name: 'skills_read', arguments: { name: 'missing' } });

    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Unknown skill');
  });
});
