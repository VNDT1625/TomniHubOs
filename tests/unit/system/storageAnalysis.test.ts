import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { analyzeStorageFolder, classifyStorageFile } from '@process/system/storageAnalysis';
let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'tomny-storage-test-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
describe('storage analysis', () => {
  it('classifies development directories and media', () => {
    expect(classifyStorageFile('project/node_modules/a.png')).toBe('development');
    expect(classifyStorageFile('movie.mp4')).toBe('video');
  });
  it('measures relative folder sizes and verifies content rather than size alone', async () => {
    await mkdir(path.join(root,'docs'));
    await writeFile(path.join(root,'docs','a.txt'), Buffer.alloc(2048, 1));
    await writeFile(path.join(root,'b.txt'), Buffer.alloc(2048, 1));
    await writeFile(path.join(root,'c.txt'), Buffer.alloc(2048, 2));
    const report = await analyzeStorageFolder(root);
    expect(report.files).toBe(3);
    expect(report.bytes).toBe(6144);
    expect(report.categories.find(c => c.category === 'documents')?.bytes).toBe(6144);
    expect(report.folders).toContainEqual({name:'docs',bytes:2048});
    expect(report.duplicateGroups).toHaveLength(1);
    expect(report.duplicateGroups[0].files).toHaveLength(2);
    expect(report.duplicatePotentialBytes).toBe(2048);
    expect(report.partial).toBe(false);
  });
  it('marks limited scans and unverified duplicate candidates as partial', async () => {
    await writeFile(path.join(root,'a'), Buffer.alloc(2048));
    await writeFile(path.join(root,'b'), Buffer.alloc(2048));
    expect((await analyzeStorageFolder(root,{maxEntries:1})).partial).toBe(true);
    const report = await analyzeStorageFolder(root,{maxHashBytes:0});
    expect(report.duplicatePartial).toBe(true);
    expect(report.duplicateGroups).toEqual([]);
  });
  it('does not traverse directory links', async () => {
    await mkdir(path.join(root,'actual'));
    await writeFile(path.join(root,'actual','a'), 'test');
    await symlink(path.join(root,'actual'),path.join(root,'link'), process.platform === 'win32' ? 'junction' : 'dir');
    const report = await analyzeStorageFolder(root);
    expect(report.files).toBe(1);
    expect(report.skipped).toBeGreaterThan(0);
  });
});
