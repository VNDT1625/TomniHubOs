import { describe, expect, it, vi } from 'vitest';
// @ts-ignore -- package source is standalone Node .mjs and intentionally has no TypeScript declarations.
import { handleMcpMessage } from '../../../../packages/package-apps/connector-blender/source/server/index.mjs';
// @ts-ignore -- independent package-local authenticated bridge module.
import {
  bridgeMac,
  bridgeTranscript,
  callBlenderBridge,
} from '../../../../packages/package-apps/connector-blender/source/server/bridge.mjs';

const makeCall = (name: string) => ({ jsonrpc: '2.0', id: 37, method: 'tools/call', params: { name, arguments: {} } });

describe('Tomny Blender Support downloadable package MCP server', () => {
  it('supports MCP initialize and lists exactly thirty tools without probing Blender', async () => {
    const callBridge = vi.fn();
    const init = await handleMcpMessage(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { callBridge }
    );
    expect(init.result.serverInfo.name).toBe('tomny-blender-support');
    const response = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { callBridge });
    expect(response.result.tools).toHaveLength(30);
    expect(response.result.tools.map((t: { name: string }) => t.name)).toContain('op_call');
    expect(callBridge).not.toHaveBeenCalled();
  });

  it('does not authorize just because a tool name exists; rejects without per-call approval', async () => {
    const callBridge = vi.fn(async () => ({ objects: [] }));
    const call = { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'scene_summary', arguments: {} } };
    const denied = await handleMcpMessage(call, { callBridge, authorize: async () => false });
    expect(denied.result.isError).toBe(true);
    expect(callBridge).not.toHaveBeenCalled();
    const approved = await handleMcpMessage(call, { callBridge, authorize: async () => true });
    expect(approved.result.isError).toBeUndefined();
    expect(approved.result.content[0].text).toBe('{"objects":[]}');
    expect(callBridge).toHaveBeenCalledOnce();
  });

  it('returns safe MCP errors on invalid methods and bridge failures', async () => {
    const invalid = await handleMcpMessage({ jsonrpc: '2.0', id: 4, method: 'tools/missing' });
    expect(invalid.error.code).toBe(-32601);
    const bad = await handleMcpMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'op_call', arguments: {} },
    });
    expect(bad.result.isError).toBe(true);
    const failed = await handleMcpMessage(
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'ui_state', arguments: {} } },
      {
        authorize: async () => true,
        callBridge: async () => {
          throw new Error('SECRET leaked if mishandled');
        },
      }
    );
    expect(failed.result.content[0].text).toBe('INTERNAL');
    expect(JSON.stringify(failed)).not.toContain('SECRET');
  });

  it('returns actual MCP images for previews and up to four viewport views', async () => {
    const data = Buffer.from('jpeg bytes').toString('base64');
    const frame = { mimeType: 'image/jpeg', data, view: 'camera', width: 160, height: 160 };

    const preview = await handleMcpMessage(makeCall('render_preview'), {
      authorize: async () => true,
      callBridge: async () => frame,
    });
    expect(preview.result.isError).toBeUndefined();
    expect(preview.result.content[1]).toEqual({ type: 'image', data, mimeType: 'image/jpeg' });
    const viewport = await handleMcpMessage(makeCall('viewport_capture'), {
      authorize: async () => true,
      callBridge: async () => ({ images: [frame, { ...frame, view: 'front' }] }),
    });
    expect(viewport.result.content.map((item: { type: string }) => item.type)).toEqual(['text', 'image', 'image']);
    const malicious = await handleMcpMessage(makeCall('render_preview'), {
      authorize: async () => true,
      callBridge: async () => ({ ...frame, data: 'invalid!!!' }),
    });
    expect(malicious.result.isError).toBe(true);
  });

  it('requires agent role HMAC key and never falls back to a public unauthenticated server', async () => {
    await expect(callBlenderBridge('ui_state', {}, { agentKeyHex: 'invalid' })).rejects.toMatchObject({
      code: 'BLENDER_NOT_PAIRED',
    });
    const nonce = 'a'.repeat(64);
    const serverNonce = 'b'.repeat(64);
    const key = Buffer.alloc(32, 7);
    expect(bridgeTranscript('server', 'agent', nonce, serverNonce)).toBe(
      ['tomni-blender-bridge', 'server', '1', 'agent', nonce, serverNonce].join('\n')
    );
    expect(bridgeMac(key, 'server', nonce, serverNonce)).toMatch(/^[a-f0-9]{64}$/);
  });
});
