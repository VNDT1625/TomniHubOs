import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPath, type PathAction, type PathVerdict } from '@process/connectors/blender/policy/pathGate';
import type { PathRoot } from '@process/connectors/blender/policy/dataRoots';
import {
  hasScriptExtension,
  isInsidePath,
  parsePathSyntax,
  type PathPlatform,
} from '@process/connectors/blender/policy/pathSyntax';
import { createVirtualFs, type VirtualFsSpec } from './virtualFs';

type Vectors = {
  syntax: {
    name: string;
    platform: PathPlatform;
    input: unknown;
    base?: string;
    expect: { ok: true; path: string } | { ok: false; reason: string };
  }[];
  inside: { name: string; platform: PathPlatform; child: string; root: string; expect: boolean }[];
  extensions: { platform: PathPlatform; path: string; expect: boolean }[];
  scenarios: {
    name: string;
    platform: PathPlatform;
    roots: PathRoot[];
    zones: string[];
    fs: VirtualFsSpec;
    cases: {
      name: string;
      path: string;
      action: PathAction;
      base?: string;
      automation?: boolean;
      expect: PathVerdict;
    }[];
  }[];
};

/** The same file the Python mirror is checked against (`source/contract/run_path_gate_vectors.py`). */
const vectors = JSON.parse(
  readFileSync(
    path.resolve(
      __dirname,
      '../../../../../packages/package-apps/connector-blender/source/contract/path-gate-vectors.json'
    ),
    'utf8'
  )
) as Vectors;

describe('shared path gate vectors (TypeScript side)', () => {
  it('cover both platforms and enough cases to mean something', () => {
    expect(vectors.syntax.length).toBeGreaterThan(40);
    expect(vectors.scenarios.reduce((sum, scenario) => sum + scenario.cases.length, 0)).toBeGreaterThan(40);
    expect(new Set(vectors.syntax.map((entry) => entry.platform))).toEqual(new Set(['win32', 'posix']));
  });

  describe.each(vectors.syntax.map((entry) => [entry.name, entry] as const))('syntax: %s', (_name, entry) => {
    it('gives the expected spelling or reason', () => {
      expect(parsePathSyntax(entry.input, entry.platform, entry.base)).toEqual(entry.expect);
    });
  });

  it.each(vectors.inside.map((entry) => [entry.name, entry] as const))('containment: %s', (_name, entry) => {
    expect(isInsidePath(entry.child, entry.root, entry.platform)).toBe(entry.expect);
  });

  it.each(vectors.extensions.map((entry) => [`${entry.platform} ${entry.path}`, entry] as const))(
    'script extension: %s',
    (_name, entry) => {
      expect(hasScriptExtension(entry.path, entry.platform)).toBe(entry.expect);
    }
  );

  describe.each(vectors.scenarios.map((scenario) => [scenario.name, scenario] as const))(
    'gate: %s',
    (_name, scenario) => {
      const disk = createVirtualFs(scenario.platform, scenario.fs);
      const config = {
        platform: scenario.platform,
        roots: scenario.roots,
        zones: scenario.zones,
        resolver: disk.resolver,
      };
      it.each(scenario.cases.map((entry) => [entry.name, entry] as const))('%s', async (_case, entry) => {
        const verdict = await checkPath(config, {
          path: entry.path,
          action: entry.action,
          ...(entry.base === undefined ? {} : { base: entry.base }),
          ...(entry.automation === undefined ? {} : { automation: entry.automation }),
        });
        expect(verdict).toEqual(entry.expect);
      });
    }
  );
});
