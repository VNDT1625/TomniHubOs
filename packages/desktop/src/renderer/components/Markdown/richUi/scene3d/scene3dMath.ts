/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import type { RichUiCamera3D, RichUiPhysics3D, RichUiScene3D, RichUiSolid3D, RichUiVec3 } from '../richUiSpec';

export type Camera3DState = Readonly<{ yawDeg: number; pitchDeg: number; distance: number; target: RichUiVec3 }>;
export type ProjectedPoint = Readonly<{ x: number; y: number; depth: number; scale: number }>;
export type ResolvedSolid3D = Readonly<{
  solid: RichUiSolid3D;
  position: RichUiVec3;
  rotation: RichUiVec3;
  visible: boolean;
  highlight: boolean;
}>;
export type ResolvedScene3D = Readonly<{
  camera: Camera3DState;
  solids: readonly ResolvedSolid3D[];
  trails: readonly Readonly<{ id: string; points: readonly RichUiVec3[] }>[];
}>;

export const DEFAULT_CAMERA: Camera3DState = { yawDeg: 38, pitchDeg: 24, distance: 10, target: [0, 1, 0] };
export const DEFAULT_GRAVITY = 9.81;
export const WORLD_LIMIT = 50;
const FIELD_OF_VIEW_DEG = 45;
const RAD = Math.PI / 180;
const EPSILON = 1 / 240;
const TRAIL_SAMPLES = 24;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const clampWorld = (value: number): number => (Number.isFinite(value) ? clamp(value, -WORLD_LIMIT, WORLD_LIMIT) : 0);

/** Clamps an unchecked vector to the supported world box. */
export const safeVec3 = (value: RichUiVec3): RichUiVec3 => [
  clampWorld(value[0]),
  clampWorld(value[1]),
  clampWorld(value[2]),
];

export const lerpVec3 = (from: RichUiVec3, to: RichUiVec3, amount: number): RichUiVec3 => {
  const t = clamp(amount, 0, 1);
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
};

export const addVec3 = (left: RichUiVec3, right: RichUiVec3): RichUiVec3 =>
  safeVec3([left[0] + right[0], left[1] + right[1], left[2] + right[2]]);

const axisOffset = (axis: RichUiPhysics3D['axis'], value: number): RichUiVec3 => {
  if (axis === 'x') return [value, 0, 0];
  if (axis === 'z') return [0, 0, value];
  return [0, value, 0];
};

/**
 * Position of a host-computed physics driver at `seconds` into its frame.
 * Every preset is analytic so playback, scrubbing and video export agree.
 */
export const physicsPosition = (entry: RichUiPhysics3D, seconds: number, frameSeconds: number): RichUiVec3 => {
  const t = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const origin = safeVec3(entry.origin ?? [0, 0, 0]);
  const gravity = entry.gravity ?? DEFAULT_GRAVITY;
  const phase = (entry.phaseDeg ?? 0) * RAD;
  const period = Math.max(0.2, entry.periodSec ?? 2);
  switch (entry.preset) {
    case 'linear': {
      const span = Math.max(0.001, Number.isFinite(frameSeconds) ? frameSeconds : 1);
      return lerpVec3(origin, safeVec3(entry.end ?? [0, 0, 0]), t / span);
    }
    case 'projectile': {
      const speed = Math.max(0, entry.speed ?? 5);
      const angle = (entry.angleDeg ?? 45) * RAD;
      return safeVec3([
        origin[0] + speed * Math.cos(angle) * t,
        origin[1] + speed * Math.sin(angle) * t - 0.5 * gravity * t * t,
        origin[2],
      ]);
    }
    case 'fall':
      return safeVec3([origin[0], Math.max(0, origin[1] - 0.5 * gravity * t * t), origin[2]]);
    case 'pendulum': {
      const length = Math.max(0.1, entry.length ?? 2);
      const amplitude = Math.max(0, entry.amplitude ?? 30) * RAD;
      const pivot = safeVec3(entry.pivot ?? origin);
      const swing = amplitude * Math.cos((2 * Math.PI * t) / period + phase);
      return safeVec3([pivot[0] + length * Math.sin(swing), pivot[1] - length * Math.cos(swing), pivot[2]]);
    }
    case 'orbit': {
      const radius = Math.max(0.1, entry.radius ?? 3);
      const center = safeVec3(entry.center ?? origin);
      const angle = (2 * Math.PI * t) / period + phase;
      return safeVec3([center[0] + radius * Math.cos(angle), center[1], center[2] + radius * Math.sin(angle)]);
    }
    case 'wave': {
      const amplitude = entry.amplitude ?? 0.6;
      const wavelength = Math.max(0.1, entry.length ?? 2);
      const y =
        origin[1] + amplitude * Math.sin((2 * Math.PI * origin[0]) / wavelength - (2 * Math.PI * t) / period + phase);
      return safeVec3([origin[0], y, origin[2]]);
    }
    case 'spring':
      return addVec3(
        origin,
        axisOffset(entry.axis, (entry.amplitude ?? 1) * Math.sin((2 * Math.PI * t) / period + phase))
      );
    default:
      return origin;
  }
};

/** Finite-difference velocity, used to orient vectors that track a driver. */
export const physicsVelocity = (entry: RichUiPhysics3D, seconds: number, frameSeconds: number): RichUiVec3 => {
  const ahead = physicsPosition(entry, seconds + EPSILON, frameSeconds);
  const behind = physicsPosition(entry, Math.max(0, seconds - EPSILON), frameSeconds);
  const span = seconds > 0 ? 2 * EPSILON : EPSILON;
  return [(ahead[0] - behind[0]) / span, (ahead[1] - behind[1]) / span, (ahead[2] - behind[2]) / span];
};

/** Yaw/pitch degrees that point an arrow or line along the given direction. */
export const directionRotation = (direction: RichUiVec3): RichUiVec3 => {
  const [x, y, z] = direction;
  const flat = Math.hypot(x, z);
  if (flat < 1e-6 && Math.abs(y) < 1e-6) return [0, 0, 0];
  return [Math.atan2(z, x) / RAD, Math.atan2(y, flat) / RAD, 0];
};

export const cameraFromFrame = (camera: RichUiCamera3D | undefined, base: Camera3DState): Camera3DState => {
  if (!camera) return base;
  return {
    yawDeg: clamp(camera.yawDeg, -360, 360),
    pitchDeg: clamp(camera.pitchDeg, -80, 85),
    distance: clamp(camera.distance, 2, 40),
    target: safeVec3(camera.target ?? base.target),
  };
};

/**
 * Projects a world point into canvas space. Returns null behind the camera so
 * callers can skip clipped geometry instead of drawing mirrored points.
 */
export const projectPoint = (
  point: RichUiVec3,
  camera: Camera3DState,
  width: number,
  height: number
): ProjectedPoint | null => {
  if (!(width > 0) || !(height > 0)) return null;
  const yaw = camera.yawDeg * RAD;
  const pitch = clamp(camera.pitchDeg, -85, 85) * RAD;
  const distance = Math.max(0.5, camera.distance);
  const forward: RichUiVec3 = [-Math.cos(pitch) * Math.cos(yaw), -Math.sin(pitch), -Math.cos(pitch) * Math.sin(yaw)];
  const right: RichUiVec3 = [-Math.sin(yaw), 0, Math.cos(yaw)];
  const up: RichUiVec3 = [-Math.sin(pitch) * Math.cos(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.sin(yaw)];
  const eye: RichUiVec3 = [
    camera.target[0] - forward[0] * distance,
    camera.target[1] - forward[1] * distance,
    camera.target[2] - forward[2] * distance,
  ];
  const dx = point[0] - eye[0];
  const dy = point[1] - eye[1];
  const dz = point[2] - eye[2];
  const depth = dx * forward[0] + dy * forward[1] + dz * forward[2];
  if (!(depth > 0.25)) return null;
  const focal = height / (2 * Math.tan((FIELD_OF_VIEW_DEG * RAD) / 2));
  const scale = focal / depth;
  return {
    x: width / 2 + scale * (dx * right[0] + dy * right[1] + dz * right[2]),
    y: height / 2 - scale * (dx * up[0] + dy * up[1] + dz * up[2]),
    depth,
    scale,
  };
};

const LIGHT: RichUiVec3 = [0.38, 0.86, 0.34];

/** Simple lambert factor so host-rendered solids read as three-dimensional. */
export const shadeFactor = (normal: RichUiVec3): number => {
  const length = Math.hypot(normal[0], normal[1], normal[2]) || 1;
  const dot = (normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2]) / length;
  return 0.55 + 0.45 * Math.max(0, dot);
};

const easeInOut = (value: number): number => {
  const t = clamp(value, 0, 1);
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
};

/**
 * Resolves every solid for a frame and progress. Manual keyframes interpolate
 * from the previous frame that mentioned the solid; physics drivers override
 * their target for the duration of the frame.
 */
export const resolveScene3D = (scene: RichUiScene3D, frameIndex: number, progress: number): ResolvedScene3D => {
  const frames = scene.frames;
  const index = frames.length ? clamp(Math.round(frameIndex), 0, frames.length - 1) : 0;
  const frame = frames[index];
  const amount = easeInOut(progress);
  const states = new Map<string, ResolvedSolid3D>();
  for (const solid of scene.solids) {
    states.set(solid.id, {
      solid,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      visible: true,
      highlight: false,
    });
  }
  if (!frame) {
    return { camera: DEFAULT_CAMERA, solids: [...states.values()], trails: [] };
  }
  for (const pose of frame.poses ?? []) {
    const current = states.get(pose.id);
    if (!current) continue;
    let start = current.position;
    for (let back = index - 1; back >= 0; back -= 1) {
      const previous = frames[back]?.poses?.find((item) => item.id === pose.id);
      if (previous) {
        start = previous.position;
        break;
      }
    }
    states.set(pose.id, {
      ...current,
      position: safeVec3(lerpVec3(start, pose.position, amount)),
      rotation: pose.rotation ?? current.rotation,
      visible: pose.visible ?? true,
      highlight: pose.highlight ?? false,
    });
  }
  const frameSeconds = Math.max(0.2, (frame.durationMs ?? 5000) / 1000);
  const seconds = clamp(progress, 0, 1) * frameSeconds;
  const trails: { id: string; points: readonly RichUiVec3[] }[] = [];
  for (const entry of frame.physics ?? []) {
    const current = states.get(entry.target);
    if (!current) continue;
    const position = physicsPosition(entry, seconds, frameSeconds);
    const rotation =
      current.solid.shape === 'arrow' || current.solid.shape === 'line'
        ? directionRotation(physicsVelocity(entry, seconds, frameSeconds))
        : current.rotation;
    states.set(entry.target, { ...current, position, rotation });
    if (entry.trail && progress > 0) {
      const points: RichUiVec3[] = [];
      const reached = Math.max(2, Math.round(TRAIL_SAMPLES * clamp(progress, 0, 1)));
      for (let step = 0; step <= reached; step += 1) {
        points.push(physicsPosition(entry, (seconds * step) / reached, frameSeconds));
      }
      trails.push({ id: entry.target, points });
    }
  }
  let base = DEFAULT_CAMERA;
  for (let back = index; back >= 0; back -= 1) {
    const candidate = frames[back]?.camera;
    if (candidate) {
      base = cameraFromFrame(candidate, DEFAULT_CAMERA);
      break;
    }
  }
  return { camera: base, solids: [...states.values()], trails };
};

/** Discrete samples used by video export and trail rendering. */
export const sampleProgress = (stepCount: number): number[] => {
  const count = Math.max(1, Math.round(stepCount));
  return Array.from({ length: count }, (_, step) => (step + 1) / count);
};
