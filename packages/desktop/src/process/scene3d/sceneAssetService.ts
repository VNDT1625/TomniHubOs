/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { getPlatformServices } from '@/common/platform';
import { FIRST_PARTY_PACKAGE_TRUSTED_KEYS } from '@/common/packages/catalog';
import {
  DEV_SCENE_CATALOG,
  findSceneAsset,
  sceneAssetLod,
  type SceneAssetCatalog,
  type SceneAssetPackEntry,
} from '@/common/scene3d/catalog';
import { validateGlbSafety } from './glbSafety';
import {isDynamicSceneAssetId} from '@/common/scene3d/dynamicSources';
import {findSceneRemoteSource} from '@/common/scene3d/remoteSources';
import {downloadRemoteSceneAsset} from './remoteSceneAsset';
import {joinSceneTransfer,type SceneTransfer} from './sceneTransfer';
import { SceneAssetCache, type SceneCacheStats } from './sceneAssetCache';
import {
  downloadAndInstallScenePack,
  normalizeSceneSha256,
  parseSceneAssetManifest,
  type SceneAssetManifest,
  type SceneAssetManifestEntry,
} from './sceneAssetPack';

export { parseSceneAssetManifest, type SceneAssetManifest, type SceneAssetManifestEntry } from './sceneAssetPack';

const MAX_ASSETS = 24;
const ID_PATTERN = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/u;

export type ResolvedSceneAsset = Readonly<{
  id: string;
  filePath: string;
  bytes: number;
    triangles: number;
  reference?: import('@/common/scene3d/catalog').SceneAssetEntry['reference'];
}>;

export type SceneAssetPackStatus = Readonly<{
  id: string;
  version: string;
  title: string;
  bytes: number;
  cached: boolean;
  cachedAssets: number;
}>;

export type SceneAssetServiceStatus = Readonly<{
  totalBytes: number;
  entryCount: number;
  quotaBytes: number;
  packs: SceneAssetPackStatus[];
}>;

export type ResolveSceneAssetOptions = Readonly<{
  cache?: SceneAssetCache;
  trustedKeys?: Readonly<Record<string, string>>;
  allowLocalDevelopment?: boolean;
  fetchImpl?: typeof fetch;
  offline?: boolean;
    pinned?: boolean;
  transient?: boolean;
   signal?:AbortSignal;
  onProgress?: (id:string,loaded:number,total:number|null,phase:'download'|'verify'|'ready')=>void;
}>;

let defaultCache: SceneAssetCache | null = null;
const inFlightPackInstalls = new WeakMap<SceneAssetCache,Map<string,SceneTransfer<void>>>();

/** Development pack root. Release packs resolve through the signed catalog + cache instead. */
export const resolveSceneAssetDevRoot = (): string => {
  const override = process.env.TOMNI_SCENE_DEV_ASSETS?.trim();
  return override && override.length > 0 ? path.resolve(override) : path.join(process.cwd(), '.tmp', 'scene-assets');
};

export const resolveSceneAssetCacheRoot = (): string => {
  const override = process.env.TOMNI_SCENE_CACHE_DIR?.trim();
  if (override && override.length > 0) return path.resolve(override);
  return path.join(getPlatformServices().paths.getDataDir(), 'scene-assets');
};

export const getDefaultSceneAssetCache = (): SceneAssetCache => {
  defaultCache ??= new SceneAssetCache(resolveSceneAssetCacheRoot());
  return defaultCache;
};

const hashFile = (filePath: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });

const verified = new Map<string, string>();

const verifyDevFile = async (
  filePath: string,
  expected: SceneAssetManifestEntry
): Promise<ResolvedSceneAsset | null> => {
  const info = await stat(filePath);
  if (!info.isFile() || info.size !== expected.bytes) return null;
  const key = `${filePath}:${info.size}:${info.mtimeMs}`;
  const cached = verified.get(key);
  if (cached === expected.sha256) {
    return { id: expected.id, filePath, bytes: expected.bytes, triangles: expected.triangles };
  }
  const bytes = await readFile(filePath);
  const hash = await hashFile(filePath);
  if (hash !== expected.sha256 || !validateGlbSafety(bytes).ok) {
    verified.delete(key);
    return null;
  }
  verified.set(key, hash);
  return { id: expected.id, filePath, bytes: expected.bytes, triangles: expected.triangles };
};

const loadDevManifest = async (packDir: string): Promise<SceneAssetManifest | null> => {
  try {
    return parseSceneAssetManifest(JSON.parse(await readFile(path.join(packDir, 'manifest.json'), 'utf8')));
  } catch {
    return null;
  }
};

const resolveFromDevPack = async (
  entries: readonly NonNullable<ReturnType<typeof findSceneAsset>>[],
  pack: string,
  version: string,
  devRoot: string
): Promise<ResolvedSceneAsset[] | null> => {
  const packDir = path.join(devRoot, pack, version === '0.1.0-dev' ? '' : version);
  const manifest = await loadDevManifest(packDir);
  if (!manifest || manifest.pack !== pack || manifest.version !== version) return null;

  const resolvedBase = path.resolve(packDir);
  const checks = await Promise.all(
    entries.map(async (entry) => {
      const lod = sceneAssetLod(entry);
      if (!lod?.devFile) return null;
      const expected = manifest.assets.find((asset) => asset.id === entry.id);
            if (!expected || expected.file !== lod.devFile || expected.triangles !== lod.triangles || (lod.hash && normalizeSceneSha256(lod.hash)!==expected.sha256) || (lod.bytes!==undefined && lod.bytes!==expected.bytes)) return null;
      const filePath = path.resolve(packDir, expected.file);
      if (!filePath.startsWith(`${resolvedBase}${path.sep}`)) return null;
      return verifyDevFile(filePath, expected);
    })
  );
  return checks.every((asset): asset is ResolvedSceneAsset => Boolean(asset)) ? checks : null;
};

const resolveFromCache = async (
  entries: readonly NonNullable<ReturnType<typeof findSceneAsset>>[],
  cache: SceneAssetCache
): Promise<ResolvedSceneAsset[] | null> => {
  const hits = await Promise.all(
    entries.map(async (entry) => {
      const lod = sceneAssetLod(entry);
      if (!lod) return null;
      const expectedHash = lod.hash ? (normalizeSceneSha256(lod.hash) ?? undefined) : undefined;
      const hit = await cache.get({
        pack: entry.pack,
        version: entry.version,
        assetId: entry.id,
        lodLevel: lod.level,
        expectedSha256: expectedHash,
      });
      return hit ? { id: entry.id, filePath: hit.filePath, bytes: hit.bytes, triangles: hit.triangles } : null;
    })
  );
  return hits.every((item): item is ResolvedSceneAsset => Boolean(item)) ? hits : null;
};

const ensureSignedPackInstalled = async (
  packEntry: SceneAssetPackEntry,
  options: ResolveSceneAssetOptions
): Promise<void> => {
  options.signal?.throwIfAborted();
  const key = `${packEntry.id}@${packEntry.version}`;
  const cache = options.cache ?? getDefaultSceneAssetCache();
  let pending=inFlightPackInstalls.get(cache);if(!pending){pending=new Map();inFlightPackInstalls.set(cache,pending);}
  const existing=pending.get(key);if(existing&&!existing.controller.signal.aborted)return joinSceneTransfer(existing,options.signal);
  const state:SceneTransfer<void>={controller:new AbortController(),consumers:0,promise:null!};
  const trustedKeys = options.trustedKeys ?? FIRST_PARTY_PACKAGE_TRUSTED_KEYS;
  state.promise = downloadAndInstallScenePack({
    packEntry,
    trustedKeys,
    cache,
    allowLocalDevelopment: options.allowLocalDevelopment,
    fetchImpl: options.fetchImpl,
    pinned: options.pinned,
    signal:state.controller.signal,
  }).then((): void => undefined).finally(()=>{if(pending.get(key)===state)pending.delete(key);});
  pending.set(key,state);
  await joinSceneTransfer(state,options.signal);
};

const isSceneOffline = (options: ResolveSceneAssetOptions): boolean =>
  options.offline === true || process.env.TOMNI_SCENE_OFFLINE === '1';

/**
 * Resolves renderer-requested asset ids to verified local files. The renderer
 * never supplies a path, URL, hash, or byte count: all of those come from the
 * host catalog, local LRU cache, or signed pack manifest.
 */
export const resolveSceneAssets = async (
  rawIds: unknown,
  catalog: SceneAssetCatalog = DEV_SCENE_CATALOG,
  devRoot: string = resolveSceneAssetDevRoot(),
  options: ResolveSceneAssetOptions = {}
): Promise<ResolvedSceneAsset[]> => {
  options.signal?.throwIfAborted();
  if (!Array.isArray(rawIds) || rawIds.length < 1 || rawIds.length > MAX_ASSETS) return [];
  const ids = [...new Set(rawIds.filter((id): id is string => typeof id === 'string' && ID_PATTERN.test(id)))];
  if (ids.length === 0 || ids.length !== new Set(rawIds).size) return [];
    if(ids.some(isDynamicSceneAssetId))return []; // Dynamic sources require a scoped scene lease.
  const entries = ids.map((id) => findSceneAsset(catalog, id));
  if (entries.some((entry) => !entry)) return [];
  const validEntries = entries as readonly NonNullable<(typeof entries)[number]>[];

  const grouped = new Map<string, NonNullable<(typeof entries)[number]>[]>();
  for (const entry of validEntries) {
    const key = `${entry.pack}/${entry.version}`;
    const list = grouped.get(key);
    if (list) list.push(entry);
    else grouped.set(key, [entry]);
  }

  const cache = options.cache ?? getDefaultSceneAssetCache();
  const byId = new Map<string, ResolvedSceneAsset>();

  const groupResults = await Promise.all(
    [...grouped.entries()].map(async ([packKey, groupEntries]) => {
      const [pack, version] = packKey.split('/');

            // Reviewed remote models use full quality only. Scene leases deliberately
      // skip development copies so closing and reopening exercises real downloads.
      if(groupEntries.every(entry=>findSceneRemoteSource(entry.id,entry.version))&&options.transient){
        return await Promise.all(groupEntries.map(async entry=>{
          const source=findSceneRemoteSource(entry.id,entry.version)!;
          const cached=await resolveFromCache([entry],cache);
           options.signal?.throwIfAborted();
          if(cached){options.onProgress?.(entry.id,source.bytes,source.bytes,'ready');return cached[0];}
          if(isSceneOffline(options))throw new Error('Offline scene model unavailable');
          options.onProgress?.(entry.id,0,source.bytes,'download');
          const hit=await downloadRemoteSceneAsset(entry,cache,loaded=>options.onProgress?.(entry.id,loaded,source.bytes,loaded===source.bytes?'verify':'download'),options.fetchImpl,options.signal);
          options.onProgress?.(entry.id,source.bytes,source.bytes,'ready');
          return {id:entry.id,filePath:hit.filePath,bytes:hit.bytes,triangles:hit.triangles};
        }));
      }
      // 1. Try local development pack when present and valid (dev tampering always invalidates immediately).
      const devResolved = await resolveFromDevPack(groupEntries, pack, version, devRoot);
       options.signal?.throwIfAborted();
      if (devResolved) return devResolved;

      // 2. Try verified LRU disk cache (enables offline playback when cached).
      const cached = await resolveFromCache(groupEntries, cache);
       options.signal?.throwIfAborted();
      if (cached) return cached;

      // 3. If online and catalog provides a signed `.tomny-assets` pack, download, verify, and cache.
      if (isSceneOffline(options)) return null;
            if(groupEntries.every(entry=>findSceneRemoteSource(entry.id,entry.version))){
        try{return await Promise.all(groupEntries.map(async entry=>{
          const hit=await downloadRemoteSceneAsset(entry,cache,()=>{},options.fetchImpl,options.signal);
          return {id:entry.id,filePath:hit.filePath,bytes:hit.bytes,triangles:hit.triangles};
        }));}catch{return null;}
      }
      const packEntry = catalog.packs?.find((item) => item.id === pack && item.version === version);
      if (!packEntry) return null;

      try {
        await ensureSignedPackInstalled(packEntry, options);
         options.signal?.throwIfAborted();
        return await resolveFromCache(groupEntries, cache);
      } catch {
        return null;
      }
    })
  );

  for (const items of groupResults) {
    if (!items) return [];
    for (const item of items) byId.set(item.id, item);
  }

  const ordered = ids.map((id) => byId.get(id)).filter((item): item is ResolvedSceneAsset => Boolean(item));
  return ordered.length === ids.length ? ordered : [];
};

/** Best-effort bounded prefetch for upcoming lesson/scene assets. */
export const prefetchSceneAssets = async (
  rawIds: unknown,
  catalog: SceneAssetCatalog = DEV_SCENE_CATALOG,
  devRoot: string = resolveSceneAssetDevRoot(),
  options: ResolveSceneAssetOptions = {}
): Promise<string[]> => {
  const resolved = await resolveSceneAssets(rawIds, catalog, devRoot, options);
  return resolved.map((asset) => asset.id);
};

/** Removes an installed pack from the local LRU cache (uninstall / rollback). */
export const removeSceneAssetPack = async (
  pack: string,
  version?: string,
  cache: SceneAssetCache = getDefaultSceneAssetCache()
): Promise<number> => cache.removePack(pack, version);

/** Pins or unpins a cached pack to protect it from LRU eviction. */
export const pinSceneAssetPack = async (
  pack: string,
  version: string,
  pinned: boolean,
  cache: SceneAssetCache = getDefaultSceneAssetCache()
): Promise<void> => cache.pinPack(pack, version, pinned);

/** Reports cache usage and installed pack status for diagnostics or Store UI. */
export const getSceneAssetStatus = async (
  catalog: SceneAssetCatalog = DEV_SCENE_CATALOG,
  cache: SceneAssetCache = getDefaultSceneAssetCache()
): Promise<SceneAssetServiceStatus> => {
  const stats: SceneCacheStats = await cache.stats();
  const packStatuses: SceneAssetPackStatus[] = (catalog.packs ?? []).map((pack) => {
    const packKey = `${pack.id}@${pack.version}`;
    const expectedAssets = catalog.assets.filter((asset) => asset.pack === pack.id && asset.version === pack.version);
    const cached = stats.packs.includes(packKey);
    return {
      id: pack.id,
      version: pack.version,
      title: pack.title,
      bytes: pack.bytes,
      cached,
      cachedAssets: cached ? expectedAssets.length : 0,
    };
  });
  return {
    totalBytes: stats.totalBytes,
    entryCount: stats.entryCount,
    quotaBytes: stats.quotaBytes,
    packs: packStatuses,
  };
};
