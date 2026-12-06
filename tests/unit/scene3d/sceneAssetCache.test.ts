import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SceneAssetCache } from '@/process/scene3d/sceneAssetCache';
import { buildMinimalGlb } from './glbHelpers';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

describe('SceneAssetCache', () => {
  it('stores, re-verifies on read, and purges tampered cached GLBs', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomni-scene-cache-'));
    roots.push(root);
    const cache = new SceneAssetCache(root);
    const glb = buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'ball' }] });
    const digest = sha256(glb);

    await cache.put({
      pack: 'physics.basics',
      version: '1.0.0',
      assetId: 'physics.ball',
      lodLevel: 0,
      bytes: glb,
      sha256: digest,
      triangles: 42,
    });

    const hit = await cache.get({
      pack: 'physics.basics',
      version: '1.0.0',
      assetId: 'physics.ball',
      expectedSha256: digest,
    });
    expect(hit).not.toBeNull();
    expect(hit?.bytes).toBe(glb.byteLength);
    expect(hit?.triangles).toBe(42);

    // Tamper with cached file -> must purge and return null
    await writeFile(hit!.filePath, buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'evil' }] }));
    const tampered = await cache.get({
      pack: 'physics.basics',
      version: '1.0.0',
      assetId: 'physics.ball',
      expectedSha256: digest,
    });
    expect(tampered).toBeNull();
    expect((await cache.stats()).entryCount).toBe(0);
  });

  it('evicts least-recently-used unpinned entries while preserving pinned packs', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomni-scene-lru-'));
    roots.push(root);

    const a = buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'a'.repeat(400) }] });
    const b = buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'b'.repeat(400) }] });
    const c = buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'c'.repeat(400) }] });
    const quota = a.byteLength + b.byteLength + 64; // fits 2 entries, not 3
    const cache = new SceneAssetCache(root, quota);

    await cache.put({
      pack: 'pack.pinned',
      version: '1.0.0',
      assetId: 'physics.a',
      bytes: a,
      sha256: sha256(a),
      triangles: 10,
      pinned: true,
    });
    await cache.put({
      pack: 'pack.old',
      version: '1.0.0',
      assetId: 'physics.b',
      bytes: b,
      sha256: sha256(b),
      triangles: 10,
    });
    await cache.put({
      pack: 'pack.new',
      version: '1.0.0',
      assetId: 'physics.c',
      bytes: c,
      sha256: sha256(c),
      triangles: 10,
    });

    expect(await cache.get({ pack: 'pack.pinned', version: '1.0.0', assetId: 'physics.a' })).not.toBeNull();
    expect(await cache.get({ pack: 'pack.old', version: '1.0.0', assetId: 'physics.b' })).toBeNull();
    expect(await cache.get({ pack: 'pack.new', version: '1.0.0', assetId: 'physics.c' })).not.toBeNull();

    const removed = await cache.removePack('pack.pinned', '1.0.0');
    expect(removed).toBe(1);
    expect(await cache.get({ pack: 'pack.pinned', version: '1.0.0', assetId: 'physics.a' })).toBeNull();
  });

  it('rejects unsafe path segments', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomni-scene-seg-'));
    roots.push(root);
    const cache = new SceneAssetCache(root);
    const glb = buildMinimalGlb();
    await expect(
      cache.put({
        pack: '../evil',
        version: '1.0.0',
        assetId: 'physics.ball',
        bytes: glb,
        sha256: sha256(glb),
        triangles: 2,
      })
    ).rejects.toThrow();
    await expect(cache.get({ pack: '../evil', version: '1.0.0', assetId: 'physics.ball' })).resolves.toBeNull();
  });
});
