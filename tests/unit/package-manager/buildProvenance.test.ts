import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPackageBuildProvenance } from '../../../scripts/package-apps/buildProvenance';

const roots: string[] = [];

const git = (repositoryRoot: string, ...args: string[]): string =>
  execFileSync('git', ['-C', repositoryRoot, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const createCommittedRepository = async (): Promise<string> => {
  const repositoryRoot = await mkdtemp(path.join(os.tmpdir(), 'tomny-build-provenance-'));
  roots.push(repositoryRoot);
  git(repositoryRoot, 'init');
  git(repositoryRoot, 'config', 'user.name', 'Tomny Store Audit');
  git(repositoryRoot, 'config', 'user.email', 'store-audit@example.test');
  git(repositoryRoot, 'remote', 'add', 'origin', 'https://github.com/VNDT1625/TomniHubOs.git');
  await writeFile(path.join(repositoryRoot, 'source.txt'), 'committed source\n');
  git(repositoryRoot, 'add', 'source.txt');
  git(repositoryRoot, 'commit', '-m', 'provenance fixture');
  return repositoryRoot;
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((repositoryRoot) => rm(repositoryRoot, { recursive: true, force: true })));
});

describe('Store package build provenance', () => {
  it('records the actual repository, full commit, build time, builder and verification chain', async () => {
    const repositoryRoot = await createCommittedRepository();
    const provenance = createPackageBuildProvenance(repositoryRoot, 'store-audit-test-builder@1');

    expect(provenance).toMatchObject({
      sourceRepository: 'https://github.com/VNDT1625/TomniHubOs',
      commitHash: git(repositoryRoot, 'rev-parse', 'HEAD'),
      builder: 'store-audit-test-builder@1',
      verificationChain: [
        'source-repository-resolved',
        'commit-hash-resolved',
        'artifact-integrity-computed',
        'signature-verified',
      ],
    });
    expect(provenance.commitHash).toMatch(/^[0-9a-f]{40}$/u);
    expect(Number.isFinite(Date.parse(provenance.buildTime))).toBe(true);
  });

  it('refuses to attest a dirty source checkout', async () => {
    const repositoryRoot = await createCommittedRepository();
    await writeFile(path.join(repositoryRoot, 'uncommitted.txt'), 'not part of a commit\n');

    expect(() => createPackageBuildProvenance(repositoryRoot, 'store-audit-test-builder@1')).toThrow(
      /clean, committed source checkout/i
    );
  });
});
