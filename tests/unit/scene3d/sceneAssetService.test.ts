import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SceneAssetCatalog } from '@/common/scene3d/catalog';
import { parseSceneAssetManifest, resolveSceneAssets } from '@/process/scene3d/sceneAssetService';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('scene asset manifest verification', () => {
  it('rejects manifests that contain paths or malformed hashes', () => {
    const base = {
      schemaVersion: 1,
      pack: 'physics.test',
      version: '0.1.0-dev',
      assets: [{ id: 'physics.test', file: 'asset.glb', bytes: 4, sha256: 'a'.repeat(64), triangles: 2 }],
    };
    expect(parseSceneAssetManifest(base)).not.toBeNull();
    expect(parseSceneAssetManifest({ ...base, assets: [{ ...base.assets[0], file: '../asset.glb' }] })).toBeNull();
    expect(parseSceneAssetManifest({ ...base, assets: [{ ...base.assets[0], sha256: 'invalid' }] })).toBeNull();
  });

  it('serves only files that match the catalog, manifest and SHA-256 digest', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomni-scene-assets-'));
    roots.push(root);
    const pack = 'physics.test';
    const directory = path.join(root, pack);
    await mkdir(directory, { recursive: true });
    const content = Buffer.from('safe-scene-asset');
    const digest = createHash('sha256').update(content).digest('hex');
    await writeFile(path.join(directory, 'asset.glb'), content);
    await writeFile(
      path.join(directory, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        pack,
        version: '0.1.0-dev',
        assets: [{ id: 'physics.test', file: 'asset.glb', bytes: content.length, sha256: digest, triangles: 12 }],
      })
    );
    const catalog: SceneAssetCatalog = {
      schemaVersion: 1,
      assets: [
        {
          id: 'physics.test',
          pack,
          version: '0.1.0-dev',
          kind: 'prop',
          bounds: [1, 1, 1],
          collider: { shape: 'none' },
          lods: [{ level: 0, devFile: 'asset.glb', triangles: 12 }],
        },
      ],
    };
    await expect(resolveSceneAssets(['physics.test'], catalog, root)).resolves.toMatchObject([
      { id: 'physics.test', bytes: content.length, triangles: 12 },
    ]);
    await writeFile(path.join(directory, 'asset.glb'), 'tampered');
    await expect(resolveSceneAssets(['physics.test'], catalog, root)).resolves.toEqual([]);
  });
});
