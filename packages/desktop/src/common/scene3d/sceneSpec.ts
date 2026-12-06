/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEV_SCENE_CATALOG,
  findSceneAsset,
  type SceneAssetCatalog,
  type SceneAssetEntry,
  type SceneVec3,
} from './catalog';
import { expandScenePattern } from './patterns';
import {ENVIRONMENT_PRESETS,parseSceneEnhancements,type SceneEnhancements} from './sceneInteraction';
import {parseSceneDynamics,type SceneDynamics} from './sceneDynamics';

export type Scene3DEnvironmentPreset = typeof ENVIRONMENT_PRESETS[number];

export type Scene3DAssetInstance = Readonly<{
  id: string;
  asset: string;
  at: SceneVec3;
  rotation: SceneVec3;
  scale: SceneVec3;
    label?: string;
  color?: string;
  tone?: 'neutral' | 'info' | 'success' | 'warning';
}>;

export type Scene3DBody = Readonly<{
  target: string;
  type: 'dynamic' | 'fixed' | 'kinematic';
  material?: Readonly<{ restitution?: number; friction?: number }>;
}>;

export type Scene3DInitial = Readonly<{ target: string; velocity: SceneVec3 }>;

export type Scene3DPhysics = Readonly<{
  gravity: SceneVec3;
  bodies: readonly Scene3DBody[];
  initial: readonly Scene3DInitial[];
}>;

export type Scene3DAction = Readonly<{
  at: number;
  kind: 'release' | 'highlight' | 'annotate' | 'impulse';
  target: string;
  text?: string;
  impulse?: SceneVec3;
}>;

export type Scene3DKeyframe = Readonly<{
  target: string;
  at: number;
  position: SceneVec3;
  rotation?: SceneVec3;
  scale?: SceneVec3;
}>;

export type Scene3DCameraMode = 'orbit' | 'follow' | 'lookAt' | 'top';

export type Scene3DCameraShot = Readonly<{
  at: number;
  mode: Scene3DCameraMode;
  yawDeg: number;
  pitchDeg: number;
  distance: number;
  target?: string;
}>;

export type Scene3DCaption = Readonly<{ at: number; text: string; narration?: string }>;

export type Scene3DSpec = SceneEnhancements & Readonly<{
  title?: string;
  environment: Readonly<{ preset: Scene3DEnvironmentPreset; grid: boolean; axes: boolean }>;
    durationSec: number;
  assets: readonly Scene3DAssetInstance[];
  physics?: Scene3DPhysics;
  dynamics?: SceneDynamics;
  keyframes?: readonly Scene3DKeyframe[];
  actions: readonly Scene3DAction[];
  camera: readonly Scene3DCameraShot[];
  captions: readonly Scene3DCaption[];
  misconceptionGuards?: readonly string[];
  prefetch?: readonly string[];
  fallbackText?: string;
  pattern?: string;
}>;

export type Scene3DPatternBase = Readonly<{
  title?: string;
  fallbackText?: string;
  assets: readonly Scene3DAssetInstance[];
  physics?: Scene3DPhysics;
  keyframes?: readonly Scene3DKeyframe[];
  actions: readonly Scene3DAction[];
  camera: readonly Scene3DCameraShot[];
  captions?: readonly Scene3DCaption[];
  misconceptionGuards?: readonly string[];
  prefetch?: readonly string[];
}>;

const ID_PATTERN = /^[a-z][a-z0-9_]{0,23}$/u;
const ASSET_PATTERN = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/u;
const TONES = ['neutral', 'info', 'success', 'warning'] as const;
const PRESETS: readonly Scene3DEnvironmentPreset[] = ENVIRONMENT_PRESETS;
const ACTION_KINDS: readonly Scene3DAction['kind'][] = ['release', 'highlight', 'annotate', 'impulse'];
const CAMERA_MODES: readonly Scene3DCameraMode[] = ['orbit', 'follow', 'lookAt', 'top'];

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max ? value.trim() : undefined;

const optionalText = (value: unknown, max: number): string | undefined => (value === undefined ? '' : text(value, max));

const finite = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined;

const vec3 = (value: unknown, limit: number): SceneVec3 | null => {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const [x, y, z] = value;
  const bounded = [x, y, z].map((item) => finite(item, -limit, limit));
  if (bounded.some((item) => item === undefined)) return null;
  return [x as number, y as number, z as number];
};

const scaleVec = (value: unknown): SceneVec3 | null => {
  if (typeof value === 'number') {
    const size = finite(value, 0.05, 20);
    return size === undefined ? null : [size, size, size];
  }
  if (!Array.isArray(value) || value.length !== 3) return null;
  const parts = value.map((item) => finite(item, 0.05, 20));
  return parts.every((item): item is number => item !== undefined) ? [parts[0], parts[1], parts[2]] : null;
};

const toneValue = (value: unknown): Scene3DAssetInstance['tone'] | null => {
  if (value === undefined) return undefined;
  return TONES.find((tone) => tone === value) ?? null;
};

const parseAssets = (value: unknown, catalog: SceneAssetCatalog): readonly Scene3DAssetInstance[] | null => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 24) return null;
  const assets: Scene3DAssetInstance[] = [];
  const ids = new Set<string>();
  for (const raw of value) {
    const item = record(raw);
    const id = text(item?.id, 24);
    const assetId = text(item?.asset, 64);
    const label = optionalText(item?.label, 70);
        const tone = toneValue(item?.tone);
    const color=item?.color;
    if(color!==undefined&&(typeof color!=='string'||!/^#[0-9a-f]{6}$/iu.test(color)))return null;
    const at = item?.at === undefined ? ([0, 0, 0] as SceneVec3) : vec3(item.at, 50);
    const rotation = item?.rotation === undefined ? ([0, 0, 0] as SceneVec3) : vec3(item.rotation, 360);
    const scale = item?.scale === undefined ? ([1, 1, 1] as SceneVec3) : scaleVec(item.scale);
    if (
      !id ||
      !ID_PATTERN.test(id) ||
      ids.has(id) ||
      !assetId ||
      !ASSET_PATTERN.test(assetId) ||
      !findSceneAsset(catalog, assetId) ||
      label === undefined ||
      tone === null ||
      at === null ||
      rotation === null ||
      scale === null
    )
      return null;
    ids.add(id);
    assets.push({
      id,
      asset: assetId,
      at,
      rotation,
      scale,
            ...(label ? { label } : {}),
      ...(typeof color==='string'?{color}:{}),
      ...(tone ? { tone } : {}),
    });
  }
  return assets;
};

const parsePhysics = (
  value: unknown,
  assets: readonly Scene3DAssetInstance[],
  catalog: SceneAssetCatalog
): Scene3DPhysics | null | undefined => {
  if (value === undefined) return undefined;
  const item = record(value);
  if (!item) return null;
  const gravity = item.gravity === undefined ? ([0, -9.81, 0] as SceneVec3) : vec3(item.gravity, 50);
  if (!gravity) return null;
  const assetById = new Map(assets.map((asset) => [asset.id, asset]));
  const bodies: Scene3DBody[] = [];
  const bodyTargets = new Set<string>();
  if (item.bodies !== undefined && (!Array.isArray(item.bodies) || item.bodies.length > 24)) return null;
  for (const raw of (item.bodies as unknown[] | undefined) ?? []) {
    const body = record(raw);
    const target = text(body?.target, 24);
    const type = body?.type;
    const assetInstance = target ? assetById.get(target) : undefined;
    if (!target || !assetInstance || bodyTargets.has(target)) return null;
    if (type !== 'dynamic' && type !== 'fixed' && type !== 'kinematic') return null;
    if (type === 'dynamic' && findSceneAsset(catalog, assetInstance.asset)?.staticOnly === true) {
      return null;
    }
    const material = body?.material === undefined ? undefined : record(body.material);
    if (body?.material !== undefined && !material) return null;
    const restitution = material?.restitution === undefined ? undefined : finite(material.restitution, 0, 1);
    const friction = material?.friction === undefined ? undefined : finite(material.friction, 0, 2);
    if (
      (material?.restitution !== undefined && restitution === undefined) ||
      (material?.friction !== undefined && friction === undefined)
    )
      return null;
    bodyTargets.add(target);
    bodies.push({
      target,
      type,
      ...(material
        ? {
            material: {
              ...(restitution !== undefined ? { restitution } : {}),
              ...(friction !== undefined ? { friction } : {}),
            },
          }
        : {}),
    });
  }
  const initial: Scene3DInitial[] = [];
  if (item.initial !== undefined && (!Array.isArray(item.initial) || item.initial.length > 24)) return null;
  for (const raw of (item.initial as unknown[] | undefined) ?? []) {
    const entry = record(raw);
    const target = text(entry?.target, 24);
    const velocity = vec3(entry?.velocity, 100);
    if (!target || !assetById.has(target) || !velocity) return null;
    if (!bodies.some((body) => body.target === target && body.type === 'dynamic')) return null;
    initial.push({ target, velocity });
  }
  return { gravity, bodies, initial };
};

const parseActions = (
  value: unknown,
  durationSec: number,
  assets: readonly Scene3DAssetInstance[]
): readonly Scene3DAction[] | null => {
  if (value !== undefined && (!Array.isArray(value) || value.length > 32)) return null;
  const ids = new Set(assets.map((asset) => asset.id));
  const actions: Scene3DAction[] = [];
  for (const raw of (value as unknown[] | undefined) ?? []) {
    const item = record(raw);
    const at = finite(item?.at, 0, durationSec);
    const kind = item?.kind;
    const target = text(item?.target, 24);
    const label = optionalText(item?.text, 160);
    const impulse = item?.impulse === undefined ? undefined : vec3(item.impulse, 100);
    if (
      at === undefined ||
      !ACTION_KINDS.some((entry) => entry === kind) ||
      !target ||
      !ids.has(target) ||
      label === undefined ||
      (item?.impulse !== undefined && impulse === null) ||
      (kind === 'impulse' && impulse === undefined)
    )
      return null;
    actions.push({
      at,
      kind: kind as Scene3DAction['kind'],
      target,
      ...(label ? { text: label } : {}),
      ...(impulse ? { impulse } : {}),
    });
  }
  return actions.toSorted((left, right) => left.at - right.at);
};

const parseKeyframes = (
  value: unknown,
  durationSec: number,
  assets: readonly Scene3DAssetInstance[]
): readonly Scene3DKeyframe[] | null | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 240) return null;
  const ids = new Set(assets.map((asset) => asset.id));
  const keyframes: Scene3DKeyframe[] = [];
  for (const raw of value) {
    const item = record(raw);
    const target = text(item?.target, 24);
    const at = finite(item?.at, 0, durationSec);
    const position = vec3(item?.position, 50);
    const rotation = item?.rotation === undefined ? undefined : vec3(item.rotation, 10800);
    const scale = item?.scale === undefined ? undefined : scaleVec(item.scale);
    if (!target || !ids.has(target) || at === undefined || !position || rotation === null || scale === null) {
      return null;
    }
    keyframes.push({
      target,
      at,
      position,
      ...(rotation ? { rotation } : {}),
      ...(scale ? { scale } : {}),
    });
  }
  return keyframes.toSorted((left, right) => left.at - right.at);
};

const parseCamera = (
  value: unknown,
  durationSec: number,
  assets: readonly Scene3DAssetInstance[]
): readonly Scene3DCameraShot[] | null => {
  if (value !== undefined && (!Array.isArray(value) || value.length < 1 || value.length > 12)) return null;
  if (value === undefined) return [{ at: 0, mode: 'orbit', yawDeg: 35, pitchDeg: 18, distance: 12 }];
  const ids = new Set(assets.map((asset) => asset.id));
  const shots: Scene3DCameraShot[] = [];
  for (const raw of (value as unknown[] | undefined) ?? []) {
    const item = record(raw);
    const at = finite(item?.at, 0, durationSec);
    const mode = item?.mode;
    const yawDeg = item?.yawDeg === undefined ? 0 : finite(item.yawDeg, -360, 360);
    const pitchDeg = item?.pitchDeg === undefined ? 20 : finite(item.pitchDeg, -10, 85);
    const distance = item?.distance === undefined ? 12 : finite(item.distance, 2, 40);
    const target = item?.target === undefined ? undefined : text(item.target, 24);
    if (
      at === undefined ||
      !CAMERA_MODES.some((entry) => entry === mode) ||
      yawDeg === undefined ||
      pitchDeg === undefined ||
      distance === undefined ||
      (item?.target !== undefined && (!target || !ids.has(target))) ||
      ((mode === 'follow' || mode === 'lookAt') && !target)
    )
      return null;
    shots.push({
      at,
      mode: mode as Scene3DCameraMode,
      yawDeg,
      pitchDeg,
      distance,
      ...(target ? { target } : {}),
    });
  }
  return shots.length ? shots.toSorted((left, right) => left.at - right.at) : null;
};

const parseCaptions = (value: unknown, durationSec: number): readonly Scene3DCaption[] | null => {
  if (value !== undefined && (!Array.isArray(value) || value.length > 16)) return null;
  const captions: Scene3DCaption[] = [];
  for (const raw of (value as unknown[] | undefined) ?? []) {
    const item = record(raw);
    const at = finite(item?.at, 0, durationSec);
    const label = text(item?.text, 500);
    const narration = optionalText(item?.narration, 1000);
    if (at === undefined || !label || narration === undefined) return null;
    captions.push({ at, text: label, ...(narration ? { narration } : {}) });
  }
  return captions.toSorted((left, right) => left.at - right.at);
};

const parseBase = (
  part: Record<string, unknown>,
  catalog: SceneAssetCatalog
): {
  assets: readonly Scene3DAssetInstance[];
  physics?: Scene3DPhysics;
  keyframes?: readonly Scene3DKeyframe[];
} | null => {
  const assets = parseAssets(part.assets, catalog);
  if (!assets) return null;
  const physics = parsePhysics(part.physics, assets, catalog);
  if (physics === null) return null;
  return { assets, ...(physics ? { physics } : {}) };
};

export const isSceneAssetId = (value: string): boolean => ASSET_PATTERN.test(value);

export const sceneAssetEntry = (
  id: string,
  catalog: SceneAssetCatalog = DEV_SCENE_CATALOG
): SceneAssetEntry | undefined => findSceneAsset(catalog, id);

/**
 * Parses a model-authored asset scene. Unknown fields are dropped, every
 * reference must resolve to the host catalog, and all numbers are bounded.
 */
export const parseScene3DSpec = (raw: unknown, catalog: SceneAssetCatalog = DEV_SCENE_CATALOG): Scene3DSpec | null => {
  const part = record(raw);
  if (!part) return null;
  const explicitTitle = optionalText(part.title, 160);
  const explicitFallback = optionalText(part.fallbackText, 2000);
  if (explicitTitle === undefined || explicitFallback === undefined) return null;

  const durationSec = part.durationSec === undefined ? 6 : finite(part.durationSec, 1, 60);
  if (durationSec === undefined) return null;

  const envRaw = part.environment === undefined ? null : record(part.environment);
  if (part.environment !== undefined && !envRaw) return null;
  const preset = envRaw?.preset === undefined ? 'lab' : envRaw.preset;
  if (!PRESETS.some((entry) => entry === preset)) return null;
  const environment = {
    preset: preset as Scene3DEnvironmentPreset,
    grid: envRaw?.grid !== false,
    axes: envRaw?.axes === true,
  };

  let base: Scene3DPatternBase | null = null;
  let pattern: string | undefined;
  if (part.pattern !== undefined) {
    if (typeof part.pattern !== 'string' || part.pattern.length > 40) return null;
    pattern = part.pattern;
    base = expandScenePattern(part.pattern, part.bindings, catalog, durationSec);
  } else {
    base = parseBase(part, catalog) as Scene3DPatternBase | null;
  }
  if (!base) return null;

  const physics = parsePhysics(base.physics, base.assets, catalog);
  if (physics === null) return null;
  const keyframes = parseKeyframes(part.keyframes ?? base.keyframes, durationSec, base.assets);
  const actions = parseActions(part.actions ?? base.actions, durationSec, base.assets);
  const camera = parseCamera(part.camera ?? base.camera, durationSec, base.assets);
  const captions = parseCaptions(part.captions ?? base.captions, durationSec);
  if (keyframes === null || !actions || !camera || !captions) return null;

  const title = explicitTitle || base.title || '';
  const fallbackText = explicitFallback || base.fallbackText || '';
  const misconceptionGuards = base.misconceptionGuards?.filter((item) => item.trim().length > 0).slice(0, 8);
  const prefetch = base.prefetch?.filter((id) => ASSET_PATTERN.test(id) && findSceneAsset(catalog, id)).slice(0, 12);

    const spec:Scene3DSpec = {
    ...(title ? { title } : {}),
    environment,
    durationSec,
    assets: base.assets,
    ...(physics ? { physics } : {}),
    ...(keyframes && keyframes.length > 0 ? { keyframes } : {}),
    actions,
    camera,
    captions,
    ...(misconceptionGuards && misconceptionGuards.length > 0 ? { misconceptionGuards } : {}),
    ...(prefetch && prefetch.length > 0 ? { prefetch } : {}),
    ...(fallbackText ? { fallbackText } : {}),
        ...(pattern ? { pattern } : {}),
  };
  const enhancements=parseSceneEnhancements(part,spec);
    const dynamics=part.dynamics===undefined?undefined:parseSceneDynamics(part.dynamics,{...spec,...enhancements},catalog);
  return enhancements&&dynamics!==null?{...spec,...enhancements,...(dynamics?{dynamics}:{})}:null;
};

export type { SceneAssetCatalog };
