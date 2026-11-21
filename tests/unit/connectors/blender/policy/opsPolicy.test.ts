import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyOperator } from '@process/connectors/blender/policy/opsClassifier';
import {
  MAX_POLICY_BYTES,
  hashPolicyBytes,
  loadOpsPolicy,
  parseOpsPolicy,
} from '@process/connectors/blender/policy/opsPolicyLoader';
import {
  POLICY_CLASSES,
  POLICY_CLASS_RANK,
  POLICY_CONNECTOR_CLASS,
  type OperatorDecision,
  type OpsPolicy,
  type PolicyClass,
} from '@process/connectors/blender/policy/opsPolicyTypes';

const source = path.resolve(__dirname, '../../../../../packages/package-apps/connector-blender/source');
const policyBytes = readFileSync(path.join(source, 'policy/ops-policy.json'));
const policyRaw = JSON.parse(policyBytes.toString('utf8')) as Record<string, unknown>;

type Mutation = { name: string; path: (string | number)[]; set?: unknown; delete?: boolean; append?: unknown };
type VectorCase = { name: string; op: unknown; params?: unknown; index?: unknown; expect: Record<string, unknown> };
type Vectors = {
  scenarios: { name: string; policy: 'shipped' | Record<string, unknown>; cases: VectorCase[] }[];
  invalid_ids: unknown[];
  invalid_policies: Mutation[];
};
const vectors = JSON.parse(readFileSync(path.join(source, 'contract/ops-policy-vectors.json'), 'utf8')) as Vectors;

const shipped = ((): OpsPolicy => {
  const loaded = loadOpsPolicy(policyBytes);
  if (loaded.ok === false) throw new Error(`shipped policy rejected: ${loaded.errors.join('; ')}`);
  return loaded.policy;
})();

/** Same mutation semantics as run_ops_policy_vectors.py: operate on a deep copy. */
const mutate = (document: unknown, entry: Mutation): unknown => {
  const root = structuredClone(document) as unknown;
  if (entry.path.length === 0) return entry.set;
  let node = root as Record<string | number, unknown>;
  for (const key of entry.path.slice(0, -1)) node = node[key] as Record<string | number, unknown>;
  const last = entry.path[entry.path.length - 1];
  if ('set' in entry) node[last] = entry.set;
  else if (entry.delete === true) delete node[last];
  else (node[last] as unknown[]).push(entry.append);
  return root;
};

describe('operator policy file', () => {
  it('loads, is marked as placeholder content, and hashes the signed bytes', () => {
    const loaded = loadOpsPolicy(policyBytes);
    expect(loaded.ok).toBe(true);
    if (loaded.ok === false) return;
    expect(loaded.sha256).toBe(createHash('sha256').update(policyBytes).digest('hex'));
    expect(loaded.sha256).toBe(hashPolicyBytes(policyBytes));
    expect(loaded.policy.policyVersion).toBe(1);
    const status = (policyRaw.status ?? {}) as Record<string, unknown>;
    expect(status.content).toBe('placeholder');
    expect(status.verified_on_real_blender).toBe(false);
  });

  it('never lets an exact or prefix block be undone by an override or a namespace', () => {
    for (const id of shipped.overrides.keys()) {
      expect(shipped.blockedExact.has(id)).toBe(false);
      expect(shipped.blockedPrefixes.some((prefix) => id.startsWith(prefix))).toBe(false);
    }
  });

  it('keeps every dangerous group from the design table out of the allowed classes', () => {
    const mustBeBlocked = [
      'script.python_file_run',
      'script.execute_preset',
      'script.reload',
      'text.run_script',
      'text.open',
      'text.save',
      'console.execute',
      'wm.context_set_value',
      'wm.context_toggle',
      'wm.properties_add',
      'wm.call_menu',
      'wm.search_menu',
      'wm.url_open',
      'preferences.addon_enable',
      'wm.addon_install',
      'wm.addon_enable',
      'extensions.repo_sync',
      'wm.open_mainfile',
      'wm.revert_mainfile',
      'wm.recover_last_session',
      'wm.read_homefile',
      'wm.read_factory_settings',
      'wm.save_homefile',
      'wm.save_userpref',
      'wm.quit_blender',
      'file.execute',
      'image.external_edit',
      'sequencer.movie_strip_add',
      'wm.xr_session_toggle',
    ];
    for (const op of mustBeBlocked) {
      const decision = classifyOperator(shipped, { op });
      expect(decision.policyClass, op).toBe('blocked');
      expect(decision.connectorClass, op).toBe('deny');
    }
  });
});

describe('shared operator vectors (TypeScript side)', () => {
  for (const scenario of vectors.scenarios) {
    describe(scenario.name, () => {
      const policy = ((): OpsPolicy => {
        if (scenario.policy === 'shipped') return shipped;
        const parsed = parseOpsPolicy(scenario.policy);
        if (parsed.ok === false) throw new Error(`inline policy rejected: ${parsed.errors.join('; ')}`);
        return parsed.policy;
      })();
      for (const entry of scenario.cases) {
        it(entry.name, () => {
          const request: { op: unknown; params?: unknown; index?: unknown } = { op: entry.op };
          if ('params' in entry) request.params = entry.params;
          if ('index' in entry) request.index = entry.index;
          const decision = classifyOperator(policy, request) as unknown as Record<string, unknown>;
          for (const [key, wanted] of Object.entries(entry.expect)) {
            expect(decision[key], key).toEqual(wanted);
          }
        });
      }
    });
  }

  it('refuses every malformed operator id as invalid-id', () => {
    for (const value of vectors.invalid_ids) {
      const decision = classifyOperator(shipped, { op: value });
      expect([decision.policyClass, decision.source, decision.code], JSON.stringify(value)).toEqual([
        'blocked',
        'invalid-id',
        'POLICY_BLOCKED',
      ]);
    }
  });

  it('rejects every invalid policy mutation', () => {
    for (const entry of vectors.invalid_policies) {
      const parsed = parseOpsPolicy(mutate(policyRaw, entry));
      expect(parsed.ok, entry.name).toBe(false);
    }
  });
});

describe('policy loading', () => {
  it('blocks everything when there is no policy', () => {
    const decision = classifyOperator(undefined, { op: 'mesh.primitive_cube_add' });
    expect(decision.policyClass).toBe('blocked');
    expect(decision.source).toBe('policy-unavailable');
  });

  it('rejects a byte order mark, invalid UTF-8, bad JSON, empty and oversized input', () => {
    expect(loadOpsPolicy(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), policyBytes])).ok).toBe(false);
    expect(loadOpsPolicy(Buffer.from([0xff, 0xfe, 0x00])).ok).toBe(false);
    expect(loadOpsPolicy('{').ok).toBe(false);
    expect(loadOpsPolicy('').ok).toBe(false);
    expect(loadOpsPolicy(Buffer.alloc(MAX_POLICY_BYTES + 1, 0x20)).ok).toBe(false);
    expect(loadOpsPolicy('{"schema": 1, "policy_version": 1}').ok).toBe(true);
  });

  it('reports errors without echoing values', () => {
    const parsed = parseOpsPolicy({ schema: 1, policy_version: 1, overrides: { 'a.b': 'SECRET-CLASS-NAME' } });
    expect(parsed.ok).toBe(false);
    if (parsed.ok === false) expect(parsed.errors.join('\n')).not.toContain('SECRET-CLASS-NAME');
  });
});

describe('classification properties', () => {
  const rank = (name: PolicyClass): number => POLICY_CLASS_RANK[name];

  it('maps every class to a connector class', () => {
    for (const name of POLICY_CLASSES) expect(POLICY_CONNECTOR_CLASS[name]).toBeDefined();
    expect(POLICY_CONNECTOR_CLASS.blocked).toBe('deny');
    expect(POLICY_CONNECTOR_CLASS['write-files']).toBe('write');
    expect(POLICY_CONNECTOR_CLASS['code-exec']).toBe('code-execution');
  });

  it('only allows operators the file names (fuzz of random ids)', () => {
    let seed = 0x1234abcd;
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    const alphabet = 'abcdefghijklmnopqrstuvwxyz_0123456789.';
    const modules = [...shipped.namespaces.keys()];
    let allowed = 0;
    for (let round = 0; round < 3000; round += 1) {
      const length = 1 + (next() % 24);
      let id = '';
      for (let i = 0; i < length; i += 1) id += alphabet[next() % alphabet.length];
      // Half the time force a real module so the namespace branch is exercised too.
      if (round % 2 === 0) id = `${modules[next() % modules.length]}.${id.replace(/\./gu, '_')}`;
      const decision = classifyOperator(shipped, { op: id });
      if (decision.policyClass === 'blocked') continue;
      allowed += 1;
      const module = id.slice(0, id.indexOf('.'));
      expect(shipped.overrides.has(id) || shipped.namespaces.has(module), id).toBe(true);
      expect(shipped.blockedExact.has(id), id).toBe(false);
      expect(shipped.blockedPrefixes.some((prefix) => id.startsWith(prefix)), id).toBe(false);
    }
    expect(allowed).toBeGreaterThan(100);
  });

  it('never lowers a class: extra parameters can only keep or raise it', () => {
    const ops = [...shipped.overrides.keys(), 'mesh.primitive_cube_add', 'object.add', 'view3d.view_all'];
    const extras: Record<string, unknown>[] = [
      {},
      { filepath: 'C:\\x' },
      { write_still: true },
      { animation: 1, write_still: true },
      { value: [1, 2, 3] },
      { type: 'ShaderNodeScript' },
      { expression: 'x' },
      { some_path: 'x' },
    ];
    for (const op of ops) {
      const base = classifyOperator(shipped, { op, params: {} });
      for (const params of extras) {
        const decision = classifyOperator(shipped, { op, params });
        expect(rank(decision.policyClass), `${op} ${JSON.stringify(params)}`).toBeGreaterThanOrEqual(
          rank(base.policyClass)
        );
      }
    }
  });

  it('keeps the connector class consistent with the policy class', () => {
    const decisions: OperatorDecision[] = [
      classifyOperator(shipped, { op: 'mesh.primitive_cube_add' }),
      classifyOperator(shipped, { op: 'object.delete' }),
      classifyOperator(shipped, { op: 'wm.obj_export', params: { filepath: 'C:\\a' } }),
      classifyOperator(shipped, { op: 'script.python_file_run' }),
    ];
    for (const decision of decisions) {
      expect(decision.connectorClass).toBe(POLICY_CONNECTOR_CLASS[decision.policyClass]);
      if (decision.policyClass === 'blocked') {
        expect(decision.code).not.toBeNull();
        expect(decision.pathParams).toEqual([]);
      } else {
        expect(decision.code).toBeNull();
      }
    }
  });

  it('never throws on hostile parameter and index shapes', () => {
    const hostile: unknown[] = [
      null,
      undefined,
      0,
      'x',
      [],
      [[]],
      {},
      { a: 1 },
      { filepath: { toString: 1 } },
      { __proto__: { filepath: 1 } },
      { constructor: 1 },
      { hasOwnProperty: 1 },
      JSON.parse('{"__proto__": {"x": 1}}'),
      Object.create(null),
      new Map(),
      Symbol('s'),
      () => 1,
      Number.NaN,
      { found: true, props: { x: null } },
      { found: true, props: { x: { type: 1 } } },
      { found: true, props: 'x' },
      { found: 'yes' },
    ];
    for (const params of hostile) {
      for (const index of hostile) {
        expect(() => classifyOperator(shipped, { op: 'mesh.primitive_cube_add', params, index })).not.toThrow();
        expect(() => classifyOperator(shipped, { op: params, params: index })).not.toThrow();
      }
    }
  });
});
