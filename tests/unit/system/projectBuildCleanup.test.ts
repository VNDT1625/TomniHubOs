import { execFileSync } from 'node:child_process';
import { access, mkdtemp, mkdir, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareProjectBuildCleanup } from '@/process/system/projectBuildCleanup';

const roots: string[] = [];
const git = (root: string, args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
async function fixture() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'tomny-build-clean-test-')));
  roots.push(root);
  git(root, ['init']);
  await writeFile(path.join(root, '.gitignore'), 'out/\n');
  const out = path.join(root, 'out');
  await mkdir(path.join(out, 'beta-pack'), { recursive: true });
  await mkdir(path.join(out, 'test-profile'));
  const old = path.join(out, 'beta-pack', 'Tomny.exe');
  const installer = path.join(out, 'Tomny-1.0.0-win-x64.rar');
  const data = path.join(out, 'test-profile', 'user.json');
  const fresh = path.join(out, 'Tomny-2.0.0-win-x64.exe');
  for (const file of [old, installer, data, fresh]) await writeFile(file, 'fixture');
  const past = new Date(Date.now() - 48 * 60 * 60_000);
  for (const file of [old, installer, data]) await utimes(file, past, past);
  return { root, old, installer, data, fresh };
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('explicit project build cleanup', () => {
  it('previews only old known ignored build artifacts and preserves profiles and fresh files', async () => {
    const f = await fixture();
    const plan = await prepareProjectBuildCleanup(f.root, () => true);
    expect(plan.candidateCount).toBe(2);
    expect(plan.groups.map(g => g.name).sort()).toEqual(['Tomny-1.0.0-win-x64.rar', 'beta-pack'].sort());
    await expect(access(f.old)).resolves.toBeUndefined();
    expect(await plan.execute()).toMatchObject({ removedFiles: 2, reclaimedBytes: 14 });
    await expect(access(f.old)).rejects.toThrow();
    await expect(access(f.data)).resolves.toBeUndefined();
    await expect(access(f.fresh)).resolves.toBeUndefined();
    await expect(plan.execute()).rejects.toThrow('STORAGE_CLEANUP_PLAN_INVALID');
  });
  it('refuses to delete when a build file becomes tracked after preview', async () => {
    const f = await fixture();
    const plan = await prepareProjectBuildCleanup(f.root, () => true);
    git(f.root, ['add', '-f', 'out/beta-pack/Tomny.exe']);
    await expect(plan.execute()).rejects.toThrow('TRACKED_BUILD_OUTPUT_PROTECTED');
    await expect(access(f.old)).resolves.toBeUndefined();
  });
  it('refuses revoked approval before execution', async () => {
    const f = await fixture();
    let active = true;
    const plan = await prepareProjectBuildCleanup(f.root, () => active);
    active = false;
    await expect(plan.execute()).rejects.toThrow('STORAGE_CLEANUP_CANCELLED');
    await expect(access(f.old)).resolves.toBeUndefined();
  });
  it('skips changed files rather than deleting stale plan entries', async () => {
    const f = await fixture();
    const plan = await prepareProjectBuildCleanup(f.root, () => true);
    await writeFile(f.old, 'changed after preview');
    expect(await plan.execute()).toMatchObject({ removedFiles: 1, skippedFiles: 1 });
    await expect(access(f.old)).resolves.toBeUndefined();
  });
});
