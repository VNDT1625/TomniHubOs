/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import useNarration from '@/renderer/hooks/system/useNarration';
import type { RichUiScene3D, RichUiSolid3D, RichUiTone, RichUiVec3 } from '../richUiSpec';
import { exportRichUiVideo } from '../MotionScene';
import { planSceneCapture } from './sceneTimeline';
import {
  DEFAULT_CAMERA,
  projectPoint,
  resolveScene3D,
  
  shadeFactor,
  type Camera3DState,
  type ProjectedPoint,
} from './scene3dMath';

const RAD = Math.PI / 180;


const TONE_BASE: Record<RichUiTone, string> = {
  neutral: '#8b93a7',
  info: '#4c8dff',
  success: '#39b980',
  warning: '#e8a33d',
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const toneBase = (tone: RichUiTone | undefined): string => TONE_BASE[tone ?? 'neutral'];

const withShade = (hex: string, factor: number): string => {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = Math.round(((value >> 16) & 0xff) * factor);
  const g = Math.round(((value >> 8) & 0xff) * factor);
  const b = Math.round((value & 0xff) * factor);
  return `rgb(${r}, ${g}, ${b})`;
};

const directionOf = (rotation: RichUiVec3): RichUiVec3 => {
  const yaw = rotation[0] * RAD;
  const pitch = rotation[1] * RAD;
  return [Math.cos(pitch) * Math.cos(yaw), Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw)];
};

const add = (position: RichUiVec3, direction: RichUiVec3, length: number): RichUiVec3 => [
  position[0] + direction[0] * length,
  position[1] + direction[1] * length,
  position[2] + direction[2] * length,
];

const sizeOf = (solid: RichUiSolid3D, fallback: RichUiVec3): RichUiVec3 => solid.size ?? fallback;

type Surface = Readonly<{ corners: readonly RichUiVec3[]; normal: RichUiVec3 }>;
const boxSurfaces = (center: RichUiVec3, size: RichUiVec3): Surface[] => {
  const [hx, hy, hz] = [Math.max(0.05, size[0]) / 2, Math.max(0.05, size[1]) / 2, Math.max(0.05, size[2]) / 2];
  const corner = (sx: number, sy: number, sz: number): RichUiVec3 => [
    center[0] + sx * hx,
    center[1] + sy * hy,
    center[2] + sz * hz,
  ];
  const a = corner(-1, -1, -1);
  const b = corner(1, -1, -1);
  const c = corner(1, 1, -1);
  const d = corner(-1, 1, -1);
  const e = corner(-1, -1, 1);
  const f = corner(1, -1, 1);
  const g = corner(1, 1, 1);
  const h = corner(-1, 1, 1);
  return [
    { corners: [a, b, c, d], normal: [0, 0, -1] },
    { corners: [e, f, g, h], normal: [0, 0, 1] },
    { corners: [a, b, f, e], normal: [0, -1, 0] },
    { corners: [d, c, g, h], normal: [0, 1, 0] },
    { corners: [a, d, h, e], normal: [-1, 0, 0] },
    { corners: [b, c, g, f], normal: [1, 0, 0] },
  ];
};

const drawPolygon = (ctx: CanvasRenderingContext2D, points: readonly (ProjectedPoint | null)[], fill: string): void => {
  if (points.some((point) => point === null)) return;
  ctx.beginPath();
  points.forEach((point, index) => {
    if (!point) return;
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
};

const draftScene = (
  ctx: CanvasRenderingContext2D,
  scene: RichUiScene3D,
  frameIndex: number,
  progress: number,
  camera: Camera3DState,
  width: number,
  height: number
): void => {
  ctx.clearRect(0, 0, width, height);
  const resolved = resolveScene3D(scene, frameIndex, progress);
  const project = (point: RichUiVec3): ProjectedPoint | null => projectPoint(point, camera, width, height);

  if (scene.grid) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.lineWidth = 1;
    for (let step = -5; step <= 5; step += 1) {
      for (const [from, to] of [
        [
          [step, 0, -5],
          [step, 0, 5],
        ],
        [
          [-5, 0, step],
          [5, 0, step],
        ],
      ] as const) {
        const start = project(from as RichUiVec3);
        const end = project(to as RichUiVec3);
        if (!start || !end) continue;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
      }
    }
  }

  if (scene.axes) {
    const origin = project([0, 0, 0]);
    for (const [axis, color] of [
      [[2, 0, 0], '#ef6b6b'],
      [[0, 2, 0], '#66c98a'],
      [[0, 0, 2], '#5b8dfa'],
    ] as const) {
      const end = project(axis as RichUiVec3);
      if (!origin || !end) continue;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }
  }

  const byId = new Map(resolved.solids.map((item) => [item.solid.id, item]));
  for (const trail of resolved.trails) {
    const owner = byId.get(trail.id);
    if (!owner) continue;
    const points = trail.points.map(project);
    if (points.some((point) => point === null)) continue;
    ctx.strokeStyle = withShade(toneBase(owner.solid.tone), 0.85);
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach((point, index) => {
      if (!point) return;
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  const ordered = resolved.solids
    .map((item) => ({ item, center: project(item.position) }))
    .filter(
      (entry): entry is { item: (typeof resolved.solids)[number]; center: ProjectedPoint } => entry.center !== null
    )
    .toSorted((left, right) => right.center.depth - left.center.depth);

  for (const { item, center } of ordered) {
    const { solid } = item;
    if (!item.visible) continue;
    const base = toneBase(solid.tone);
    const glow = item.highlight ? 18 : 0;
    ctx.shadowBlur = glow;
    ctx.shadowColor = base;
    if (solid.shape === 'box') {
      const surfaces = boxSurfaces(item.position, sizeOf(solid, [1, 1, 1]));
      const faces = surfaces
        .map((surface) => {
          const points = surface.corners.map(project);
          const depth = points.reduce((sum, point) => sum + (point?.depth ?? 0), 0) / Math.max(1, points.length);
          return { points, depth, normal: surface.normal };
        })
        .filter((face) => face.points.every((point) => point !== null))
        .toSorted((left, right) => right.depth - left.depth);
      for (const face of faces) drawPolygon(ctx, face.points, withShade(base, shadeFactor(face.normal)));
    } else if (solid.shape === 'sphere') {
      const radius = Math.max(0.05, sizeOf(solid, [1, 0, 0])[0] / 2) * center.scale;
      const gradient = ctx.createRadialGradient(
        center.x - radius * 0.35,
        center.y - radius * 0.35,
        Math.max(1, radius * 0.15),
        center.x,
        center.y,
        Math.max(1, radius)
      );
      gradient.addColorStop(0, withShade(base, 1.25));
      gradient.addColorStop(1, withShade(base, 0.6));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(center.x, center.y, Math.max(1, radius), 0, Math.PI * 2);
      ctx.fill();
    } else if (solid.shape === 'plane') {
      const [width_, , depth] = sizeOf(solid, [2, 0, 2]);
      const halfW = Math.max(0.05, width_) / 2;
      const halfD = Math.max(0.05, depth) / 2;
      const corners: RichUiVec3[] = [
        [item.position[0] - halfW, item.position[1], item.position[2] - halfD],
        [item.position[0] + halfW, item.position[1], item.position[2] - halfD],
        [item.position[0] + halfW, item.position[1], item.position[2] + halfD],
        [item.position[0] - halfW, item.position[1], item.position[2] + halfD],
      ];
      drawPolygon(ctx, corners.map(project), withShade(base, 0.95));
    } else if (solid.shape === 'arrow' || solid.shape === 'line') {
      const length = Math.max(0.1, sizeOf(solid, [1, 0, 0])[0]);
      const head = project(add(item.position, directionOf(item.rotation), length));
      if (!head) continue;
      ctx.strokeStyle = base;
      ctx.lineWidth = item.highlight ? 3.5 : 2.5;
      ctx.beginPath();
      ctx.moveTo(center.x, center.y);
      ctx.lineTo(head.x, head.y);
      ctx.stroke();
      if (solid.shape === 'arrow') {
        const angle = Math.atan2(head.y - center.y, head.x - center.x);
        const size = 9;
        ctx.fillStyle = base;
        ctx.beginPath();
        ctx.moveTo(head.x, head.y);
        ctx.lineTo(head.x - size * Math.cos(angle - 0.42), head.y - size * Math.sin(angle - 0.42));
        ctx.lineTo(head.x - size * Math.cos(angle + 0.42), head.y - size * Math.sin(angle + 0.42));
        ctx.closePath();
        ctx.fill();
      }
    } else if (solid.shape === 'label') {
      if (!solid.label) continue;
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#e7e9ee';
      ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(solid.label, center.x, center.y - 10);
    } else {
      ctx.fillStyle = base;
      ctx.beginPath();
      ctx.arc(center.x, center.y, item.highlight ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  if (scene.grid || scene.axes) return;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, Math.max(1, width - 1), Math.max(1, height - 1));
};

/** Host-rendered 3D scene. The model supplies bounded primitives, poses and
 * physics parameters; projection, shading and motion stay inside the renderer. */
const Scene3D: React.FC<{ scene: RichUiScene3D }> = ({ scene }) => {
  const { t } = useTranslation();
  const {
    enabled: narrationEnabled,
    setEnabled: setNarrationEnabled,
    speak,
    stop: stopNarration,
    prefetch,
    supported: narrationSupported,
  } = useNarration();
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [index, setIndex] = React.useState(0);
  const [progress, setProgress] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const [camera, setCamera] = React.useState<Camera3DState>(DEFAULT_CAMERA);
  const [exporting, setExporting] = React.useState(false);
  const [reduceMotion, setReduceMotion] = React.useState(false);
  const dragRef = React.useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const waitingForVoice = React.useRef(false);

  const frameCount = scene.frames.length;
  const active = Math.max(0, Math.min(index, Math.max(0, frameCount - 1)));
  const frame = scene.frames[active];
  const frameSeconds = Math.max(0.5, (frame?.durationMs ?? 5000) / 1000);
  const narrationText = frame?.narration ?? [frame?.title, frame?.description].filter(Boolean).join('. ') ?? '';

  React.useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduceMotion(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  React.useEffect(() => {
    const element = hostRef.current;
    if (!element) return;
    const sync = (nextWidth: number, nextHeight: number) => {
      if (nextWidth > 0 && nextHeight > 0)
        setSize((old) =>
          old.width === Math.round(nextWidth) && old.height === Math.round(nextHeight)
            ? old
            : { width: Math.round(nextWidth), height: Math.round(nextHeight) }
        );
    };
    const box = element.getBoundingClientRect();
    sync(box.width, box.height);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) sync(rect.width, rect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    setCamera(resolveScene3D(scene, active, 0).camera);
  }, [scene, active]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width < 2 || size.height < 2) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draftScene(ctx, scene, active, progress, camera, size.width, size.height);
  }, [scene, active, progress, camera, size]);

  React.useEffect(() => {
    if (!playing) {
      waitingForVoice.current = false;
      return;
    }
    if (reduceMotion) {
      setPlaying(false);
      setProgress(1);
      return;
    }
    let handle = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = Math.min(0.25, (now - last) / 1000);
      last = now;
      setProgress((current) => {
        const next = current + delta / frameSeconds;
        if (next < 1) return next;
        if (waitingForVoice.current) return 1;
        if (active < frameCount - 1) {
          setIndex(active + 1);
          return 0;
        }
        setPlaying(false);
        return 1;
      });
      handle = window.requestAnimationFrame(tick);
    };
    handle = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(handle);
  }, [playing, reduceMotion, frameSeconds, active, frameCount]);

  React.useEffect(() => {
    if (!playing || !narrationEnabled || !narrationSupported) {
      waitingForVoice.current = false;
      return;
    }
    waitingForVoice.current = true;
    const started = speak(narrationText, {
      onEnd: (reason) => {
        if (reason !== 'stopped') waitingForVoice.current = false;
      },
    });
    if (!started) waitingForVoice.current = false;
    const safety = window.setTimeout(
      () => {
        waitingForVoice.current = false;
      },
      Math.max(4_000, narrationText.length * 120)
    );
    return () => window.clearTimeout(safety);
  }, [playing, active, narrationText, narrationEnabled, narrationSupported, speak]);

  React.useEffect(() => {
    if (!narrationEnabled || !playing) return;
    const next = scene.frames[active + 1];
    if (!next) return;
    prefetch(next.narration ?? [next.title, next.description].filter(Boolean).join('. '));
  }, [narrationEnabled, playing, active, scene.frames, prefetch]);

  React.useEffect(() => {
    if (!playing) return;
    const stopWhenHidden = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => document.removeEventListener('visibilitychange', stopWhenHidden);
  }, [playing]);

  const stepBy = (delta: number) => {
    setPlaying(false);
    setProgress(0);
    setIndex((current) => Math.max(0, Math.min(frameCount - 1, current + delta)));
  };

  const restart = () => {
        if (exporting) return;
    if (!playing && progress >= 1) {
      setProgress(0);
      if (active === frameCount - 1) setIndex(0);
    }
    setPlaying(!playing);
  };

  const orbit = (deltaYaw: number, deltaPitch: number) => {
    setCamera((current) => ({
      ...current,
      yawDeg: current.yawDeg + deltaYaw,
      pitchDeg: clamp(current.pitchDeg + deltaPitch, -10, 85),
    }));
  };

  const exportVideo = async () => {
    const host = hostRef.current;
    if (!host || exporting) return;
    setPlaying(false);
    stopNarration();
    setExporting(true);
    try {
            const samples=planSceneCapture(scene.frames.map(frame=>Math.max(0.5,(frame.durationMs??5000)/1000)));
      await exportRichUiVideo({
        element: host,
        label: scene.frames[0]?.title ?? 'tomni-scene-3d',
                frames: samples.map(sample=>({text:'',durationSec:sample.durationSec})),
        showFrame: async (sample) => {
          const target = samples[sample];
          if (!target) return;
          setIndex(target.frameIndex);
                    setProgress(target.progress);
          setCamera(resolveScene3D(scene,target.frameIndex,target.progress).camera);
        },
      });
    } catch {
      // capturePage needs a visible window; the button simply re-enables.
    } finally {
      setExporting(false);
    }
  };

  const pointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { x: event.clientX, y: event.clientY, yaw: camera.yawDeg, pitch: camera.pitchDeg };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const pointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setCamera((current) => ({
      ...current,
      yawDeg: drag.yaw + (event.clientX - drag.x) * 0.4,
      pitchDeg: clamp(drag.pitch + (event.clientY - drag.y) * 0.3, -10, 85),
    }));
  };
  const pointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
    const wheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
    if ((!event.ctrlKey && !event.metaKey) || exporting) return;
    event.preventDefault();
    setCamera((current) => ({ ...current, distance: clamp(current.distance + event.deltaY * 0.01, 2, 40) }));
  };

  const narrationLabel = narrationEnabled
    ? t('messages.richUiStopNarrating', { defaultValue: 'Dừng đọc' })
    : t('messages.richUiNarrate', { defaultValue: 'Đọc nội dung' });
  const exportLabel = t('messages.richUiExportVideo', { defaultValue: 'Xuất video' });

  return (
    <div className='tomni-scene3d' data-testid='rich-ui-scene3d'>
      <div className='tomni-scene3d-heading'>
        <strong>{frame?.title ?? scene.frames[0]?.title ?? ''}</strong>
        {frame?.description && <span>{frame.description}</span>}
      </div>
      <div className='tomni-scene3d-stage' ref={hostRef}>
        <canvas
          ref={canvasRef}
          className='tomni-scene3d-canvas'
          role='img'
          aria-label={[frame?.title, frame?.description].filter(Boolean).join('. ')}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={pointerUp}
          onWheel={wheel}
        />
      </div>
      <div className='tomni-rich-ui-motion-controls'>
        <button
          type='button'
          onClick={() => stepBy(-1)}
          disabled={active === 0}
          aria-label={t('messages.scene3dPrev', { defaultValue: 'Khung trước' })}
        >
          ⏮
        </button>
        <button
          type='button'
          onClick={restart}
          aria-label={
            playing
              ? t('messages.scene3dPause', { defaultValue: 'Tạm dừng' })
              : t('messages.scene3dPlay', { defaultValue: 'Phát' })
          }
        >
          {playing ? '⏸' : '▶'}
        </button>
        <button
          type='button'
          onClick={() => stepBy(1)}
          disabled={active >= frameCount - 1}
          aria-label={t('messages.scene3dNext', { defaultValue: 'Khung sau' })}
        >
          ⏭
        </button>
        <input
          type='range'
          min={0}
          max={Math.max(0, frameCount - 1)}
          step={1}
          value={active}
          aria-label={t('messages.scene3dFrame', { defaultValue: 'Khung hình' })}
          onChange={(event) => {
            setPlaying(false);
            setProgress(0);
            setIndex(Number(event.target.value));
          }}
        />
        <span className='tomni-rich-ui-muted'>
          {active + 1}/{Math.max(1, frameCount)}
        </span>
        <button type='button' onClick={() => setNarrationEnabled(!narrationEnabled)} aria-pressed={narrationEnabled}>
          {narrationLabel}
        </button>
        <button
          type='button'
          onClick={() => orbit(-15, 0)}
          aria-label={t('messages.scene3dOrbitLeft', { defaultValue: 'Xoay trái' })}
        >
          ⟲
        </button>
        <button
          type='button'
          onClick={() => orbit(15, 0)}
          aria-label={t('messages.scene3dOrbitRight', { defaultValue: 'Xoay phải' })}
        >
          ⟳
        </button>
        <button
          type='button'
          onClick={() => setCamera(resolveScene3D(scene, active, 0).camera)}
          aria-label={t('messages.scene3dResetView', { defaultValue: 'Đặt lại góc nhìn' })}
        >
          ⤾
        </button>
        <button type='button' onClick={exportVideo} disabled={exporting} aria-label={exportLabel}>
          {exporting ? t('messages.richUiExporting', { defaultValue: 'Đang xuất…' }) : exportLabel}
        </button>
      </div>
    </div>
  );
};

export default Scene3D;
