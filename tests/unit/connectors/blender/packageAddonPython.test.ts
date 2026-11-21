import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** The separate Python smoke test runs from CI/IDE as:
 * python -B packages/package-apps/connector-blender/source/contract/run_addon_smoke.py
 * Node test workers on some Windows configurations cannot spawn python -c.
 */
const source = path.resolve(__dirname, '../../../../packages/package-apps/connector-blender/source');
const addon = path.join(source, 'addon/tomni_bridge');
const read = (file: string): string => readFileSync(path.join(addon, file), 'utf8');

describe('Tomny Blender Support standalone Python addon source', () => {
  it('declares Blender 3.6+, starts no socket without a pairing secret and has no remote updater', () => {
    const init = read('__init__.py');
    expect(init).toContain('"blender": (3, 6, 0)');
    expect(init).toContain('if master is None:');
    expect(init).not.toMatch(/auto.?update|http\.get|urllib\.request/iu);
  });

  it('ships identical copies of strict operator and path policies inside the addon', () => {
    for (const [shipped, origin] of [
      ['ops-policy.json', 'policy/ops-policy.json'],
      ['ops_policy.py', 'contract/ops_policy.py'],
      ['path_gate.py', 'contract/path_gate.py'],
    ]) {
      expect(read(shipped)).toBe(readFileSync(path.join(source, origin), 'utf8'));
    }
  });

  it('runs mutation handlers only from the authenticated queued Blender main-thread bridge', () => {
    const bridge = read('bridge.py');
    expect(bridge).toContain('self._authenticate(conn)');
    expect(bridge).toContain('self.bpy.app.timers.register(self._tick');
    expect(bridge).toContain('role == "admin"');
    expect(bridge).not.toContain('exec(');
    const actions = read('actions.py');
    expect(actions).not.toContain('eval(');
    expect(actions).toContain('def checkpoint_create(');
    expect(actions).toContain('def mesh_edit(');
  });
});
