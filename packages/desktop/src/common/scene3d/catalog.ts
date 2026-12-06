/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import {DYNAMIC_SCENE_PACK,DYNAMIC_SCENE_VERSION,isDynamicSceneAssetId} from './dynamicSources';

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
  /** Disallows assigning a dynamic rigid body to this asset (e.g. ground or ramp). */
  staticOnly?: boolean;
  tone?: 'neutral' | 'info' | 'success' | 'warning';
  tags?: readonly string[];
    thumbnail?: string;
  license?: string;
  reference?: Readonly<{title:string;sourceUrl:string;credit:string;fitHeight:number}>;
  lods: readonly SceneAssetLod[];
}>;

export type SceneAssetPackEntry = Readonly<{
  id: string;
  version: string;
  title: string;
  bytes: number;
  /** SHA-256 hex digest (or `sha256-<hex>`) of the `.tomny-assets` archive. */
  hash: string;
  /** Base64 Ed25519 signature over the canonical pack payload. */
  signature: string;
  keyId: string;
  url: string;
  license: string;
  attribution: string;
}>;

export type SceneAssetCatalog = Readonly<{
  schemaVersion: 1;
  updatedAt?: string;
  packs?: readonly SceneAssetPackEntry[];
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
      id: 'space.saturnv',
      pack: 'space.nasa',
      version: '0.1.0-dev',
      kind: 'prop',
      staticOnly: true,
      bounds: [1, 6, 1],
      collider: {shape:'none'},
      tags: ['rocket','spacecraft','saturn-v','real-world','nasa'],
      license:'NASA Media Usage Guidelines (educational visualization; no endorsement)',
      reference:{title:'Saturn V',sourceUrl:'https://science.nasa.gov/3d-resources/saturn-v/',credit:'NASA/Michael D. Carbajal',fitHeight:6},
      lods:[{level:0,devFile:'space.saturnv.glb',triangles:34814,bytes:918532,hash:'ab3a8453615bcce8dc2cf4b62ccbfbe56cfcfcd1270eff693cd89c7457ca3914'}],
    },
        {
      id:'food.avocado',pack:'objects.khronos',version:'1.0.0',kind:'prop',staticOnly:true,
      bounds:[1,1,1],collider:{shape:'none'},tags:['food','avocado','fruit','real-world','khronos'],
      license:'CC0-1.0',reference:{title:'Avocado',credit:'Khronos glTF Sample Assets (CC0-1.0)',sourceUrl:'https://github.khronos.org/glTF-Assets/',fitHeight:1},
      lods:[{level:0,triangles:682,bytes:8110040,hash:'ccc9c3ce56423720b09399c2351537207cd5a65f859f9e6e2f30922762f3abd4'}],
    },
        {
      id:'furniture.armchair',pack:'objects.polyhaven',version:'1.0.0',kind:'prop',staticOnly:true,
      bounds:[0.85,1.065,0.77],collider:{shape:'none'},tags:['chair','armchair','furniture','seating','vintage','real-world','polyhaven'],
      license:'CC0-1.0',reference:{title:'Arm Chair 01',credit:'Powered by Poly Haven · Kirill Sannikov · CC0 · Original 2K textures',sourceUrl:'https://polyhaven.com/a/ArmChair_01',fitHeight:1.065},
      lods:[{level:0,triangles:5626,bytes:2804352,hash:'64f5479b7ec6a95b0307b8013073f6907e8798520c3ffaafe129dd5aadd10968'}],
    },
    {
      id: 'env.ground',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'environment',
      staticOnly: true,
      bounds: [12, 0.1, 12],
      collider: { shape: 'cuboid', halfExtents: [6, 0.05, 6], offset: [0, -0.05, 0] },
      tone: 'neutral',
      tags: ['environment', 'ground'],
      lods: [{ level: 0, devFile: 'env.ground.glb', triangles: 564 }],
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
      lods: [{ level: 0, devFile: 'physics.ball.glb', triangles: 2096 }],
    },
    {
      id: 'util.marker',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'marker',
      staticOnly: true,
      bounds: [0.64, 0.06, 0.64],
      collider: { shape: 'none' },
      tone: 'warning',
      tags: ['utility', 'marker'],
      lods: [{ level: 0, devFile: 'util.marker.glb', triangles: 1000 }],
    },
    {
      id: 'physics.ramp',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'environment',
      staticOnly: true,
      bounds: [4, 1.6, 2.4],
      collider: { shape: 'cuboid', halfExtents: [2, 0.4, 1.2], offset: [0, 0.4, 0] },
      tone: 'success',
      tags: ['physics', 'incline'],
      lods: [{ level: 0, devFile: 'physics.ramp.glb', triangles: 424 }],
    },
    {
      id: 'physics.pendulum',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'prop',
      bounds: [0.7, 2.75, 0.7],
      collider: { shape: 'none' },
      massKg: 1,
      tone: 'info',
      tags: ['physics', 'oscillation', 'pendulum'],
      lods: [{ level: 0, devFile: 'physics.pendulum.glb', triangles: 1850 }],
    },
    {
      id: 'physics.spring',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'prop',
      bounds: [0.83, 2, 0.83],
      collider: { shape: 'none' },
      tone: 'neutral',
      tags: ['physics', 'spring', 'hooke'],
      lods: [{ level: 0, devFile: 'physics.spring.glb', triangles: 2556 }],
    },
    {
      id: 'physics.mass',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'prop',
      bounds: [1, 1, 1],
      collider: { shape: 'cuboid', halfExtents: [0.5, 0.5, 0.5] },
      massKg: 2,
      tone: 'warning',
      tags: ['physics', 'mass', 'block'],
      lods: [{ level: 0, devFile: 'physics.mass.glb', triangles: 540 }],
    },
    {
      id: 'physics.planet',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'prop',
      staticOnly: true,
      bounds: [3.4, 2.2, 3.4],
      collider: { shape: 'ball', radius: 1.1 },
      massKg: 1000,
      tone: 'warning',
      tags: ['physics', 'orbit', 'planet'],
      lods: [{ level: 0, devFile: 'physics.planet.glb', triangles: 3784 }],
    },
    {
      id: 'physics.satellite',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'prop',
      bounds: [1.6, 0.45, 0.45],
      collider: { shape: 'cuboid', halfExtents: [0.8, 0.22, 0.22] },
      massKg: 1,
      tone: 'info',
      tags: ['physics', 'orbit', 'satellite'],
      lods: [{ level: 0, devFile: 'physics.satellite.glb', triangles: 392 }],
    },
    {
      id: 'abstract.node',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'prop',
      staticOnly: true,
      bounds: [1, 1, 1],
      collider: { shape: 'none' },
      tone: 'info',
      tags: ['abstract', 'metaphor', 'node'],
      lods: [{ level: 0, devFile: 'abstract.node.glb', triangles: 432 }],
    },
    {
      id: 'abstract.beam',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'marker',
      staticOnly: true,
      bounds: [1, 0.28, 0.28],
      collider: { shape: 'none' },
      tone: 'success',
      tags: ['abstract', 'metaphor', 'vector'],
      lods: [{ level: 0, devFile: 'abstract.beam.glb', triangles: 242 }],
    },
    {
      id: 'abstract.surface',
      pack: DEV_SCENE_PACK,
      version: DEV_SCENE_PACK_VERSION,
      kind: 'environment',
      staticOnly: true,
      bounds: [8, 3, 8],
      collider: { shape: 'none' },
      tone: 'neutral',
      tags: ['abstract', 'metaphor', 'landscape'],
      lods: [{ level: 0, devFile: 'abstract.surface.glb', triangles: 2560 }],
    },
  ],
};

export const findSceneAsset = (catalog: SceneAssetCatalog, id: string): SceneAssetEntry | undefined =>
    catalog.assets.find((asset) => asset.id === id) ?? (isDynamicSceneAssetId(id)?{
    id,pack:DYNAMIC_SCENE_PACK,version:DYNAMIC_SCENE_VERSION,kind:'prop',staticOnly:true,
    bounds:[1,1,1],collider:{shape:'none'},lods:[{level:0,triangles:0}],
  }:undefined);

export const sceneAssetLod = (entry: SceneAssetEntry, level = 0): SceneAssetLod | undefined =>
  entry.lods.find((lod) => lod.level === level) ?? entry.lods[0];
