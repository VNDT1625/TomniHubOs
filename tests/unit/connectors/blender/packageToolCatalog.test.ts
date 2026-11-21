import { describe, expect, it, vi } from 'vitest';
// @ts-ignore -- package-local JavaScript module intentionally has no TypeScript declarations
import {
  BLENDER_TOOLS,
  BLENDER_TOOL_BY_NAME,
} from '../../../../packages/package-apps/connector-blender/source/server/tools/catalog.mjs';
// @ts-ignore -- package-local JavaScript module intentionally has no TypeScript declarations
import {
  BlenderToolError,
  dispatchBlenderTool,
  validateBlenderCall,
} from '../../../../packages/package-apps/connector-blender/source/server/tools/dispatch.mjs';

describe('Tomny Blender Support package-local MCP contract', () => {
  it('contains exactly 30 uniquely named, independently discoverable structured tools', () => {
    expect(BLENDER_TOOLS).toHaveLength(30);
    expect(BLENDER_TOOL_BY_NAME.size).toBe(30);
    for (const tool of BLENDER_TOOLS) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]+$/);
      expect(tool.description.length).toBeGreaterThan(20);
      expect(['read', 'write', 'destructive', 'code-execution']).toContain(tool.risk);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }
    expect(BLENDER_TOOL_BY_NAME.has('execute_blender_code')).toBe(false);
    expect(BLENDER_TOOL_BY_NAME.has('py_eval')).toBe(false);
  });

  it('covers operator discovery, RNA, actions, observation, viewport, undo and checkpoints', () => {
    for (const name of [
      'ops_search',
      'op_describe',
      'rna_describe',
      'rna_get',
      'data_query',
      'op_call',
      'prop_set',
      'batch',
      'mesh_edit',
      'node_graph',
      'uv_edit',
      'material_edit',
      'anim_edit',
      'file_import',
      'file_export',
      'viewport_capture',
      'render_preview',
      'mesh_stats',
      'ui_state',
      'scene_summary',
      'context_set',
      'view_set',
      'undo_mark',
      'undo_to',
      'checkpoint_create',
      'checkpoint_restore',
    ]) {
      expect(BLENDER_TOOL_BY_NAME.has(name)).toBe(true);
    }
    for (const name of ['op_call', 'prop_set', 'batch']) {
      expect(BLENDER_TOOL_BY_NAME.get(name).risk).toBe('destructive');
    }
  });

  it('validates required fields and rejects unrecognized or Python execution tools', () => {
    expect(() => validateBlenderCall('missing', {})).toThrow(BlenderToolError);
    expect(() => validateBlenderCall('execute_blender_code', { code: 'print(1)' })).toThrow();
    expect(() => validateBlenderCall('op_call', {})).toThrow();
    expect(() => validateBlenderCall('file_export', { format: 'evil', path: 'out' })).toThrow();
    expect(() => validateBlenderCall('ops_search', {})).toThrow();
    expect(() => validateBlenderCall('ops_search', { queries: ['cube'] })).not.toThrow();
    expect(() =>
      validateBlenderCall('op_call', { operator: 'mesh.primitive_cube_add', props: { size: 2 } })
    ).not.toThrow();
    expect(() => validateBlenderCall('op_call', { operator: 'mesh.primitive_cube_add', bogus: true })).toThrow();
  });

  it('bounds recursive values, payload size, batch length and prevents recursive batch', () => {
    expect(() => validateBlenderCall('op_call', { operator: 'mesh.add', props: { x: 'a'.repeat(70000) } })).toThrow();
    expect(() => validateBlenderCall('batch', { steps: [{ name: 'batch', arguments: { steps: [] } }] })).toThrow();
    expect(() => validateBlenderCall('batch', { steps: [] })).toThrow();
    expect(() =>
      validateBlenderCall('batch', { steps: [{ name: 'op_call', arguments: { operator: 'mesh.primitive_cube_add' } }] })
    ).not.toThrow();
    expect(() =>
      validateBlenderCall('op_call', { operator: 'mesh.add', props: { field: Number.POSITIVE_INFINITY } })
    ).toThrow();
  });

  it('does not call the bridge without a positive per-call permission decision', async () => {
    const callBridge = vi.fn(async () => ({ ok: true }));
    const name = 'op_call';
    const args = { operator: 'mesh.primitive_cube_add', props: { size: 2 } };
    await expect(dispatchBlenderTool(name, args, { callBridge })).rejects.toThrow('approval');
    await expect(dispatchBlenderTool(name, args, { callBridge, authorize: async () => false })).rejects.toThrow(
      'permission'
    );
    expect(callBridge).not.toHaveBeenCalled();
    await expect(
      dispatchBlenderTool(name, args, {
        callBridge,
        authorize: async (request: { name: string; risk: string }) => {
          expect(request.name).toBe('op_call');
          expect(request.risk).toBe('destructive');
          return true;
        },
      })
    ).resolves.toEqual({ ok: true });
    expect(callBridge).toHaveBeenCalledOnce();
  });
});
