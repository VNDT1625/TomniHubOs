import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashPolicyBytes } from '@process/connectors/blender/policy/opsPolicyLoader';

/**
 * Runs the Python mirror of the operator policy against the same vectors the TypeScript classifier passes, and checks
 * both sides hash the signed file identically. Skipped (and said so) when no Python 3.10+ is installed; the add-on
 * test suite repeats this against the vendored copies.
 */
const source = path.resolve(__dirname, '../../../../../packages/package-apps/connector-blender/source');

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

describe('Python mirror of the operator policy', () => {
  it.skipIf(python === undefined)('gives every answer in the shared vectors and hashes the file the same way', () => {
    const run = spawnSync(python ?? 'python', ['-I', path.join(source, 'contract/run_ops_policy_vectors.py')], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    const summary = JSON.parse(run.stdout.trim().split('\n').pop() ?? '{}') as {
      total: number;
      failed: number;
      failures: unknown[];
      policySha256: string;
      policyVersion: number;
    };
    expect(summary.failures).toEqual([]);
    expect(summary.failed).toBe(0);
    expect(summary.total).toBeGreaterThan(300);
    expect(summary.policySha256).toBe(hashPolicyBytes(readFileSync(path.join(source, 'policy/ops-policy.json'))));
    expect(summary.policyVersion).toBe(1);
    expect(run.status).toBe(0);
  });
});
