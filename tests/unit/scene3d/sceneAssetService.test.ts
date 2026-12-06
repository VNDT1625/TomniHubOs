import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import {existsSync,readFileSync} from 'node:fs';
import {DEV_SCENE_CATALOG} from '@/common/scene3d/catalog';
import {validateGlbSafety} from '@/process/scene3d/glbSafety';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import type { SceneAssetCatalog, SceneAssetPackEntry } from '@/common/scene3d/catalog';
import { SceneAssetCache } from '@/process/scene3d/sceneAssetCache';
import { sceneAssetPackSignaturePayload } from '@/process/scene3d/sceneAssetPack';
import {
  getSceneAssetStatus,
  parseSceneAssetManifest,
  pinSceneAssetPack,
  prefetchSceneAssets,
  removeSceneAssetPack,
  resolveSceneAssets,
} from '@/process/scene3d/sceneAssetService';
import { buildMinimalGlb } from './glbHelpers';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

describe('scene asset manifest verification', () => {
  it.skipIf(!existsSync(path.resolve('.tmp/scene-assets/space.nasa/space.saturnv.glb')))('verifies the downloaded NASA reference model through the existing host resolver',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-nasa-cache-'));
    roots.push(root);
    const bytes=readFileSync(path.resolve('.tmp/scene-assets/space.nasa/space.saturnv.glb'));
    expect(validateGlbSafety(bytes)).toMatchObject({ok:true});
    await expect(resolveSceneAssets(['space.saturnv'],DEV_SCENE_CATALOG,path.resolve('.tmp/scene-assets'),{cache:new SceneAssetCache(root),offline:true})).resolves.toMatchObject([{id:'space.saturnv',bytes:918532,triangles:34814}]);
  });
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

  it('serves only files that match the catalog, manifest, SHA-256 digest, and GLB safety', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomni-scene-assets-'));
    const cacheDir = await mkdtemp(path.join(tmpdir(), 'tomni-scene-cache-'));
    roots.push(root, cacheDir);
    const cache = new SceneAssetCache(cacheDir);
    const pack = 'physics.test';
    const directory = path.join(root, pack);
    await mkdir(directory, { recursive: true });
    const content = buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'test' }] });
    const digest = sha256(content);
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
    await expect(resolveSceneAssets(['physics.test'], catalog, root, { cache })).resolves.toMatchObject([
      { id: 'physics.test', bytes: content.length, triangles: 12 },
    ]);
    await writeFile(path.join(directory, 'asset.glb'), 'tampered');
    await expect(resolveSceneAssets(['physics.test'], catalog, root, { cache })).resolves.toEqual([]);
  });

  it('downloads signed packs once, serves cached offline thereafter, and supports status/pin/remove', async () => {
    const devRoot = await mkdtemp(path.join(tmpdir(), 'tomni-scene-empty-dev-'));
    const cacheDir = await mkdtemp(path.join(tmpdir(), 'tomni-scene-cache-'));
    roots.push(devRoot, cacheDir);
    const cache = new SceneAssetCache(cacheDir);

    const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const glb = buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'ball' }] });
    const glbHash = sha256(glb);
    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify({
        schemaVersion: 1,
        pack: 'physics.store',
        version: '1.0.0',
        assets: [
          { id: 'physics.ball', file: 'physics.ball.glb', bytes: glb.byteLength, sha256: glbHash, triangles: 24 },
        ],
      })
    );
    zip.file('physics.ball.glb', glb);
    const archive = await zip.generateAsync({ type: 'nodebuffer' });

    const basePack: Omit<SceneAssetPackEntry, 'signature'> = {
      id: 'physics.store',
      version: '1.0.0',
      title: 'Store Physics Pack',
      bytes: archive.byteLength,
      hash: sha256(archive),
      keyId: 'store-key-1',
      url: 'http://127.0.0.1:42000/physics.store.tomny-assets',
      license: 'CC-BY-4.0',
      attribution: 'Tomny',
    };
    const packEntry: SceneAssetPackEntry = {
      ...basePack,
      signature: sign(
        null,
        Buffer.from(sceneAssetPackSignaturePayload({ ...basePack, signature: '' })),
        privateKey
      ).toString('base64'),
    };
    const catalog: SceneAssetCatalog = {
      schemaVersion: 1,
      packs: [packEntry],
      assets: [
        {
          id: 'physics.ball',
          pack: 'physics.store',
          version: '1.0.0',
          kind: 'prop',
          bounds: [1, 1, 1],
          collider: { shape: 'ball', radius: 0.5 },
          lods: [{ level: 0, hash: glbHash, bytes: glb.byteLength, triangles: 24 }],
        },
      ],
    };

    // Offline before download -> returns []
    await expect(resolveSceneAssets(['physics.ball'], catalog, devRoot, { cache, offline: true })).resolves.toEqual([]);

    // Online prefetch downloads and caches
    let fetchCalls = 0;
    const prefetched = await prefetchSceneAssets(['physics.ball'], catalog, devRoot, {
      cache,
      trustedKeys: { 'store-key-1': publicKey },
      allowLocalDevelopment: true,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(new Uint8Array(archive), { status: 200 });
      },
    });
    expect(prefetched).toEqual(['physics.ball']);
    expect(fetchCalls).toBe(1);

    // Offline second time -> hits verified disk cache
    const offlineHit = await resolveSceneAssets(['physics.ball'], catalog, devRoot, { cache, offline: true });
    expect(offlineHit).toHaveLength(1);
    expect(offlineHit[0].id).toBe('physics.ball');

    const status = await getSceneAssetStatus(catalog, cache);
    expect(status.entryCount).toBe(1);
    expect(status.packs[0]).toMatchObject({ id: 'physics.store', cached: true, cachedAssets: 1 });

    await pinSceneAssetPack('physics.store', '1.0.0', true, cache);
    expect(await removeSceneAssetPack('physics.store', '1.0.0', cache)).toBe(1);
    expect((await getSceneAssetStatus(catalog, cache)).packs[0].cached).toBe(false);
  });
});
