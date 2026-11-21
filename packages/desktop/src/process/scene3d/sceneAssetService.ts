/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  DEV_SCENE_CATALOG,
  findSceneAsset,
  sceneAssetLod,
  type SceneAssetCatalog,
  type SceneAssetEntry,
} from '@/common/scene3d/catalog';

const MAX_ASSETS = 24;
const MAX_ASSET_BYTES = 16 * 1024 * 1024;
const ID_PATTERN = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/u;
const FILE_PATTERN = /^[a-z0-9][a-z0-9._-]{0,95}$/u;
const HASH_PATTERN = /^[a-f0-9]{64}$/u;

export type SceneAssetManifestEntry = Readonly<{
  id: string;
  file: string;
  bytes: number;
  sha256: string;
  triangles: number;
}>;

export type SceneAssetManifest = Readonly<{
  schemaVersion: 1;
  pack: string;
  version: string;
  assets: readonly SceneAssetManifestEntry[];
}>;

export type ResolvedSceneAsset = Readonly<{
  id: string;
  filePath: string;
  bytes: number;
  triangles: number;
}>;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;

const positiveInt = (value: unknown, max: number): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max ? value : undefined;

/** Development pack root. Release packs resolve through the signed catalog instead. */
export const resolveSceneAssetDevRoot = (): string => {
  const override = process.env.TOMNI_SCENE_DEV_ASSETS?.trim();
  return override && override.length > 0 ? path.resolve(override) : path.join(process.cwd(), '.tmp', 'scene-assets');
};

export const parseSceneAssetManifest = (raw: unknown): SceneAssetManifest | null => {
  const item = record(raw);
  if (!item || item.schemaVersion !== 1) return null;
  const pack = text(item.pack, 64);
  const version = text(item.version, 32);
  if (!pack || !version || !Array.isArray(item.assets) || item.assets.length > 64) return null;
  const assets: SceneAssetManifestEntry[] = [];
  const ids = new Set<string>();
  for (const rawEntry of item.assets) {
    const entry = record(rawEntry);
    const id = text(entry?.id, 64);
    const file = text(entry?.file, 96);
    const bytes = positiveInt(entry?.bytes, MAX_ASSET_BYTES);
    const sha256 = text(entry?.sha256, 64);
    const triangles = positiveInt(entry?.triangles, 5_000_000);
    if (
      !id ||
      !ID_PATTERN.test(id) ||
      ids.has(id) ||
      !file ||
      !FILE_PATTERN.test(file) ||
      bytes === undefined ||
      !sha256 ||
      !HASH_PATTERN.test(sha256) ||
      triangles === undefined
    )
      return null;
    ids.add(id);
    assets.push({ id, file, bytes, sha256, triangles });
  }
  return { schemaVersion: 1, pack, version, assets };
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

const verifyFile = async (filePath: string, expected: SceneAssetManifestEntry): Promise<ResolvedSceneAsset | null> => {
  const info = await stat(filePath);
  if (!info.isFile() || info.size !== expected.bytes) return null;
  const key = `${filePath}:${info.size}:${info.mtimeMs}`;
  const cached = verified.get(key);
  const hash = cached ?? (await hashFile(filePath));
  if (hash !== expected.sha256) {
    verified.delete(key);
    return null;
  }
  verified.set(key, hash);
  return { id: expected.id, filePath, bytes: expected.bytes, triangles: expected.triangles };
};

const loadManifest = async (packDir: string): Promise<SceneAssetManifest | null> => {
  try {
    return parseSceneAssetManifest(JSON.parse(await readFile(path.join(packDir, 'manifest.json'), 'utf8')));
  } catch {
    return null;
  }
};

/**
 * Resolves renderer-requested asset ids to verified local files. The renderer
 * never supplies a path, URL, hash, or byte count: all of those come from the
 * host catalog and the pack manifest.
 */
export const resolveSceneAssets = async (
  rawIds: unknown,
  catalog: SceneAssetCatalog = DEV_SCENE_CATALOG,
  devRoot: string = resolveSceneAssetDevRoot()
): Promise<ResolvedSceneAsset[]> => {
  if (!Array.isArray(rawIds) || rawIds.length < 1 || rawIds.length > MAX_ASSETS) return [];
  const ids = [...new Set(rawIds.filter((id): id is string => typeof id === 'string' && ID_PATTERN.test(id)))];
  if (ids.length === 0 || ids.length !== new Set(rawIds).size) return [];
  const entries = ids.map((id) => findSceneAsset(catalog, id));
  if (entries.some((entry) => !entry)) return [];
  const packs = new Set(entries.map((entry) => `${entry?.pack}/${entry?.version}`));
  if (packs.size !== 1) return [];
  const [packKey] = [...packs];
  const [pack, version] = packKey.split('/');
  const packDir = path.join(devRoot, pack, version === '0.1.0-dev' ? '' : version);
  const manifest = await loadManifest(packDir);
  if (!manifest || manifest.pack !== pack || manifest.version !== version) return [];

  const results: ResolvedSceneAsset[] = [];
  for (const entry of entries) {
    if (!entry) return [];
    const lod = sceneAssetLod(entry);
    if (!lod?.devFile) return [];
    const expected = manifest.assets.find((asset) => asset.id === entry.id);
    if (!expected || expected.file !== lod.devFile || expected.triangles !== lod.triangles) return [];
    const filePath = path.join(packDir, expected.file);
    const asset = await verifyFile(filePath, expected);
    if (!asset) return [];
    results.push(asset);
  }
  return results;
};
