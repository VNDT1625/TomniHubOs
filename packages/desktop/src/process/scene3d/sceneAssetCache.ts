/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { validateGlbSafety } from './glbSafety';
import {DYNAMIC_SCENE_PACK,MAX_DYNAMIC_SCENE_BYTES,isDynamicSceneAssetId} from '@/common/scene3d/dynamicSources';
const safetyOptions=(pack:string,id:string)=>pack===DYNAMIC_SCENE_PACK&&isDynamicSceneAssetId(id)?{maxBytes:MAX_DYNAMIC_SCENE_BYTES,maxTexturePixels:24*1024*1024}:{};

export const DEFAULT_SCENE_CACHE_QUOTA_BYTES = 512 * 1024 * 1024;
const SAFE_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
const HASH_PATTERN = /^[a-f0-9]{64}$/u;
const INDEX_FILE = 'index.json';

export type SceneCacheEntry = Readonly<{
  key: string;
  pack: string;
  version: string;
  assetId: string;
  lodLevel: number;
  relativePath: string;
  sha256: string;
  bytes: number;
  triangles: number;
  lastAccessedAt: number;
  pinned: boolean;
}>;

type CacheIndex = {
  schemaVersion: 1;
  entries: Record<string, SceneCacheEntry>;
};

export type SceneCacheHit = Readonly<{
  filePath: string;
  bytes: number;
  sha256: string;
  triangles: number;
}>;

export type SceneCacheStats = Readonly<{
  totalBytes: number;
  entryCount: number;
  quotaBytes: number;
  packs: readonly string[];
}>;

const sha256Hex = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

const entryKey = (pack: string, version: string, assetId: string, lodLevel: number): string =>
  `${pack}@${version}/${assetId}/l${lodLevel}`;

const validateSegments = (pack: string, version: string, assetId: string, lodLevel: number): boolean =>
  SAFE_SEGMENT.test(pack) &&
  SAFE_SEGMENT.test(version) &&
  SAFE_SEGMENT.test(assetId) &&
  Number.isInteger(lodLevel) &&
  lodLevel >= 0 &&
  lodLevel <= 4;

/**
 * Disk LRU cache for verified 3D scene assets under `userData/scene-assets`.
 * Every read re-verifies SHA-256 and GLB safety; corrupt files are purged.
 */
export class SceneAssetCache {
  private readonly rootDir: string;
  private readonly quotaBytes: number;
  private indexCache: CacheIndex | null = null;
    private writeQueue: Promise<void> = Promise.resolve();
  private readonly activeKeys = new Map<string,number>();

  retain(params:{pack:string;version:string;assetId:string;lodLevel?:number}):()=>Promise<void>{
    const key=entryKey(params.pack,params.version,params.assetId,params.lodLevel??0);
    this.activeKeys.set(key,(this.activeKeys.get(key)??0)+1);
    let released=false;
    return async()=>{
      if(released)return;
      released=true;
      const count=(this.activeKeys.get(key)??1)-1;
      if(count>0){this.activeKeys.set(key,count);return;}
      this.activeKeys.delete(key);
      await this.enqueue(async()=>{
        if(this.activeKeys.has(key))return;
        const index=await this.loadIndex();
        const entry=index.entries[key];
        if(entry&&!entry.pinned)await this.deleteEntryLocked(index,key);
      });
    };
  }

  constructor(rootDir: string, quotaBytes: number = DEFAULT_SCENE_CACHE_QUOTA_BYTES) {
    this.rootDir = path.resolve(rootDir);
    this.quotaBytes = Math.max(1024, quotaBytes);
  }

  private async loadIndex(): Promise<CacheIndex> {
    if (this.indexCache) return this.indexCache;
    try {
      const raw = JSON.parse(await readFile(path.join(this.rootDir, INDEX_FILE), 'utf8')) as unknown;
      if (
        raw !== null &&
        typeof raw === 'object' &&
        (raw as CacheIndex).schemaVersion === 1 &&
        typeof (raw as CacheIndex).entries === 'object' &&
        (raw as CacheIndex).entries !== null
      ) {
        this.indexCache = { schemaVersion: 1, entries: { ...(raw as CacheIndex).entries } };
        return this.indexCache;
      }
    } catch {
      // Missing or invalid index starts clean.
    }
    this.indexCache = { schemaVersion: 1, entries: {} };
    return this.indexCache;
  }

  private async saveIndex(index: CacheIndex): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
    const target = path.join(this.rootDir, INDEX_FILE);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(index, null, 2), 'utf8');
    await rename(tmp, target);
    this.indexCache = index;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(fn, fn);
    this.writeQueue = run.then(
      (): void => undefined,
      (): void => undefined
    );
    return run;
  }

  private resolveEntryPath(relativePath: string): string | null {
    const resolved = path.resolve(this.rootDir, relativePath);
    const rootPrefix = this.rootDir.endsWith(path.sep) ? this.rootDir : `${this.rootDir}${path.sep}`;
    return resolved.startsWith(rootPrefix) ? resolved : null;
  }

  async get(
    params: Readonly<{
      pack: string;
      version: string;
      assetId: string;
      lodLevel?: number;
      expectedSha256?: string;
    }>
  ): Promise<SceneCacheHit | null> {
    const lodLevel = params.lodLevel ?? 0;
    if (!validateSegments(params.pack, params.version, params.assetId, lodLevel)) return null;
    const key = entryKey(params.pack, params.version, params.assetId, lodLevel);
    return this.enqueue(async () => {
      const index = await this.loadIndex();
      const entry = index.entries[key];
      if (!entry) return null;
      if (params.expectedSha256 && entry.sha256 !== params.expectedSha256) {
        await this.deleteEntryLocked(index, key);
        return null;
      }
      const filePath = this.resolveEntryPath(entry.relativePath);
      if (!filePath) {
        await this.deleteEntryLocked(index, key);
        return null;
      }
      try {
        const info = await stat(filePath);
        if (!info.isFile() || info.size !== entry.bytes) {
          await this.deleteEntryLocked(index, key);
          return null;
        }
        const bytes = await readFile(filePath);
        const digest = sha256Hex(bytes);
        if (digest !== entry.sha256 || !validateGlbSafety(bytes,safetyOptions(params.pack,params.assetId)).ok) {
          await this.deleteEntryLocked(index, key);
          return null;
        }
        index.entries[key] = { ...entry, lastAccessedAt: Date.now() };
        await this.saveIndex(index);
        return { filePath, bytes: entry.bytes, sha256: entry.sha256, triangles: entry.triangles };
      } catch {
        await this.deleteEntryLocked(index, key);
        return null;
      }
    });
  }

  async put(
    params: Readonly<{
      pack: string;
      version: string;
      assetId: string;
      lodLevel?: number;
      bytes: Uint8Array;
      sha256: string;
      triangles: number;
      pinned?: boolean;
      signal?:AbortSignal;
    }>
  ): Promise<SceneCacheHit> {
    const lodLevel = params.lodLevel ?? 0;
    if (!validateSegments(params.pack, params.version, params.assetId, lodLevel)) {
      throw new Error('Invalid scene asset cache segment.');
    }
    if (!HASH_PATTERN.test(params.sha256)) {
      throw new Error('Invalid SHA-256 digest for scene asset.');
    }
    params.signal?.throwIfAborted();
    const digest = sha256Hex(params.bytes);
    if (digest !== params.sha256) {
      throw new Error(`Scene asset hash mismatch for ${params.assetId}.`);
    }
    const safety = validateGlbSafety(params.bytes,safetyOptions(params.pack,params.assetId));
    if (!safety.ok) {
      const reason = 'reason' in safety ? safety.reason : 'unknown';
      throw new Error(`Unsafe GLB rejected for ${params.assetId}: ${reason}`);
    }

    const relativePath = path.join(params.pack, params.version, params.assetId, `l${lodLevel}.glb`);
    const filePath = this.resolveEntryPath(relativePath);
    if (!filePath) throw new Error('Scene asset cache path escaped root directory.');

    return this.enqueue(async () => {
      await mkdir(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      params.signal?.throwIfAborted();
      try{await writeFile(tmp,params.bytes,{signal:params.signal});params.signal?.throwIfAborted();await rename(tmp,filePath);}finally{await rm(tmp,{force:true}).catch(()=>{});}

      const index = await this.loadIndex();
      const key = entryKey(params.pack, params.version, params.assetId, lodLevel);
      index.entries[key] = {
        key,
        pack: params.pack,
        version: params.version,
        assetId: params.assetId,
        lodLevel,
        relativePath,
        sha256: params.sha256,
        bytes: params.bytes.byteLength,
        triangles: params.triangles,
        lastAccessedAt: Date.now(),
        pinned: params.pinned === true,
      };
      await this.evictLocked(index, new Set([key]));
      await this.saveIndex(index);
      return { filePath, bytes: params.bytes.byteLength, sha256: params.sha256, triangles: params.triangles };
    });
  }

  async pinPack(pack: string, version: string, pinned: boolean): Promise<void> {
    return this.enqueue(async () => {
      const index = await this.loadIndex();
      let changed = false;
      for (const [key, entry] of Object.entries(index.entries)) {
        if (entry.pack === pack && entry.version === version && entry.pinned !== pinned) {
          index.entries[key] = { ...entry, pinned, lastAccessedAt: Date.now() };
          changed = true;
        }
      }
      if (changed) await this.saveIndex(index);
    });
  }

  async removePack(pack: string, version?: string): Promise<number> {
    return this.enqueue(async () => {
      const index = await this.loadIndex();
      const toRemove = Object.entries(index.entries).filter(
        ([key, entry]) => !this.activeKeys.has(key) && entry.pack === pack && (version === undefined || entry.version === version)
      );
      await Promise.all(
        toRemove.map(async ([key, entry]) => {
          const target = this.resolveEntryPath(entry.relativePath);
          if (target) await rm(target, { force: true }).catch((): undefined => undefined);
          delete index.entries[key];
        })
      );
      const removed = toRemove.length;
      if (removed > 0) {
        const packDir = path.resolve(this.rootDir, pack, ...(version ? [version] : []));
        const rootPrefix = this.rootDir.endsWith(path.sep) ? this.rootDir : `${this.rootDir}${path.sep}`;
                if (packDir.startsWith(rootPrefix) && !Object.values(index.entries).some(entry=>entry.pack===pack&&(version===undefined||entry.version===version))) {
          await rm(packDir, { recursive: true, force: true }).catch((): undefined => undefined);
        }
        await this.saveIndex(index);
      }
      return removed;
    });
  }

  async stats(): Promise<SceneCacheStats> {
    return this.enqueue(async () => {
      const index = await this.loadIndex();
      const entries = Object.values(index.entries);
      const totalBytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
      const packs = [...new Set(entries.map((entry) => `${entry.pack}@${entry.version}`))];
      return { totalBytes, entryCount: entries.length, quotaBytes: this.quotaBytes, packs };
    });
  }

  private async deleteEntryLocked(index: CacheIndex, key: string): Promise<void> {
    const entry = index.entries[key];
    if (entry) {
      const target = this.resolveEntryPath(entry.relativePath);
      if (target) await rm(target, { force: true }).catch((): undefined => undefined);
      delete index.entries[key];
      await this.saveIndex(index);
    }
  }

  private async evictLocked(index: CacheIndex, protectedKeys: ReadonlySet<string>): Promise<void> {
    let totalBytes = Object.values(index.entries).reduce((sum, entry) => sum + entry.bytes, 0);
    if (totalBytes <= this.quotaBytes) return;

    const candidates = Object.values(index.entries)
      .filter((entry) => !protectedKeys.has(entry.key) && !this.activeKeys.has(entry.key))
      .toSorted((left, right) => {
        if (left.pinned !== right.pinned) return left.pinned ? 1 : -1;
        return left.lastAccessedAt - right.lastAccessedAt;
      });

    const victims: typeof candidates = [];
    for (const candidate of candidates) {
      if (totalBytes <= this.quotaBytes) break;
      victims.push(candidate);
      totalBytes -= candidate.bytes;
    }
    await Promise.all(
      victims.map(async (candidate) => {
        const target = this.resolveEntryPath(candidate.relativePath);
        if (target) await rm(target, { force: true }).catch((): undefined => undefined);
        delete index.entries[candidate.key];
      })
    );
  }
}
