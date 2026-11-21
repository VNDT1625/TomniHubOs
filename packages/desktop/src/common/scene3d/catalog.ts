/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

export type SceneVec3 = readonly [number, number, number];

export type SceneAssetCollider =
  | Readonly<{ shape: 'ball'; radius: number; offset?: SceneVec3 }>
  | Readonly<{ shape: 'cuboid'; halfExtents: SceneVec3; offset?: SceneVec3 }>
  | Readonly<{ shape: 'none' }>;

export type SceneAssetLod = Readonly<{
  level: number;
  /** File name inside the pack directory, used by the local development pack. */
  devFile?: string;
  /** Absolute HTTPS URL used by the signed release catalog. */
  url?: string;
  hash?: string;
  bytes?: number;
  triangles: number;
}>;

export type SceneAssetEntry = Readonly<{
  id: string;
  pack: string;
  version: string;
  kind: 'prop' | 'environment' | 'marker';
  bounds: SceneVec3;
  collider: SceneAssetCollider;
  massKg?: number;
  tone?: 'neutral' | 'info' | 'success' | 'warning';
  tags?: readonly string[];
  lods: readonly SceneAssetLod[];
}>;

export type SceneAssetCatalog = Readonly<{
  schemaVersion: 1;
  assets: readonly SceneAssetEntry[];
}>;

export const DEV_SCENE_PACK = 'physics.basics';
export const DEV_SCENE_PACK_VERSION = '0.1.0-dev';

/**
 * Host-owned development catalog. Release catalogs are downloaded and verified
 * by the main process; the renderer only ever sees opaque loopback URLs.
 */
export const DEV_SCENE_CATALOG: SceneAssetCatalog = {
  schemaVersion: 1,
  assets: [
    {
      id: 'env.ground',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'environment',
      bounds: [12, 0.1, 12],
      collider: { shape: 'cuboid', halfExtents: [6, 0.05, 6], offset: [0, -0.05, 0] },
      tone: 'neutral',
      tags: ['environment', 'ground'],
      lods: [{ level: 0, devFile: 'env.ground.glb', triangles: 2 }],
    },
    {
      id: 'physics.ball',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'prop',
      bounds: [1, 1, 1],
      collider: { shape: 'ball', radius: 0.5 },
      massKg: 1,
      tone: 'info',
      tags: ['physics', 'sphere', 'rigid-body'],
      lods: [{ level: 0, devFile: 'physics.ball.glb', triangles: 960 }],
    },
    {
      id: 'util.marker',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'marker',
      bounds: [0.64, 0.06, 0.64],
      collider: { shape: 'none' },
      tone: 'warning',
      tags: ['utility', 'marker'],
      lods: [{ level: 0, devFile: 'util.marker.glb', triangles: 188 }],
    },
    {
      id: 'physics.ramp',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'environment',
      bounds: [4, 1.6, 2.4],
      collider: { shape: 'none' },
      tone: 'success',
      tags: ['physics', 'incline'],
      lods: [{ level: 0, devFile: 'physics.ramp.glb', triangles: 8 }],
    },
  ],
};

export const findSceneAsset = (catalog: SceneAssetCatalog, id: string): SceneAssetEntry | undefined =>
  catalog.assets.find((asset) => asset.id === id);

export const sceneAssetLod = (entry: SceneAssetEntry, level = 0): SceneAssetLod | undefined =>
  entry.lods.find((lod) => lod.level === level) ?? entry.lods[0];
