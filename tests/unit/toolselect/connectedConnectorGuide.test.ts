import { describe, it, expect } from 'vitest';
import { buildConnectedConnectorTurn } from '@process/toolselect/connectedConnectorGuide';
import type { IMcpServer } from '@/common/config/storage';

const gmail = {
  id: 'gmail-id',
  name: 'connector-gmail',
  enabled: true,
  last_test_status: 'connected',
  transport: { type: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' },
  tools: ['search_threads', 'get_thread', 'get_message', 'send_message', 'list_labels', 'list_drafts'].map((name) => ({
    name,
    description: 'long description should not be included',
  })),
} as IMcpServer;

const drive = {
  ...gmail,
  id: 'drive-id',
  name: 'connector-google-drive',
  transport: { type: 'http', url: 'https://drivemcp.googleapis.com/mcp/v1' },
  tools: [{ name: 'search_files' }, { name: 'read_file_content' }],
} as IMcpServer;

describe('connected connector selection without a separate guide', () => {
  it('selects Gmail for Vietnamese email and colloquial mail requests before the first model call', () => {
    for (const request of ['đọc email gần nhất', 'đọc mail gần nhất', 'search my inbox']) {
      const result = buildConnectedConnectorTurn({ servers: [gmail, drive], request, attachRequested: true })!;
      expect(result.attachedServerIds).toEqual(['gmail-id']);
      expect(result.mcpServers.map((server) => server.name)).toEqual(['connector-gmail']);
      expect(result.hint).toBe('');
    }
  });

  it('attaches a connected connector with an empty cached tool list so Main can discover tools', () => {
    const empty = { ...gmail, tools: [] } as IMcpServer;
    const result = buildConnectedConnectorTurn({ servers: [empty], request: 'đọc mail', attachRequested: true })!;
    expect(result.attachedServerIds).toEqual(['gmail-id']);
    expect(result.mcpServers.map((server) => server.name)).toEqual(['connector-gmail']);
  });

  it('returns an actionable hint instead of silently dropping an unverified or disabled connector', () => {
    const unverified = buildConnectedConnectorTurn({
      servers: [{ ...gmail, last_test_status: 'error' } as IMcpServer],
      request: 'đọc mail',
      attachRequested: true,
    })!;
    expect(unverified.mcpServers).toEqual([]);
    expect(unverified.hint).toContain('Gmail is not ready');
    expect(unverified.hint).toContain('status: error');
    expect(unverified.hint).toContain('Connect/Test');

    const disabled = buildConnectedConnectorTurn({
      servers: [{ ...gmail, enabled: false } as IMcpServer],
      request: 'đọc mail',
      attachRequested: true,
    })!;
    expect(disabled.hint).toContain('enabled: false');
  });

  it('explains when the requested connector is missing or points to the wrong endpoint', () => {
    expect(buildConnectedConnectorTurn({ servers: [], request: 'đọc mail', attachRequested: true })?.hint)
      .toContain('Gmail is not registered');

    expect(buildConnectedConnectorTurn({
      servers: [{ ...gmail, transport: { type: 'http', url: 'https://example.org' } } as IMcpServer],
      request: 'Gmail',
      attachRequested: true,
    })?.hint).toContain('different endpoint');
  });

  it('keeps an attached connector, does not duplicate it, and does not attach for unrelated chat', () => {
    const result = buildConnectedConnectorTurn({
      servers: [gmail, drive],
      request: 'xin chào',
      existingIds: ['gmail-id'],
      attachRequested: true,
    })!;
    expect(result.mcpServers).toEqual([]);
    expect(result.attachedServerIds).toEqual(['gmail-id']);
    expect(buildConnectedConnectorTurn({ servers: [gmail], request: 'xin chào', attachRequested: true })).toBeUndefined();
  });

  it('does not attach automatically inside a custom toolset', () => {
    expect(buildConnectedConnectorTurn({ servers: [gmail], request: 'đọc mail', attachRequested: false })).toBeUndefined();
  });

  it('reports ambiguous duplicate connections rather than choosing one', () => {
    const duplicate = { ...gmail, id: 'gmail-duplicate' } as IMcpServer;
    expect(buildConnectedConnectorTurn({
      servers: [gmail, duplicate],
      request: 'đọc mail',
      attachRequested: true,
    })?.hint).toContain('multiple matching connections');
  });
});
