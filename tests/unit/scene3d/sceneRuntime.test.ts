import { describe, expect, it } from 'vitest';
import { DEV_SCENE_CATALOG } from '@/common/scene3d/catalog';
import { parseScene3DSpec } from '@/common/scene3d/sceneSpec';
import {advanceSceneSteps,planSceneCapture} from '@/renderer/components/Markdown/richUi/scene3d/sceneTimeline';
import {
  activeAnnotations,
  activeHighlights,
  evaluateCameraShot,
  evaluateKeyframeTransform,
  isTargetReleased,
  QUALITY_BUDGETS,
  selectQualityTier,
    totalSceneTriangles,
  scaleSceneCollider,
} from '@/renderer/components/Markdown/richUi/scene3d/sceneRuntime';

describe('sceneRuntime quality budgets and interpolation', () => {
  it('scales collision bounds and offsets with the rendered model',()=>{
    expect(scaleSceneCollider({shape:'cuboid',halfExtents:[1,2,3],offset:[0,-1,2]},[2,3,4])).toEqual({shape:'cuboid',halfExtents:[2,6,12],offset:[0,-3,8]});
    expect(scaleSceneCollider({shape:'ball',radius:0.5},[2,3,1])).toEqual({shape:'ball',radius:1.5});
  });
    it('advances physics exactly once per 60 Hz timeline step across repeated renders and seeking',()=>{
    const live:number[]=[];let step=0;
    for(const time of [0,0.1,0.1,0.25,0.5,1])step=advanceSceneSteps(step,time,at=>live.push(at));
    const replay:number[]=[];
    expect(advanceSceneSteps(0,1,at=>replay.push(at))).toBe(60);
    expect(live).toEqual(replay);
    expect(advanceSceneSteps(step,1,()=>{throw new Error('duplicate step');})).toBe(60);
  });
  it('keeps actual export duration and bounds the frame budget for both scene engines',()=>{
    const samples=planSceneCapture([1,3,2]);
    expect(samples.length).toBe(72);
    expect(samples.reduce((sum,s)=>sum+s.durationSec,0)).toBeCloseTo(6,8);
    expect(samples[0].time).toBe(0);
    expect(samples.at(-1)?.time).toBe(6);
    expect(planSceneCapture([60]).length).toBe(240);
    expect(planSceneCapture([60]).reduce((sum,s)=>sum+s.durationSec,0)).toBeCloseTo(60);
  });
  it('selects L0/L1/L2 tiers from hardware concurrency, reducedMotion, and triangle budgets', () => {
    expect(selectQualityTier({ totalTriangles: 5_000, hardwareConcurrency: 12 })).toEqual(QUALITY_BUDGETS.L2);
    expect(selectQualityTier({ totalTriangles: 5_000, hardwareConcurrency: 4 })).toEqual(QUALITY_BUDGETS.L1);
    expect(selectQualityTier({ totalTriangles: 5_000, hardwareConcurrency: 2 })).toEqual(QUALITY_BUDGETS.L0);
    expect(selectQualityTier({ totalTriangles: 5_000, hardwareConcurrency: 12, reducedMotion: true })).toEqual(
      QUALITY_BUDGETS.L0
    );
    expect(selectQualityTier({ totalTriangles: 200_000, hardwareConcurrency: 4 })).toEqual(QUALITY_BUDGETS.L0);

    const spec = parseScene3DSpec({ pattern: 'projectile', bindings: { angleDeg: 45, speed: 9 } })!;
    expect(totalSceneTriangles(spec, DEV_SCENE_CATALOG)).toBeGreaterThan(0);
  });

  it('interpolates keyframes linearly and clamps outside the time window', () => {
    const spec = parseScene3DSpec({
      durationSec: 6,
      assets: [{ id: 'node', asset: 'abstract.node', at: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }],
      keyframes: [
        { target: 'node', at: 1, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        { target: 'node', at: 3, position: [4, 2, -2], rotation: [0, 90, 0], scale: [2, 2, 2] },
      ],
    })!;
    const asset = spec.assets[0];
    expect(evaluateKeyframeTransform(spec.keyframes, 'node', 0, asset)?.position).toEqual([0, 0, 0]);
    expect(evaluateKeyframeTransform(spec.keyframes, 'node', 2, asset)).toEqual({
      position: [2, 1, -1],
      rotationDeg: [0, 45, 0],
      scale: [1.5, 1.5, 1.5],
    });
    expect(evaluateKeyframeTransform(spec.keyframes, 'node', 5, asset)?.position).toEqual([4, 2, -2]);
  });

  it('interpolates camera shots smoothly and respects top-view pitch', () => {
    const positions = new Map<string, readonly [number, number, number]>([
      ['a', [0, 1, 0]],
      ['b', [4, 3, 0]],
    ]);
    const shots = [
      { at: 0, mode: 'lookAt' as const, target: 'a', yawDeg: 0, pitchDeg: 10, distance: 10 },
      { at: 2, mode: 'top' as const, target: 'b', yawDeg: 90, pitchDeg: 20, distance: 14 },
    ];
    const mid = evaluateCameraShot(shots, 1, positions);
    expect(mid.yawDeg).toBeCloseTo(45, 5);
    expect(mid.pitchDeg).toBeCloseTo(44, 5); // (10 + 78) / 2
    expect(mid.distance).toBeCloseTo(12, 5);
    expect(mid.target).toEqual([2, 2, 0]);
  });

  it('evaluates active highlights, annotations, and release timing', () => {
    const actions = [
      { at: 1.5, kind: 'release' as const, target: 'ball' },
      { at: 1, kind: 'highlight' as const, target: 'ball' },
      { at: 2, kind: 'annotate' as const, target: 'ball', text: 'Đỉnh quỹ đạo' },
    ];
    expect(isTargetReleased(actions, 'ball', 1.0)).toBe(false);
    expect(isTargetReleased(actions, 'ball', 1.5)).toBe(true);
    expect(isTargetReleased(actions, 'other', 0)).toBe(true);
    expect(activeHighlights(actions, 1.5).has('ball')).toBe(true);
    expect(activeHighlights(actions, 4.0).has('ball')).toBe(false);
    expect(activeAnnotations(actions, 2.5)).toEqual([{ target: 'ball', text: 'Đỉnh quỹ đạo' }]);
    expect(activeAnnotations(actions, 6.0)).toEqual([]);
  });
});
