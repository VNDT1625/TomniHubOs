import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAMERA,
  physicsPosition,
  projectPoint,
  resolveScene3D,
  sampleProgress,
  shadeFactor,
  type Camera3DState,
} from '@/renderer/components/Markdown/richUi/scene3d/scene3dMath';
import type { RichUiPhysics3D, RichUiScene3D } from '@/renderer/components/Markdown/richUi/richUiSpec';

const frontCamera: Camera3DState = { yawDeg: 0, pitchDeg: 0, distance: 10, target: [0, 0, 0] };

const scene = (physics?: RichUiPhysics3D): RichUiScene3D => ({
  grid: true,
  axes: true,
  solids: [
    { id: 'ball', shape: 'sphere', size: [1, 1, 1] },
    { id: 'floor', shape: 'plane', size: [4, 0, 4] },
  ],
  frames: [
    { title: 'Start', poses: [{ id: 'ball', position: [0, 2, 0] }] },
    { title: 'End', poses: [{ id: 'ball', position: [0, 4, 0] }], ...(physics ? { physics: [physics] } : {}) },
  ],
});

describe('scene3d projection', () => {
  it('projects the camera target to the viewport centre', () => {
    const point = projectPoint([0, 0, 0], frontCamera, 800, 450);
    expect(point).not.toBeNull();
    expect(point?.x).toBeCloseTo(400, 3);
    expect(point?.y).toBeCloseTo(225, 3);
  });

  it('drops points behind the camera', () => {
    expect(projectPoint([20, 0, 0], frontCamera, 800, 450)).toBeNull();
    expect(projectPoint([0, 0, 20], frontCamera, 800, 450)).not.toBeNull();
  });

  it('keeps shading bounded and brighter for lit normals', () => {
    expect(shadeFactor([0, 1, 0])).toBeGreaterThan(shadeFactor([0, -1, 0]));
    for (const normal of [
      [0, 1, 0],
      [1, 0, 0],
      [0, -1, 0],
    ] as const) {
      const factor = shadeFactor(normal);
      expect(factor).toBeGreaterThanOrEqual(0.45);
      expect(factor).toBeLessThanOrEqual(1.25);
    }
  });
});

describe('scene3d physics', () => {
  it('starts a projectile at its origin and peaks near the analytic apex', () => {
    const driver: RichUiPhysics3D = {
      preset: 'projectile',
      target: 'ball',
      origin: [0, 0, 0],
      speed: 10,
      angleDeg: 45,
      gravity: 9.81,
    };
    expect(physicsPosition(driver, 0, 3)).toEqual([0, 0, 0]);
    const apexSeconds = (10 * Math.sin((45 * Math.PI) / 180)) / 9.81;
    const apex = physicsPosition(driver, apexSeconds, 3);
    expect(apex[1]).toBeCloseTo((10 * 10 * Math.sin((45 * Math.PI) / 180) ** 2) / (2 * 9.81), 1);
    expect(apex[1]).toBeGreaterThan(physicsPosition(driver, 0.1, 3)[1]);
  });

  it('keeps a pendulum inside its radius and returns near its start each period', () => {
    const driver: RichUiPhysics3D = {
      preset: 'pendulum',
      target: 'ball',
      pivot: [0, 5, 0],
      length: 3,
      periodSec: 2,
    };
    for (const seconds of [0, 0.5, 1, 1.5, 2]) {
      const [x, y, z] = physicsPosition(driver, seconds, 2);
      const distance = Math.hypot(x - 0, y - 5, z - 0);
      expect(distance).toBeCloseTo(3, 5);
    }
    const start = physicsPosition(driver, 0, 2);
    const nextPeriod = physicsPosition(driver, 2, 2);
    expect(nextPeriod[0]).toBeCloseTo(start[0], 5);
    expect(nextPeriod[1]).toBeCloseTo(start[1], 5);
  });

  it('closes an orbit after one period and clamps to the world box', () => {
    const driver: RichUiPhysics3D = { preset: 'orbit', target: 'ball', radius: 4, periodSec: 3, center: [0, 2, 0] };
    const start = physicsPosition(driver, 0, 3);
    const closed = physicsPosition(driver, 3, 3);
    expect(closed[0]).toBeCloseTo(start[0], 4);
    expect(closed[2]).toBeCloseTo(start[2], 4);
    const clamped = physicsPosition({ ...driver, radius: 4, speed: 100 }, 0.01, 3);
    expect(Math.abs(clamped[0])).toBeLessThanOrEqual(50);
  });

  it('keeps a wave on its axis and within amplitude', () => {
    const driver: RichUiPhysics3D = {
      preset: 'wave',
      target: 'ball',
      origin: [0, 2, 0],
      amplitude: 1.5,
      periodSec: 2,
      axis: 'y',
    };
    const values = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1.05].map((t) => physicsPosition(driver, t, 2));
    expect(values.every((point) => Math.abs(point[1] - 2) <= 1.5001)).toBe(true);
    expect(values.every((point) => point[0] === 0 && point[2] === 0)).toBe(true);
  });
});

describe('scene3d resolution', () => {
  it('interpolates poses between frames and honours progress endpoints', () => {
    const start = resolveScene3D(scene(), 1, 0);
    const end = resolveScene3D(scene(), 1, 1);
    const ballStart = start.solids.find((item) => item.solid.id === 'ball');
    const ballEnd = end.solids.find((item) => item.solid.id === 'ball');
    expect(ballStart?.position[1]).toBeCloseTo(2, 5);
    expect(ballEnd?.position[1]).toBeCloseTo(4, 5);
  });

  it('overrides pose position with physics and samples a bounded trail', () => {
    const driver: RichUiPhysics3D = { preset: 'fall', target: 'ball', origin: [0, 6, 0], gravity: 9.81, trail: true };
    const resolved = resolveScene3D(scene(driver), 1, 0.5);
    const ball = resolved.solids.find((item) => item.solid.id === 'ball');
    expect(ball?.position[1]).toBeLessThan(6);
    expect(resolved.trails).toHaveLength(1);
    expect(resolved.trails[0]?.points.length).toBeGreaterThan(2);
    expect(resolved.trails[0]?.points.length).toBeLessThanOrEqual(25);
  });

  it('is deterministic for identical inputs', () => {
    const driver: RichUiPhysics3D = { preset: 'spring', target: 'ball', origin: [0, 2, 0], amplitude: 1, periodSec: 1 };
    const first = resolveScene3D(scene(driver), 1, 0.37);
    const second = resolveScene3D(scene(driver), 1, 0.37);
    expect(second).toEqual(first);
  });

  it('falls back to the default camera when no frame declares one', () => {
    expect(resolveScene3D(scene(), 0, 0).camera).toEqual(DEFAULT_CAMERA);
  });

  it('produces ascending export samples that never exceed 1', () => {
    expect(sampleProgress(4)).toEqual([0.25, 0.5, 0.75, 1]);
  });
});
