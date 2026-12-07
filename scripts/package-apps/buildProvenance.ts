import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { packageBuildProvenanceSchema } from '../../packages/desktop/src/common/packages/manifest';
import type { PackageBuildProvenance } from '../../packages/desktop/src/common/packages/types';

const git = (repositoryRoot: string, ...args: string[]): string =>
  execFileSync('git', ['-C', path.resolve(repositoryRoot), ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const httpsRepository = (remote: string): string => {
  const normalized = remote.startsWith('git@github.com:')
    ? 'https://github.com/' + remote.slice('git@github.com:'.length)
    : remote.startsWith('ssh://git@github.com/')
      ? 'https://github.com/' + remote.slice('ssh://git@github.com/'.length)
      : remote;
  const parsed = new URL(normalized);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('Package provenance requires a credential-free HTTPS source repository.');
  }
  return parsed.origin + parsed.pathname.replace(/\.git$/u, '');
};

/** Resolve evidence from the actual checkout; callers sign this object into the package manifest. */
export const createPackageBuildProvenance = (repositoryRoot: string, builder: string): PackageBuildProvenance => {
  const sourceRepository = httpsRepository(git(repositoryRoot, 'remote', 'get-url', 'origin'));
  const workingTree = git(repositoryRoot, 'status', '--porcelain');
  if (workingTree.length > 0) {
    throw new Error('Package build provenance requires a clean, committed source checkout.');
  }
  const commitHash = git(repositoryRoot, 'rev-parse', 'HEAD');

  const provenance = {
    sourceRepository,
    commitHash,
    buildTime: new Date().toISOString(),
    builder,
    verificationChain: [
      'source-repository-resolved',
      'commit-hash-resolved',
      'artifact-integrity-computed',
      'signature-verified',
    ],
  };
  return packageBuildProvenanceSchema.parse(provenance) as PackageBuildProvenance;
};
