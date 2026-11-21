import { describe, expect, it } from 'vitest';
import type { IMcpServer } from '@/common/config/storage';
import { qualifyRegistryToolName, registryToolEntries } from '@process/capabilityMap/registryCatalog';

const server = (id: string, enabled: boolean, status: IMcpServer['last_test_status']): IMcpServer => ({
  id,
  name: 'renderer',
  enabled,
  transport: { type: 'stdio', command: 'not-executed' },
  last_test_status: status,
  tools: [
    { name: 'op_call', description: 'Edit the scene' },
    { name: 'op_call', description: 'Duplicate' },
    { name: '../escape', description: 'Malformed' },
    { name: 'ops_search', description: 'Search the operators' },
  ],
  created_at: 0,
  updated_at: 1,
  original_json: '{}',
});

describe('registry tool catalog', () => {
  it('discovers the cached MCP tool names without launching or trusting the server', () => {
    const items = registryToolEntries([server('a', true, 'connected'), server('b', false, 'error')]);
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.id)).toEqual([
      'registry:a:op_call',
      'registry:a:ops_search',
      'registry:b:op_call',
      'registry:b:ops_search',
    ]);
    expect(items[0]).toMatchObject({
      source: 'pluginTool',
      name: 'mcp__renderer__op_call',
      enabled: true,
      connected: true,
      registryServerId: 'a',
    });
    expect(items[2]).toMatchObject({ enabled: false, connected: false });
    expect(items[0]).not.toHaveProperty('transport');
    expect(items[0]).not.toHaveProperty('inputSchema');
  });

  it('normalizes a human-readable server name to the actual qualified tool name', () => {
    const entries = registryToolEntries([{ ...server('blender', true, 'connected'), name: 'MCP for Blender' }]);
    expect(entries[0].name).toBe('mcp__MCP_for_Blender__op_call');
    expect(qualifyRegistryToolName('MCP for Blender', 'op_call')).toBe('mcp__MCP_for_Blender__op_call');
  });

  it('rejects malformed server and tool names', () => {
    expect(registryToolEntries([{ ...server('a', true, 'connected'), name: '../bad' }])).toEqual([]);
    expect(registryToolEntries([{ ...server('b', true, 'connected'), tools: [{ name: 'bad name' }] }])).toEqual([]);
  });
});
