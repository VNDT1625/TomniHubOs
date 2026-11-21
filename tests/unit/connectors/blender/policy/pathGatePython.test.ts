import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Runs the Python mirror of the path gate against the same vectors the TypeScript gate passes. Skipped (and said so)
 * when no Python 3.10+ is installed; the add-on test suite repeats this against the vendored copy.
 */
const contract = path.resolve(__dirname, '../../../../../packages/package-apps/connector-blender/source/contract');

const findPython = (): string | undefined => {
  for (const candidate of ['python', 'python3', 'py']) {
    const probe = spawnSync(candidate, ['-I', '-c', 'import sys; print(sys.version_info >= (3, 10))'], {
      encoding: 'utf8',
      timeout: 15_000,
    });
    if (probe.status === 0 && probe.stdout.trim() === 'True') return candidate;
  }
  return undefined;
};

const python = findPython();

describe('Python mirror of the path gate', () => {
  it.skipIf(python === undefined)('gives every answer in the shared vectors', () => {
    const run = spawnSync(python ?? 'python', ['-I', path.join(contract, 'run_path_gate_vectors.py')], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    const summary = JSON.parse(run.stdout.trim().split('\n').pop() ?? '{}') as {
      total: number;
      failed: number;
      failures: unknown[];
    };
    expect(summary.failures).toEqual([]);
    expect(summary.failed).toBe(0);
    expect(summary.total).toBeGreaterThan(100);
    expect(run.status).toBe(0);
  });
});
