import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedSceneAsset } from '@/process/scene3d/sceneAssetService';
import { publishSceneAssets, startSceneAssetServer, stopSceneAssetServer } from '@/process/scene3d/sceneAssetServer';
import { buildMinimalGlb } from './glbHelpers';

const roots: string[] = [];

afterEach(async () => {
  await stopSceneAssetServer();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  vi.restoreAllMocks();
});

describe('sceneAssetServer loopback HTTP delivery', () => {
  it('serves verified GLBs over 127.0.0.1 with GET, HEAD, byte ranges, and strict host/method guards', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'tomni-scene-srv-'));
    roots.push(root);
    const glb = buildMinimalGlb({ asset: { version: '2.0' }, nodes: [{ name: 'ball' }] });
    const filePath = path.join(root, 'physics.ball.glb');
    await writeFile(filePath, glb);

    const asset: ResolvedSceneAsset = {
      id: 'physics.ball',
      filePath,
      bytes: glb.byteLength,
      sha256: createHash('sha256').update(glb).digest('hex'),
      triangles: 24,
    };

    const baseUrl = await startSceneAssetServer();
    expect(baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const urls = publishSceneAssets([asset]);
    const assetUrl = urls['physics.ball'];
    expect(assetUrl).toBeDefined();

    const full = await fetch(assetUrl);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('model/gltf-binary');
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await full.arrayBuffer())).toEqual(glb);

    const head = await fetch(assetUrl, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(glb.byteLength));
    expect((await head.arrayBuffer()).byteLength).toBe(0);

    const partial = await fetch(assetUrl, { headers: { Range: 'bytes=0-11' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(`bytes 0-11/${glb.byteLength}`);
    expect(Buffer.from(await partial.arrayBuffer())).toEqual(glb.subarray(0, 12));

    const suffix = await fetch(assetUrl, { headers: { Range: 'bytes=-8' } });
    expect(suffix.status).toBe(206);
    expect(Buffer.from(await suffix.arrayBuffer())).toEqual(glb.subarray(glb.byteLength - 8));

    const badRange = await fetch(assetUrl, { headers: { Range: `bytes=${glb.byteLength + 10}-` } });
    expect(badRange.status).toBe(416);

    const postDenied = await fetch(assetUrl, { method: 'POST' });
    expect(postDenied.status).toBe(403);

    const missingAsset = await fetch(assetUrl.replace('physics.ball', 'physics.unknown'));
    expect(missingAsset.status).toBe(404);
  });
});

describe('sceneAssetBridge IPC registration', () => {
  it('registers resolve, status, and prefetch handlers on ipcBridge.sceneAsset', async () => {
    const handlers = new Map<string, (params?: unknown) => Promise<unknown>>();
    vi.doMock('@/common', () => ({
      ipcBridge: {
        sceneAsset: {
                    hdriResolve:{provider:(fn:(p?:unknown)=>Promise<unknown>)=>handlers.set('hdriResolve',fn)},
          hdriProgress:{provider:(fn:(p?:unknown)=>Promise<unknown>)=>handlers.set('hdriProgress',fn)},
          hdriRelease:{provider:(fn:(p?:unknown)=>Promise<unknown>)=>handlers.set('hdriRelease',fn)},
          resolve: { provider: (fn: (p?: unknown) => Promise<unknown>) => handlers.set('resolve', fn) },
                    progress: {provider:(fn:(p?:unknown)=>Promise<unknown>)=>handlers.set('progress',fn)},
          release: {provider:(fn:(p?:unknown)=>Promise<unknown>)=>handlers.set('release',fn)},
          status: { provider: (fn: (p?: unknown) => Promise<unknown>) => handlers.set('status', fn) },
          prefetch: { provider: (fn: (p?: unknown) => Promise<unknown>) => handlers.set('prefetch', fn) },
        },
      },
    }));

    const { initSceneAssetBridge } = await import('@/process/scene3d/sceneAssetBridge');
    initSceneAssetBridge();

    expect([...handlers.keys()].toSorted()).toEqual(['hdriProgress','hdriRelease','hdriResolve','prefetch','progress','release','resolve','status']);

    const status = (await handlers.get('status')!()) as { packs: unknown[] };
    expect(Array.isArray(status.packs)).toBe(true);

    const resolvedEmpty = (await handlers.get('resolve')!({ assetIds: ['../evil'] })) as { assets: unknown[] };
    expect(resolvedEmpty.assets).toEqual([]);

    const prefetchedEmpty = (await handlers.get('prefetch')!({ assetIds: ['../evil'] })) as { prefetched: unknown[] };
    expect(prefetchedEmpty.prefetched).toEqual([]);

    // Silence unused mkdir import warning if not used
    expect(typeof mkdir).toBe('function');
  });
});
