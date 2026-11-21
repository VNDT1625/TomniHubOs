/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { findSceneAsset, type SceneAssetCatalog, type SceneVec3 } from './catalog';
import type {
  Scene3DAction,
  Scene3DAssetInstance,
  Scene3DCameraShot,
  Scene3DPatternBase,
  Scene3DPhysics,
} from './sceneSpec';

export const SCENE_PATTERN_IDS = ['projectile', 'free-fall'] as const;
export type ScenePatternId = (typeof SCENE_PATTERN_IDS)[number];

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const numberBinding = (
  bindings: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  fallback: number
): number => {
  const value = bindings[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
};

const assetBinding = (
  bindings: Record<string, unknown>,
  key: string,
  fallback: string,
  catalog: SceneAssetCatalog
): string | null => {
  const value = bindings[key];
  const id = typeof value === 'string' && value.length <= 64 ? value : fallback;
  return findSceneAsset(catalog, id) ? id : null;
};

const instance = (
  id: string,
  asset: string,
  at: SceneVec3,
  extra?: Partial<Pick<Scene3DAssetInstance, 'label' | 'tone'>>
): Scene3DAssetInstance => ({ id, asset, at, rotation: [0, 0, 0], scale: [1, 1, 1], ...extra });

const projectile = (bindings: Record<string, unknown>, catalog: SceneAssetCatalog): Scene3DPatternBase | null => {
  const ball = assetBinding(bindings, 'projectile', 'physics.ball', catalog);
  const ground = assetBinding(bindings, 'ground', 'env.ground', catalog);
  const markerAsset = assetBinding(bindings, 'marker', 'util.marker', catalog);
  if (!ball || !ground || !markerAsset) return null;

  const angleDeg = numberBinding(bindings, 'angleDeg', 10, 80, 45);
  const speed = numberBinding(bindings, 'speed', 1, 12, 8);
  const startX = -3;
  const angle = (angleDeg * Math.PI) / 180;
  const vx = speed * Math.cos(angle);
  const vy = speed * Math.sin(angle);
  const flight = (2 * vy) / 9.81;
  const range = vx * flight;
  const markerX = Math.max(-5.5, Math.min(5.5, startX + range));

  const assets: Scene3DAssetInstance[] = [
    instance('ground', ground, [0, 0, 0]),
    instance('ball', ball, [startX, 0.5, 0], { label: 'ball', tone: 'info' }),
    instance('marker', markerAsset, [markerX, 0.03, 0], { tone: 'warning' }),
  ];
  const physics: Scene3DPhysics = {
    gravity: [0, -9.81, 0],
    bodies: [{ target: 'ball', type: 'dynamic', material: { restitution: 0.35, friction: 0.7 } }],
    initial: [{ target: 'ball', velocity: [vx, vy, 0] }],
  };
  const actions: Scene3DAction[] = [
    { at: 0, kind: 'release', target: 'ball' },
    { at: Math.min(1.2, flight * 0.5), kind: 'highlight', target: 'ball' },
  ];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'orbit', yawDeg: 35, pitchDeg: 18, distance: 14 },
    { at: 0.4, mode: 'follow', target: 'ball', yawDeg: 35, pitchDeg: 12, distance: 9 },
  ];
  return { assets, physics, actions, camera };
};

const freeFall = (bindings: Record<string, unknown>, catalog: SceneAssetCatalog): Scene3DPatternBase | null => {
  const ball = assetBinding(bindings, 'falling', 'physics.ball', catalog);
  const ground = assetBinding(bindings, 'ground', 'env.ground', catalog);
  if (!ball || !ground) return null;
  const height = numberBinding(bindings, 'height', 1, 8, 6);
  const assets: Scene3DAssetInstance[] = [
    instance('ground', ground, [0, 0, 0]),
    instance('ball', ball, [0, height, 0], { tone: 'info' }),
  ];
  const physics: Scene3DPhysics = {
    gravity: [0, -9.81, 0],
    bodies: [{ target: 'ball', type: 'dynamic', material: { restitution: 0.2, friction: 0.8 } }],
    initial: [],
  };
  const actions: Scene3DAction[] = [{ at: 0, kind: 'release', target: 'ball' }];
  const camera: Scene3DCameraShot[] = [
    { at: 0, mode: 'orbit', yawDeg: 30, pitchDeg: 12, distance: 13 },
    { at: 0.3, mode: 'follow', target: 'ball', yawDeg: 30, pitchDeg: 8, distance: 10 },
  ];
  return { assets, physics, actions, camera };
};

/**
 * Expands a host-owned explanation pattern into a bounded scene base. The model
 * chooses a pattern id and typed bindings only; it never supplies geometry.
 */
export const expandScenePattern = (
  pattern: string,
  rawBindings: unknown,
  catalog: SceneAssetCatalog
): Scene3DPatternBase | null => {
  const bindings = rawBindings === undefined ? {} : record(rawBindings);
  if (!bindings) return null;
  if (pattern === 'projectile') return projectile(bindings, catalog);
  if (pattern === 'free-fall') return freeFall(bindings, catalog);
  return null;
};
