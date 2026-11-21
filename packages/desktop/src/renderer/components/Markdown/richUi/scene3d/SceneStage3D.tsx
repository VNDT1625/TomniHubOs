/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { ipcBridge } from '@/common';
import { DEV_SCENE_CATALOG, findSceneAsset, type SceneAssetCatalog } from '@/common/scene3d/catalog';
import type { Scene3DAssetInstance, Scene3DCameraShot, Scene3DSpec } from '@/common/scene3d/sceneSpec';
import useNarration from '@/renderer/hooks/system/useNarration';

const RAD = Math.PI / 180;
const FIXED_STEP = 1 / 60;
const BACKGROUND: Record<Scene3DSpec['environment']['preset'], string> = {
  lab: '#0d1014',
  space: '#05060a',
  abstract: '#12101a',
};

let rapierReady: Promise<void> | null = null;
const ensureRapier = (): Promise<void> => (rapierReady ??= RAPIER.init());

type RapierWorld = InstanceType<typeof RAPIER.World>;
type RapierBody = ReturnType<RapierWorld['createRigidBody']>;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const activeShot = (shots: readonly Scene3DCameraShot[], elapsed: number): Scene3DCameraShot => {
  let current = shots[0];
  for (const shot of shots) if (shot.at <= elapsed) current = shot;
  return current;
};

const sceneTarget = (shot: Scene3DCameraShot, positions: ReadonlyMap<string, THREE.Vector3>): THREE.Vector3 =>
  (shot.target ? positions.get(shot.target)?.clone() : undefined) ?? new THREE.Vector3(0, 1, 0);

const CameraRig: React.FC<{
  shot: Scene3DCameraShot;
  orbit: { yaw: number; pitch: number; zoom: number };
  positions: React.RefObject<Map<string, THREE.Vector3>>;
}> = ({ shot, orbit, positions }) => {
  const { camera } = useThree();
  const apply = React.useCallback(() => {
    const target = sceneTarget(shot, positions.current ?? new Map());
    const distance = clamp(shot.distance + orbit.zoom, 2, 40);
    const phi = clamp(90 - shot.pitchDeg - orbit.pitch, 2, 178) * RAD;
    const theta = (shot.yawDeg + orbit.yaw) * RAD;
    camera.position.setFromSphericalCoords(distance, phi, theta).add(target);
    camera.lookAt(target);
  }, [camera, orbit.pitch, orbit.yaw, orbit.zoom, positions, shot]);
  React.useEffect(apply, [apply]);
  useFrame(apply);
  return null;
};

const SceneContent: React.FC<{
  spec: Scene3DSpec;
  catalog: SceneAssetCatalog;
  urls: Readonly<Record<string, string>>;
  playing: boolean;
  seekNonce: number;
  seekTime: number;
  elapsed: number;
  orbit: { yaw: number; pitch: number; zoom: number };
  onLoadError: () => void;
}> = ({ spec, catalog, urls, playing, seekNonce, seekTime, elapsed, orbit, onLoadError }) => {
  const [scenes, setScenes] = React.useState<ReadonlyMap<string, THREE.Group>>(new Map());
  const objects = React.useRef(new Map<string, THREE.Object3D>());
  const positions = React.useRef(new Map<string, THREE.Vector3>());
  const world = React.useRef<RapierWorld | null>(null);
  const bodies = React.useRef(new Map<string, RapierBody>());
  const accumulator = React.useRef(0);

  React.useEffect(() => {
    let live = true;
    const loader = new GLTFLoader();
    Promise.all(
      spec.assets.map(async (item) => {
        const url = urls[item.asset];
        if (!url) throw new Error('missing scene asset url');
        const gltf = await loader.loadAsync(url);
        return [item.id, gltf.scene] as const;
      })
    )
      .then((entries) => {
        if (live) setScenes(new Map(entries));
      })
      .catch(() => {
        if (live) onLoadError();
      });
    return () => {
      live = false;
    };
  }, [spec, urls, onLoadError]);

  React.useEffect(() => {
    let live = true;
    const sync = () => {
      for (const [id, body] of bodies.current) {
        const translation = body.translation();
        const rotation = body.rotation();
        const position = new THREE.Vector3(translation.x, translation.y, translation.z);
        positions.current.set(id, position);
        const object = objects.current.get(id);
        if (object) {
          object.position.copy(position);
          object.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
        }
      }
    };
    void (async () => {
      await ensureRapier();
      if (!live || scenes.size === 0) return;
      world.current?.free();
      bodies.current.clear();
      positions.current.clear();
      const gravity = spec.physics?.gravity ?? [0, -9.81, 0];
      const next = new RAPIER.World({ x: gravity[0], y: gravity[1], z: gravity[2] });
      const materials = new Map(spec.physics?.bodies.map((body) => [body.target, body.material]) ?? []);
      for (const item of spec.assets) {
        const entry = findSceneAsset(catalog, item.asset);
        if (!entry) continue;
        const kind = spec.physics?.bodies.find((body) => body.target === item.id)?.type ?? 'fixed';
        const description =
          kind === 'dynamic'
            ? RAPIER.RigidBodyDesc.dynamic()
            : kind === 'kinematic'
              ? RAPIER.RigidBodyDesc.kinematicPositionBased()
              : RAPIER.RigidBodyDesc.fixed();
        description.setTranslation(item.at[0], item.at[1], item.at[2]);
        const body = next.createRigidBody(description);
        bodies.current.set(item.id, body);
        positions.current.set(item.id, new THREE.Vector3(...item.at));
        const material = materials.get(item.id);
        const collider = entry.collider;
        if (collider.shape === 'ball') {
          const shape = RAPIER.ColliderDesc.ball(collider.radius);
          if (collider.offset) shape.setTranslation(...collider.offset);
          shape.setRestitution(material?.restitution ?? 0.3);
          shape.setFriction(material?.friction ?? 0.7);
          next.createCollider(shape, body);
        } else if (collider.shape === 'cuboid') {
          const shape = RAPIER.ColliderDesc.cuboid(...collider.halfExtents);
          if (collider.offset) shape.setTranslation(...collider.offset);
          shape.setRestitution(material?.restitution ?? 0.3);
          shape.setFriction(material?.friction ?? 0.7);
          next.createCollider(shape, body);
        }
      }
      for (const initial of spec.physics?.initial ?? []) {
        bodies.current
          .get(initial.target)
          ?.setLinvel({ x: initial.velocity[0], y: initial.velocity[1], z: initial.velocity[2] }, true);
      }
      world.current = next;
      const steps = Math.min(600, Math.round(seekTime / FIXED_STEP));
      for (let step = 0; step < steps; step += 1) next.step();
      accumulator.current = 0;
      sync();
    })();
    return () => {
      live = false;
      world.current?.free();
      world.current = null;
      bodies.current.clear();
    };
  }, [catalog, scenes, seekNonce, seekTime, spec]);

  useFrame((_, delta) => {
    const active = world.current;
    if (!active || !playing) return;
    accumulator.current += Math.min(0.1, delta);
    let steps = 0;
    while (accumulator.current >= FIXED_STEP && steps < 4) {
      active.step();
      accumulator.current -= FIXED_STEP;
      steps += 1;
    }
    for (const [id, body] of bodies.current) {
      const translation = body.translation();
      const rotation = body.rotation();
      const position = new THREE.Vector3(translation.x, translation.y, translation.z);
      positions.current.set(id, position);
      const object = objects.current.get(id);
      if (object) {
        object.position.copy(position);
        object.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      }
    }
  });

  const shot = activeShot(spec.camera, elapsed);
  return (
    <>
      <color attach='background' args={[BACKGROUND[spec.environment.preset]]} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[6, 10, 5]} intensity={1.6} />
      {spec.environment.grid && <gridHelper args={[20, 20, '#2a3346', '#1a2130']} />}
      {spec.environment.axes && <axesHelper args={[2]} />}
      {spec.assets.map((item) => (
        <group
          key={item.id}
          ref={(object) => {
            if (object) objects.current.set(item.id, object);
            else objects.current.delete(item.id);
          }}
          position={item.at}
          rotation={item.rotation.map((value) => value * RAD) as [number, number, number]}
          scale={item.scale}
        >
          {scenes.has(item.id) && <primitive object={scenes.get(item.id) as THREE.Group} />}
        </group>
      ))}
      <CameraRig shot={shot} orbit={orbit} positions={positions} />
    </>
  );
};

/** Host-rendered asset scene: catalog meshes, Rapier physics and a bounded camera. */
const SceneStage3D: React.FC<{ spec: Scene3DSpec; catalog?: SceneAssetCatalog }> = ({
  spec,
  catalog = DEV_SCENE_CATALOG,
}) => {
  const { t } = useTranslation();
  const { enabled: narrationEnabled, setEnabled: setNarrationEnabled, speak, stop, supported } = useNarration();
  const [urls, setUrls] = React.useState<Record<string, string> | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [elapsed, setElapsed] = React.useState(0);
  const [seek, setSeek] = React.useState({ nonce: 0, time: 0 });
  const [orbit, setOrbit] = React.useState({ yaw: 0, pitch: 0, zoom: 0 });
  const drag = React.useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const handleLoadError = React.useCallback(() => setFailed(true), []);

  React.useEffect(() => {
    let live = true;
    ipcBridge.sceneAsset.resolve
      .invoke({ assetIds: [...new Set(spec.assets.map((item) => item.asset))] })
      .then((result) => {
        if (!live) return;
        setUrls(Object.fromEntries(result.assets.map((asset) => [asset.id, asset.url])));
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [spec]);

  React.useEffect(() => {
    if (!playing) return;
    const handle = window.setInterval(() => {
      setElapsed((current) => Math.min(spec.durationSec, current + 0.1));
    }, 100);
    return () => window.clearInterval(handle);
  }, [playing, spec.durationSec]);

  React.useEffect(() => {
    if (elapsed < spec.durationSec) return;
    setPlaying(false);
  }, [elapsed, spec.durationSec]);

  const caption = [...spec.captions].reverse().find((item) => item.at <= elapsed);
  React.useEffect(() => {
    if (!playing || !narrationEnabled || !supported || !caption) return;
    speak(caption.narration ?? caption.text);
  }, [playing, narrationEnabled, supported, caption, speak]);
  React.useEffect(() => {
    if (!playing) stop();
  }, [playing, stop]);

  const seekTo = (time: number) => {
    const next = clamp(time, 0, spec.durationSec);
    setPlaying(false);
    setElapsed(next);
    setSeek((current) => ({ nonce: current.nonce + 1, time: next }));
  };

  const toggle = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (elapsed >= spec.durationSec) {
      setElapsed(0);
      setSeek((current) => ({ nonce: current.nonce + 1, time: 0 }));
    }
    setPlaying(true);
  };

  if (failed) {
    return (
      <div className='tomni-scene3d' data-testid='rich-ui-scene3d'>
        <div className='tomni-scene3d-fallback' role='alert'>
          {spec.fallbackText ?? t('messages.scene3dLoadFailed', { defaultValue: 'Không tải được cảnh 3D.' })}
        </div>
      </div>
    );
  }

  return (
    <div className='tomni-scene3d' data-testid='rich-ui-scene3d'>
      <div className='tomni-scene3d-heading'>
        <strong>{spec.title ?? ''}</strong>
        {caption && <span>{caption.text}</span>}
      </div>
      <div
        className='tomni-scene3d-stage'
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY, yaw: orbit.yaw, pitch: orbit.pitch };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start) return;
          setOrbit((current) => ({
            ...current,
            yaw: start.yaw + (event.clientX - start.x) * 0.4,
            pitch: clamp(start.pitch + (event.clientY - start.y) * 0.3, -60, 70),
          }));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onWheel={(event) => {
          event.preventDefault();
          setOrbit((current) => ({ ...current, zoom: clamp(current.zoom + event.deltaY * 0.01, -6, 20) }));
        }}
      >
        {urls ? (
          <Canvas
            className='tomni-scene3d-canvas'
            frameloop={playing ? 'always' : 'demand'}
            dpr={[1, 1.5]}
            gl={{ antialias: true }}
            camera={{ fov: 45, near: 0.1, far: 200, position: [8, 6, 8] }}
          >
            <SceneContent
              spec={spec}
              catalog={catalog}
              urls={urls}
              playing={playing}
              seekNonce={seek.nonce}
              seekTime={seek.time}
              elapsed={elapsed}
              orbit={orbit}
              onLoadError={handleLoadError}
            />
          </Canvas>
        ) : (
          <div className='tomni-scene3d-loading'>
            {t('messages.scene3dLoading', { defaultValue: 'Đang tải cảnh 3D…' })}
          </div>
        )}
      </div>
      <div className='tomni-rich-ui-motion-controls'>
        <button
          type='button'
          onClick={toggle}
          aria-label={
            playing
              ? t('messages.scene3dPause', { defaultValue: 'Tạm dừng' })
              : t('messages.scene3dPlay', { defaultValue: 'Phát' })
          }
        >
          {playing ? '⏸' : '▶'}
        </button>
        <input
          type='range'
          min={0}
          max={spec.durationSec}
          step={0.1}
          value={elapsed}
          aria-label={t('messages.scene3dFrame', { defaultValue: 'Tiến trình' })}
          onChange={(event) => seekTo(Number(event.target.value))}
        />
        <span className='tomni-rich-ui-muted'>
          {elapsed.toFixed(1)}s / {spec.durationSec}s
        </span>
        <button
          type='button'
          onClick={() => setOrbit({ yaw: 0, pitch: 0, zoom: 0 })}
          aria-label={t('messages.scene3dResetView', { defaultValue: 'Đặt lại góc nhìn' })}
        >
          ⤾
        </button>
        <button type='button' onClick={() => setNarrationEnabled(!narrationEnabled)} aria-pressed={narrationEnabled}>
          {narrationEnabled
            ? t('messages.richUiStopNarrating', { defaultValue: 'Dừng đọc' })
            : t('messages.richUiNarrate', { defaultValue: 'Đọc nội dung' })}
        </button>
      </div>
    </div>
  );
};

export default SceneStage3D;
