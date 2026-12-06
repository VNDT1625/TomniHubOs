/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { findSceneAsset, sceneAssetLod, type SceneAssetCatalog, type SceneAssetCollider, type SceneVec3 } from '@/common/scene3d/catalog';
import type {
  Scene3DAction,
  Scene3DAssetInstance,
  Scene3DCameraShot,
  Scene3DKeyframe,
  Scene3DSpec,
} from '@/common/scene3d/sceneSpec';

export type QualityTier = 'L0' | 'L1' | 'L2';

export type QualityBudget = Readonly<{
  tier: QualityTier;
  maxTriangles: number;
  maxTextureSize: number;
  shadows: boolean;
  shadowMapSize: number;
  maxDpr: number;
}>;

export const QUALITY_BUDGETS: Readonly<Record<QualityTier, QualityBudget>> = {
  L0: { tier: 'L0', maxTriangles: 60_000, maxTextureSize: 512, shadows: false, shadowMapSize: 0, maxDpr: 1 },
  L1: { tier: 'L1', maxTriangles: 150_000, maxTextureSize: 1024, shadows: true, shadowMapSize: 1024, maxDpr: 1.5 },
  L2: { tier: 'L2', maxTriangles: 300_000, maxTextureSize: 2048, shadows: true, shadowMapSize: 2048, maxDpr: 2 },
};

export type EvaluatedTransform = Readonly<{
  position: readonly [number, number, number];
  rotationDeg: readonly [number, number, number];
  scale: readonly [number, number, number];
}>;

export type EvaluatedCamera = Readonly<{
  yawDeg: number;
  pitchDeg: number;
  distance: number;
  target: readonly [number, number, number];
}>;

export type ActiveAnnotation = Readonly<{
  target: string;
  text: string;
}>;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const lerp = (start: number, end: number, alpha: number): number => start + (end - start) * alpha;

const lerpVec3 = (
  start: readonly [number, number, number],
  end: readonly [number, number, number],
  alpha: number
): readonly [number, number, number] => [
  lerp(start[0], end[0], alpha),
  lerp(start[1], end[1], alpha),
  lerp(start[2], end[2], alpha),
];

const smoothstep = (t: number): number => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** Match collider geometry and offset to visual scale. Nonuniform spheres use an enclosing radius. */
export const scaleSceneCollider = (collider:SceneAssetCollider,scale:SceneVec3):SceneAssetCollider => {
  if(collider.shape==='none')return collider;
  const offset=collider.offset?.map((v,i)=>v*scale[i]) as unknown as SceneVec3|undefined;
  return collider.shape==='ball'
    ? {shape:'ball',radius:collider.radius*Math.max(...scale),...(offset?{offset}:{})}
    : {shape:'cuboid',halfExtents:collider.halfExtents.map((v,i)=>v*scale[i]) as unknown as SceneVec3,...(offset?{offset}:{})};
};
export const totalSceneTriangles = (spec: Scene3DSpec, catalog: SceneAssetCatalog): number => {
  let total = 0;
  for (const item of spec.assets) {
    const entry = findSceneAsset(catalog, item.asset);
    const lod = entry ? sceneAssetLod(entry) : undefined;
    total += lod?.triangles ?? 0;
  }
  return total;
};

/**
 * Picks L0/L1/L2 performance budget based on scene triangle count,
 * hardware concurrency, and reduced-motion preference.
 */
export const selectQualityTier = (
  params: Readonly<{
    totalTriangles: number;
    hardwareConcurrency?: number;
    reducedMotion?: boolean;
    preferred?: QualityTier;
  }>
): QualityBudget => {
  if (params.preferred) return QUALITY_BUDGETS[params.preferred];
  if (params.reducedMotion || (params.hardwareConcurrency !== undefined && params.hardwareConcurrency <= 2)) {
    return QUALITY_BUDGETS.L0;
  }
  if (params.totalTriangles > QUALITY_BUDGETS.L1.maxTriangles) {
    // Scene exceeds L1 triangle budget: disable shadows and drop DPR to stay responsive.
    return QUALITY_BUDGETS.L0;
  }
  if (
    params.hardwareConcurrency !== undefined &&
    params.hardwareConcurrency >= 8 &&
    params.totalTriangles <= QUALITY_BUDGETS.L2.maxTriangles
  ) {
    return QUALITY_BUDGETS.L2;
  }
  return QUALITY_BUDGETS.L1;
};

export const evaluateKeyframeTransform = (
  keyframes: readonly Scene3DKeyframe[] | undefined,
  target: string,
  elapsed: number,
  fallbackAsset: Scene3DAssetInstance
): EvaluatedTransform | null => {
  const frames = keyframes?.filter((frame) => frame.target === target);
  if (!frames || frames.length === 0) return null;

  const first = frames[0];
  if (elapsed <= first.at) {
    return {
      position: first.position,
      rotationDeg: first.rotation ?? fallbackAsset.rotation,
      scale: first.scale ?? fallbackAsset.scale,
    };
  }

  const last = frames[frames.length - 1];
  if (elapsed >= last.at) {
    return {
      position: last.position,
      rotationDeg: last.rotation ?? fallbackAsset.rotation,
      scale: last.scale ?? fallbackAsset.scale,
    };
  }

  for (let i = 0; i < frames.length - 1; i += 1) {
    const prev = frames[i];
    const next = frames[i + 1];
    if (elapsed >= prev.at && elapsed <= next.at) {
      const span = next.at - prev.at;
      const alpha = span > 0 ? clamp((elapsed - prev.at) / span, 0, 1) : 1;
      return {
        position: lerpVec3(prev.position, next.position, alpha),
        rotationDeg: lerpVec3(prev.rotation ?? fallbackAsset.rotation, next.rotation ?? fallbackAsset.rotation, alpha),
        scale: lerpVec3(prev.scale ?? fallbackAsset.scale, next.scale ?? fallbackAsset.scale, alpha),
      };
    }
  }

  return {
    position: last.position,
    rotationDeg: last.rotation ?? fallbackAsset.rotation,
    scale: last.scale ?? fallbackAsset.scale,
  };
};

const shotTargetVec = (
  shot: Scene3DCameraShot,
  positions: ReadonlyMap<string, readonly [number, number, number]>
): readonly [number, number, number] => (shot.target ? positions.get(shot.target) : undefined) ?? [0, 1, 0];

const shotPitch = (shot: Scene3DCameraShot): number =>
  shot.mode === 'top' ? Math.max(shot.pitchDeg, 78) : shot.pitchDeg;

/** Smoothly interpolates between adjacent camera keyframes. */
export const evaluateCameraShot = (
  shots: readonly Scene3DCameraShot[],
  elapsed: number,
  positions: ReadonlyMap<string, readonly [number, number, number]>
): EvaluatedCamera => {
  if (shots.length === 0) {
    return { yawDeg: 35, pitchDeg: 18, distance: 12, target: [0, 1, 0] };
  }
  const first = shots[0];
  if (shots.length === 1 || elapsed <= first.at) {
    return {
      yawDeg: first.yawDeg,
      pitchDeg: shotPitch(first),
      distance: first.distance,
      target: shotTargetVec(first, positions),
    };
  }
  const last = shots[shots.length - 1];
  if (elapsed >= last.at) {
    return {
      yawDeg: last.yawDeg,
      pitchDeg: shotPitch(last),
      distance: last.distance,
      target: shotTargetVec(last, positions),
    };
  }
  for (let i = 0; i < shots.length - 1; i += 1) {
    const prev = shots[i];
    const next = shots[i + 1];
    if (elapsed >= prev.at && elapsed <= next.at) {
      const span = next.at - prev.at;
      const alpha = span > 0 ? smoothstep((elapsed - prev.at) / span) : 1;
      return {
        yawDeg: lerp(prev.yawDeg, next.yawDeg, alpha),
        pitchDeg: lerp(shotPitch(prev), shotPitch(next), alpha),
        distance: lerp(prev.distance, next.distance, alpha),
        target: lerpVec3(shotTargetVec(prev, positions), shotTargetVec(next, positions), alpha),
      };
    }
  }
  return {
    yawDeg: last.yawDeg,
    pitchDeg: shotPitch(last),
    distance: last.distance,
    target: shotTargetVec(last, positions),
  };
};

export const activeHighlights = (actions: readonly Scene3DAction[], elapsed: number): ReadonlySet<string> => {
  const highlighted = new Set<string>();
  for (const action of actions) {
    if (action.kind === 'highlight' && elapsed >= action.at && elapsed <= action.at + 2.2) {
      highlighted.add(action.target);
    }
  }
  return highlighted;
};

export const activeAnnotations = (actions: readonly Scene3DAction[], elapsed: number): readonly ActiveAnnotation[] => {
  const list: ActiveAnnotation[] = [];
  for (const action of actions) {
    if (action.kind === 'annotate' && action.text && elapsed >= action.at && elapsed <= action.at + 3.2) {
      list.push({ target: action.target, text: action.text });
    }
  }
  return list;
};

export const isTargetReleased = (actions: readonly Scene3DAction[], target: string, elapsed: number): boolean => {
  let firstReleaseAt: number | null = null;
  for (const action of actions) {
    if (action.kind === 'release' && action.target === target) {
      firstReleaseAt = firstReleaseAt === null ? action.at : Math.min(firstReleaseAt, action.at);
    }
  }
  return firstReleaseAt === null || elapsed >= firstReleaseAt;
};
