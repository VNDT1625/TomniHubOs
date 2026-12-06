import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createStorageCenterService } from './storageCenterService';

const exec = promisify(execFile);
const BUILD_DIRECTORIES = new Set(['beta-auth-fixed', 'beta-fixed', 'beta-pack', 'beta-update-000', 'beta-update-001', 'win-unpacked']);
const INSTALLER = /^(?:Tomny-[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9-]+)?\.(?:exe|rar|zip)(?:\.blockmap)?|tomny-web-smoke\.exe)$/i;
const canonical = (value: string) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);

/** Only known Tomny generated release artifacts, not profiles, models or arbitrary out contents. */
export function allowProjectBuildPath(relative: string, directory: boolean): boolean {
  const parts = relative.split(path.sep);
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..')) return false;
  if (BUILD_DIRECTORIES.has(parts[0])) return parts.length > 1 || directory;
  return !directory && parts.length === 1 && INSTALLER.test(parts[0]);
}

const git = async (root: string, args: string[]) =>
  (await exec('git', ['--no-optional-locks', '-C', root, ...args], {
    windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024, encoding: 'utf8',
  })).stdout.trim();

export async function verifyBuildRoot(root: string): Promise<string> {
  if (!path.isAbsolute(root) || canonical(await realpath(root)) !== canonical(root)) throw new Error('PROJECT_ROOT_UNSAFE');
  const actualRoot = await git(root, ['rev-parse', '--show-toplevel']);
  if (canonical(actualRoot) !== canonical(root)) throw new Error('PROJECT_ROOT_UNSAFE');
  const output = path.join(root, 'out');
  const st = await lstat(output);
  if (!st.isDirectory() || st.isSymbolicLink() || canonical(await realpath(output)) !== canonical(output)) throw new Error('BUILD_ROOT_UNSAFE');
  if (canonical(process.execPath).startsWith(canonical(output) + path.sep)) throw new Error('ACTIVE_BUILD_PROTECTED');
  // A tracked file anywhere under out makes this entire cleanup ineligible.
  if (await git(root, ['ls-files', '--', 'out'])) throw new Error('TRACKED_BUILD_OUTPUT_PROTECTED');
  if ((await git(root, ['check-ignore', '--', 'out'])) !== 'out') throw new Error('BUILD_OUTPUT_NOT_IGNORED');
  return output;
}

/** No deletion at discovery time. Main must obtain native approval before executing the plan. */
export async function prepareProjectBuildCleanup(root: string, isActive: () => boolean) {
  const output = await verifyBuildRoot(root);
  const service = createStorageCenterService({
    roots: [{ id: 'project-build-artifacts', category: 'technicalCache', label: 'Ignored release builds', path: output,
      management: 'ttl-managed', retentionDays: 1, allowPath: allowProjectBuildPath }],
    isActive,
    maxFilesPerRoot: 100_000,
  });
  const plan = await service.previewCleanup();
  const groups = new Map<string, { files: number; bytes: number }>();
  for (const file of plan.candidates) {
    const name = file.relativePath.split(path.sep)[0];
    const group = groups.get(name) ?? { files: 0, bytes: 0 };
    group.files += 1;
    group.bytes += file.bytes;
    groups.set(name, group);
  }
  return {
    output,
    groups: [...groups].map(([name, info]) => ({ name, ...info })),
    reclaimableBytes: plan.reclaimableBytes,
    candidateCount: plan.candidates.length,
    execute: async () => {
      if (!isActive()) throw new Error('STORAGE_CLEANUP_CANCELLED');
      if (canonical(await verifyBuildRoot(root)) !== canonical(output) || !isActive()) throw new Error('STORAGE_CLEANUP_CHANGED');
      return service.runCleanup({ planId: plan.planId });
    },
  };
}
