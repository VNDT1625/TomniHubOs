/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import './sceneStagePolish.css';
import {flushSync} from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { ipcBridge } from '@/common';
import { DEV_SCENE_CATALOG, findSceneAsset, type SceneAssetCatalog } from '@/common/scene3d/catalog';
import type { Scene3DSpec } from '@/common/scene3d/sceneSpec';
import {evaluateSceneLoads,type DynamicsState} from '@/common/scene3d/sceneDynamics';
import {environmentAt,guideIndexAt,type SceneGuide as GuideSpec} from '@/common/scene3d/sceneInteraction';
import {SceneWorld,SceneParticles,WORLD_PALETTES} from './SceneWorld';
import {createSkyMaterial} from './sceneVisuals';
import {HDRLoader} from 'three/examples/jsm/loaders/HDRLoader.js';
import {getHdriProfile,type HdriMode} from '@/common/scene3d/hdriCatalog';
import {useSceneHdri} from './useSceneHdri';
import {GuideProjection,guideWorldPoint,frameGuideObject,type FocusPoint} from './SceneGuide';
import useNarration from '@/renderer/hooks/system/useNarration';
import {parseSceneVideoSettings,sceneVideoFrameTime,type SceneVideoHeight,type SceneVideoFps} from '@/common/scene3d/sceneVideo';
import {captureSceneVideoFrame,type SceneFrameCapture} from './sceneVideoFrame';
import {
  activeAnnotations,
  activeHighlights,
  evaluateCameraShot,
  evaluateKeyframeTransform,
  isTargetReleased,
    selectQualityTier,
  scaleSceneCollider,
  totalSceneTriangles,
} from './sceneRuntime';

import { SCENE_FIXED_STEP as FIXED_STEP, advanceSceneSteps } from './sceneTimeline';

const RAD = Math.PI / 180;
type SceneOrbit={yaw:number;pitch:number;zoom:number;panX?:number;panY?:number};

let rapierReady: Promise<void> | null = null;
const ensureRapier = (): Promise<void> => (rapierReady ??= RAPIER.init());

type RapierWorld = InstanceType<typeof RAPIER.World>;
type RapierBody = ReturnType<RapierWorld['createRigidBody']>;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const disposeObjectTree = (root: THREE.Object3D): void => {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material as unknown as Record<string, unknown>)) {
        if (
          value &&
          typeof value === 'object' &&
          'isTexture' in value &&
          typeof (value as THREE.Texture).dispose === 'function'
        ) {
          (value as THREE.Texture).dispose();
        }
      }
      if (typeof material.dispose === 'function') material.dispose();
    }
  });
};

const applyHighlightTint = (root: THREE.Object3D, highlighted: boolean): void => {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const mat of materials) {
      const standard = mat as THREE.MeshStandardMaterial;
      if (!standard || !('emissive' in standard) || !standard.emissive) continue;
      const store = (standard.userData ??= {});
      if (typeof store.__origEmissiveHex !== 'number') {
        store.__origEmissiveHex = standard.emissive.getHex();
        store.__origEmissiveIntensity = standard.emissiveIntensity ?? 0;
      }
      if (highlighted) {
        standard.emissive.set('#4c8dff');
        standard.emissiveIntensity = Math.max(0.5, Number(store.__origEmissiveIntensity ?? 0));
      } else {
        standard.emissive.setHex(store.__origEmissiveHex as number);
        standard.emissiveIntensity = store.__origEmissiveIntensity as number;
      }
    }
  });
};

const SceneEnvironmentRig: React.FC<{preset:Scene3DSpec['environment']['preset'];light:number;lightingUrl?:string;backgroundUrl?:string;onTextureStatus:(url:string,ok:boolean)=>void}> = ({preset,light,lightingUrl,backgroundUrl,onTextureStatus}) => {
  const { gl, scene, invalidate } = useThree();
  React.useEffect(() => {
    if (!gl || !scene || typeof THREE.PMREMGenerator !== 'function') return;
    let disposed = false;
    const baseBackground=new THREE.Color(WORLD_PALETTES[preset].sky);
    scene.background=baseBackground;
    let renderTarget: THREE.WebGLRenderTarget | null = null;
    let pmrem: THREE.PMREMGenerator | null = null;
    try {
      gl.toneMapping = THREE.ACESFilmicToneMapping;
      gl.toneMappingExposure = 1.12;
      gl.outputColorSpace = THREE.SRGBColorSpace;
      pmrem = new THREE.PMREMGenerator(gl);
            if(['lab','workshop','abstract'].includes(preset)){
        const room=new RoomEnvironment();
        try{renderTarget=pmrem.fromScene(room,0.04);}finally{room.dispose();}
      }else{
        const palette=WORLD_PALETTES[preset];
        const probe=new THREE.Scene();
        const geometry=new THREE.SphereGeometry(10,32,16);
        const material=createSkyMaterial(preset,palette.sky,palette.sun,palette.lightPosition,true);
        probe.add(new THREE.Mesh(geometry,material));
        try{renderTarget=pmrem.fromScene(probe,0.04,0.1,100);}finally{geometry.dispose();material.dispose();}
      }
      if (!disposed) {
        scene.environment = renderTarget.texture;
        if ('environmentIntensity' in scene) {
          (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = 0.85;
        }
        invalidate();
      }
    } catch {
      // Headless or stubbed WebGL tests may omit full PMREM support.
    }
    return () => {
      disposed = true;
      if(scene.background===baseBackground)scene.background=null;
      if (scene.environment === renderTarget?.texture) {
        scene.environment = null;
      }
      renderTarget?.dispose();
      pmrem?.dispose();
    };
    }, [gl, scene, invalidate,preset]);
    // Replace only the reflection map; keep the original procedural illumination
  // until a fully decoded HDRI is available. Never dispose a map owned by another effect.
  React.useEffect(()=>{
    if(!lightingUrl)return;
    if(!gl||!scene){onTextureStatus(lightingUrl,false);return;}
    let live=true;let target:THREE.WebGLRenderTarget|undefined;
    const previous=scene.environment;
    const loadingManager=new THREE.LoadingManager();
    void new HDRLoader(loadingManager).setDataType(THREE.HalfFloatType).loadAsync(lightingUrl).then(texture=>{
      if(!live){texture.dispose();return;}
      let generator:THREE.PMREMGenerator|undefined;
      try{
        texture.mapping=THREE.EquirectangularReflectionMapping;
        generator=new THREE.PMREMGenerator(gl);
        target=generator.fromEquirectangular(texture);
        scene.environment=target.texture;
        invalidate();onTextureStatus(lightingUrl,true);
      }finally{generator?.dispose();texture.dispose();}
    }).catch(()=>{if(live)onTextureStatus(lightingUrl,false);});
    return ()=>{live=false;loadingManager.abort();if(target&&scene.environment===target.texture)scene.environment=previous;target?.dispose();};
  },[gl,scene,invalidate,preset,lightingUrl,onTextureStatus]);
  React.useEffect(()=>{
    if(!backgroundUrl)return;
    if(!gl||!scene){onTextureStatus(backgroundUrl,false);return;}
    let live=true;let background:THREE.DataTexture|undefined;
    const previous=scene.background;
    const loadingManager=new THREE.LoadingManager();
    void new HDRLoader(loadingManager).setDataType(THREE.HalfFloatType).loadAsync(backgroundUrl).then(texture=>{
      if(!live){texture.dispose();return;}
      background=texture;
      texture.mapping=THREE.EquirectangularReflectionMapping;
      scene.background=texture;
      invalidate();onTextureStatus(backgroundUrl,true);
    }).catch(()=>{if(live)onTextureStatus(backgroundUrl,false);});
    return ()=>{live=false;loadingManager.abort();if(background&&scene.background===background)scene.background=previous;background?.dispose();};
  },[gl,scene,invalidate,preset,backgroundUrl,onTextureStatus]);
  React.useEffect(()=>{if(scene&&'environmentIntensity' in scene){scene.environmentIntensity=0.75*light;invalidate();}},[scene,light,invalidate]);
  return null;
};

class SceneCanvasBoundary extends React.Component<
  { onError: () => void; children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): React.ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

const CameraRig: React.FC<{
  spec: Scene3DSpec;
  elapsed: number;
  
  orbit: SceneOrbit;
  userLocked: boolean;
    positions: React.RefObject<Map<string, readonly [number, number, number]>>;
  objects:React.RefObject<Map<string,THREE.Object3D>>;
  bounds:React.RefObject<Map<string,THREE.Box3>>;
  focus?:FocusPoint;
}> = ({ spec, elapsed, orbit, userLocked, positions,objects,bounds,focus }) => {
  const { camera, invalidate } = useThree();
  const frozenTimeRef = React.useRef<number | null>(null);
  if (userLocked && frozenTimeRef.current === null) {
    frozenTimeRef.current = elapsed;
  } else if (!userLocked) {
    frozenTimeRef.current = null;
  }

  const apply = React.useCallback(() => {
    const posMap = positions.current ?? new Map<string, readonly [number, number, number]>();
    const liveTime = elapsed;
    const directorTime = userLocked ? (frozenTimeRef.current ?? liveTime) : liveTime;
    const evaluated = evaluateCameraShot(spec.camera, directorTime, posMap);
        const object=focus&&objects.current.get(focus.target),box=focus&&bounds.current.get(focus.target);
    const point=object&&box&&focus?guideWorldPoint(object,box,focus.anchor):null;
    const authoredDistance=point?(focus?.distance??evaluated.distance):evaluated.distance;
    const framing=point&&object&&box?frameGuideObject(object,box,point,authoredDistance,(camera as THREE.PerspectiveCamera).fov??45,(camera as THREE.PerspectiveCamera).aspect??16/9):null;
    const target=framing?.target??point??new THREE.Vector3(...evaluated.target);
    const distance=clamp((framing?.distance??authoredDistance)+orbit.zoom,0.5,40);
    const phi = clamp(90 - (point?(focus?.pitchDeg??evaluated.pitchDeg):evaluated.pitchDeg) - orbit.pitch, 2, 178) * RAD;
    const theta = ((point?(focus?.yawDeg??evaluated.yawDeg):evaluated.yawDeg) + orbit.yaw) * RAD;
    const right=new THREE.Vector3(Math.cos(theta),0,-Math.sin(theta));
    target.addScaledVector(right,orbit.panX??0).add(new THREE.Vector3(0,orbit.panY??0,0));
    camera.position.setFromSphericalCoords(distance, phi, theta).add(target);
    camera.lookAt(target);
  }, [camera, elapsed, orbit, positions, spec.camera, userLocked,objects,bounds,focus]);

  React.useEffect(() => {
    apply();
    invalidate();
  }, [apply, invalidate]);
  useFrame(apply);
  return null;
};

type SceneTransformEditor={selectedId:string;mode:'translate'|'rotate'|'scale';onCommit:(patch:Partial<Pick<Scene3DSpec['assets'][number],'at'|'rotation'|'scale'>>)=>void};
const SceneContent: React.FC<{
  spec: Scene3DSpec;
  catalog: SceneAssetCatalog;
  urls: Readonly<Record<string, string>>;
    seekNonce: number;
  seekTime: number;
  elapsed: number;
  orbit: SceneOrbit;
  userLocked: boolean;
  shadows: boolean;
  shadowMapSize: number;
    onLoadError: () => void;
    onSeekReady: (nonce:number)=>void;
    editor?:SceneTransformEditor;
  guide?:GuideSpec;
  focus?:FocusPoint;
  guideOverlay:React.RefObject<SVGSVGElement|null>;
  onFocus:(id:string)=>void;
    low:boolean;
  lightingUrl?:string;
  backgroundUrl?:string;
  hdriLit:boolean;
  hdriBackground:boolean;
    onTextureStatus:(url:string,ok:boolean)=>void;
  captureRef:React.RefObject<{time:number;capture:SceneFrameCapture}|null>;
}> = ({
  spec,
  catalog,
  urls,
    seekNonce,
  seekTime,
  elapsed,
  orbit,
  userLocked,
  shadows,
  shadowMapSize,
    onLoadError,
    onSeekReady,
    editor,guide,focus,guideOverlay,onFocus,low,lightingUrl,backgroundUrl,hdriLit,hdriBackground,onTextureStatus,captureRef,
}) => {
    const { invalidate, camera, gl, scene,advance } = useThree();
  const editingRef=React.useRef(false);
  const editorRef=React.useRef(editor);
  editorRef.current=editor;
  const [scenes, setScenes] = React.useState<ReadonlyMap<string, THREE.Group>>(new Map());
  const loadedRootsRef = React.useRef<THREE.Group[]>([]);
    const objects = React.useRef(new Map<string, THREE.Object3D>());
  const localBounds=React.useRef(new Map<string,THREE.Box3>());
  const geometryKey=JSON.stringify(spec.assets.map(a=>[a.id,a.asset]));
  const worldFrame=environmentAt(spec,elapsed);
  const palette=WORLD_PALETTES[worldFrame.preset];
  const positions = React.useRef(new Map<string, readonly [number, number, number]>());
  const world = React.useRef<RapierWorld | null>(null);
  const bodies = React.useRef(new Map<string, RapierBody>());
    const bodyKinds = React.useRef(new Map<string, 'dynamic' | 'fixed' | 'kinematic'>());
  const colliderById = React.useRef(new Map<string, ReturnType<RapierWorld['createCollider']>>());
  const scaleById = React.useRef(new Map<string, readonly [number,number,number]>());
  const releasedTargets = React.useRef(new Set<string>());
  const firedActions = React.useRef(new Set<number>());
  
    const completedSteps = React.useRef(0);

  React.useEffect(() => {
    let live = true;
        const loadingManager=new THREE.LoadingManager();
    const loader = new GLTFLoader(loadingManager);
    setScenes(new Map());
    localBounds.current.clear();
        Promise.allSettled(
      spec.assets.map(async (item) => {
        const url = urls[item.asset];
        if (!url) throw new Error('missing scene asset url');
                const gltf = await loader.loadAsync(url);
        if(!live){disposeObjectTree(gltf.scene);throw new Error('Scene released');}
        const entry=findSceneAsset(catalog,item.asset);
        if(entry?.reference){
          const bounds=new THREE.Box3().setFromObject(gltf.scene);
          const dimensions=bounds.getSize(new THREE.Vector3());
          if(!Number.isFinite(dimensions.y)||dimensions.y<=0){disposeObjectTree(gltf.scene);throw new Error('Invalid reference model bounds');}
          const center=bounds.getCenter(new THREE.Vector3());
          const factor=entry.reference.fitHeight/dimensions.y;
          const wrapper=new THREE.Group();
          wrapper.position.set(-center.x*factor,-bounds.min.y*factor,-center.z*factor);
          wrapper.scale.setScalar(factor);
          wrapper.add(gltf.scene);
          const normalized=new THREE.Group();
          normalized.add(wrapper);
          gltf.scene=normalized;
        }

                        // Per-instance appearance is applied separately from the geometry lease.
        if (shadows) {

          gltf.scene.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });
        }
        return [item.id, gltf.scene] as const;
      })
    )
            .then((results) => {
        const entries=results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]);
        if(results.some(result=>result.status==='rejected')){
          for(const [,group] of entries)disposeObjectTree(group);
          if(live)onLoadError();
          return;
        }
        if (!live) {
          for (const [, group] of entries) disposeObjectTree(group);
          return;
        }
        for (const old of loadedRootsRef.current) disposeObjectTree(old);
                localBounds.current=new Map(entries.map(([id,group])=>[id,new THREE.Box3().setFromObject(group)]));
        loadedRootsRef.current = entries.map(([, group]) => group);
        setScenes(new Map(entries));
      })
      .catch(() => {
        if (live) onLoadError();
      });
    return () => {
      live = false;
      loadingManager.abort();
      for (const root of loadedRootsRef.current) disposeObjectTree(root);
      loadedRootsRef.current = [];
    };
        // Geometry identity only: changes to camera, physics or effects do not reload the model.
    }, [geometryKey, urls, onLoadError, catalog]);
  React.useEffect(()=>{
    for(const item of spec.assets){
      scenes.get(item.id)?.traverse(node=>{
        const mesh=node as THREE.Mesh;if(!mesh.isMesh)return;
        mesh.castShadow=shadows;mesh.receiveShadow=shadows;
        const materials=Array.isArray(mesh.material)?mesh.material:mesh.material?[mesh.material]:[];
        for(const material of materials){
          const colored=material as THREE.MeshStandardMaterial;if(!colored.color)continue;
          if(typeof colored.userData.sceneOriginalColor!=='number')colored.userData.sceneOriginalColor=colored.color.getHex();
          if(item.color)colored.color.set(item.color);else colored.color.setHex(colored.userData.sceneOriginalColor);
        }
      });
    }
    invalidate();
  },[spec.assets,scenes,shadows,invalidate]);

  const applyActionsAtTime = React.useCallback(
    (time: number) => {
      spec.actions.forEach((action, index) => {
        if (action.at > time || firedActions.current.has(index)) return;
        firedActions.current.add(index);
        const body = bodies.current.get(action.target);
        if (!body) return;
        if (action.kind === 'release' && bodyKinds.current.get(action.target) === 'dynamic') {
          if (!releasedTargets.current.has(action.target)) {
            releasedTargets.current.add(action.target);
                        const asset=spec.assets.find(item=>item.id===action.target);
            const pose=asset&&evaluateKeyframeTransform(spec.keyframes,asset.id,time,asset);
            if(pose){
              const [x,y,z]=pose.position;
              body.setTranslation({x,y,z},true);
              body.setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(
                pose.rotationDeg[0]*RAD,pose.rotationDeg[1]*RAD,pose.rotationDeg[2]*RAD)),true);
            }
            body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
            const dynamics=spec.dynamics?.bodies.find(b=>b.target===action.target);
            if(dynamics){const [x,y,z]=dynamics.angularVelocity;body.setAngvel({x,y,z},true);}
            const initial = spec.physics?.initial.find((entry) => entry.target === action.target);
            if (initial) {
              body.setLinvel({ x: initial.velocity[0], y: initial.velocity[1], z: initial.velocity[2] }, true);
            }
          }
        } else if (action.kind === 'impulse' && action.impulse) {
          body.applyImpulse({ x: action.impulse[0], y: action.impulse[1], z: action.impulse[2] }, true);
        }
      });
    },
        [spec.actions, spec.physics?.initial, spec.assets, spec.keyframes,spec.dynamics]
  );

  const syncVisuals = React.useCallback(
        (currentElapsed: number, beforeStep = false) => {
      for (const item of spec.assets) {
        const object = objects.current.get(item.id);
        const body = bodies.current.get(item.id);
        const keyframed = evaluateKeyframeTransform(spec.keyframes, item.id, currentElapsed, item);
                if (keyframed && !releasedTargets.current.has(item.id)) {
          positions.current.set(item.id, keyframed.position);
          if (object?.position && object?.rotation && object?.scale) {
            object.position.set(...keyframed.position);
            object.rotation.set(
              keyframed.rotationDeg[0] * RAD,
              keyframed.rotationDeg[1] * RAD,
              keyframed.rotationDeg[2] * RAD
            );
            object.scale.set(...keyframed.scale);
          }
                    if (body && beforeStep) {
            const [x,y,z]=keyframed.position;
            body.setNextKinematicTranslation({x,y,z});
            body.setNextKinematicRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(
              keyframed.rotationDeg[0]*RAD,keyframed.rotationDeg[1]*RAD,keyframed.rotationDeg[2]*RAD)));
            const previous=scaleById.current.get(item.id);
            if(!previous||previous.some((v,i)=>v!==keyframed.scale[i])){
              const collider=colliderById.current.get(item.id);
              const source=findSceneAsset(catalog,item.asset)?.collider;
              if(collider&&source){
                const shape=scaleSceneCollider(source,keyframed.scale);
                if(shape.shape==='ball')collider.setShape(new RAPIER.Ball(shape.radius));
                else if(shape.shape==='cuboid')collider.setShape(new RAPIER.Cuboid(...shape.halfExtents));
                if(shape.shape!=='none'&&shape.offset)collider.setTranslationWrtParent({x:shape.offset[0],y:shape.offset[1],z:shape.offset[2]});
              }
              scaleById.current.set(item.id,keyframed.scale);
            }
          }
          continue;
        }
        if (body) {
          const translation = body.translation();
          const rotation = body.rotation();
          positions.current.set(item.id, [translation.x, translation.y, translation.z]);
          if (object?.position && object?.quaternion) {
            object.position.set(translation.x, translation.y, translation.z);
                        object.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
            const scale=scaleById.current.get(item.id);
            if(scale)object.scale.set(...scale);
          }
        }
      }
    },
        [spec.assets, spec.keyframes, catalog]
  );

    const applyLoads=React.useCallback((at:number)=>{
    if(!spec.dynamics)return;
    const states=new Map<string,DynamicsState>();
    for(const entry of spec.dynamics.bodies){
      const body=bodies.current.get(entry.target);
      if(!body||!releasedTargets.current.has(entry.target))continue;
      const p=body.translation(),v=body.linvel();
      const asset=spec.assets.find(a=>a.id===entry.target);
      const shape=asset&&findSceneAsset(catalog,asset.asset)?.collider;
      const scale=scaleById.current.get(entry.target)??[1,1,1];
      const halfHeight=shape?.shape==='ball'?shape.radius*Math.max(...scale):shape?.shape==='cuboid'?Math.hypot(...shape.halfExtents.map((n,i)=>n*scale[i])):0.5;
      states.set(entry.target,{position:[p.x,p.y,p.z],velocity:[v.x,v.y,v.z],halfHeight});
    }
    const loads=evaluateSceneLoads(spec.dynamics,spec.physics?.gravity??[0,-9.81,0],states,Math.max(0,at-FIXED_STEP),FIXED_STEP);
    for(const [id,load] of loads){
      const body=bodies.current.get(id);if(!body)continue;
      body.resetForces(false);body.resetTorques(false);
      const [x,y,z]=load.force,[tx,ty,tz]=load.torque;
      if(![x,y,z,tx,ty,tz].every(Number.isFinite)||Math.hypot(x,y,z)>body.mass()*12000||Math.hypot(tx,ty,tz)>100000)throw new Error('Simulation force exceeds numerical stability budget');
      body.addForce({x,y,z},true);body.addTorque({x:tx,y:ty,z:tz},true);
    }
  },[spec.dynamics,spec.physics?.gravity,spec.assets,catalog]);
  React.useEffect(() => {
    let live = true;
    void (async () => {
      await ensureRapier();
      if (!live || scenes.size === 0) return;
      world.current?.free();
      bodies.current.clear();
            bodyKinds.current.clear();
      colliderById.current.clear();
      scaleById.current.clear();
      positions.current.clear();
      releasedTargets.current.clear();
      firedActions.current.clear();

      const gravity = spec.physics?.gravity ?? [0, -9.81, 0];
      const next = new RAPIER.World({ x: gravity[0], y: gravity[1], z: gravity[2] });
      const materials = new Map(spec.physics?.bodies.map((body) => [body.target, body.material]) ?? []);

      for (const item of spec.assets) {
        const entry = findSceneAsset(catalog, item.asset);
        if (!entry) continue;
        const kind = spec.physics?.bodies.find((body) => body.target === item.id)?.type ?? 'fixed';
        bodyKinds.current.set(item.id, kind);
        const immediatelyFree = kind === 'dynamic' && isTargetReleased(spec.actions, item.id, 0);
        if (immediatelyFree) releasedTargets.current.add(item.id);

                const initialPose = !immediatelyFree ? evaluateKeyframeTransform(spec.keyframes,item.id,0,item) : null;
        const position = initialPose?.position ?? item.at;
        const rotation = initialPose?.rotationDeg ?? item.rotation;
        const scale = initialPose?.scale ?? item.scale;
        const animated = Boolean(spec.keyframes?.some(frame=>frame.target===item.id));
        const description =
          kind === 'dynamic' && immediatelyFree
            ? RAPIER.RigidBodyDesc.dynamic()
                        : kind === 'kinematic' || kind === 'dynamic' || animated
              ? RAPIER.RigidBodyDesc.kinematicPositionBased()
              : RAPIER.RigidBodyDesc.fixed();
                description.setTranslation(position[0],position[1],position[2]);
        description.setRotation(new THREE.Quaternion().setFromEuler(new THREE.Euler(rotation[0]*RAD,rotation[1]*RAD,rotation[2]*RAD)));
        const body = next.createRigidBody(description);
        bodies.current.set(item.id, body);
                positions.current.set(item.id, position);
        scaleById.current.set(item.id,scale);
        objects.current.get(item.id)?.scale?.set(...scale);

                const material = materials.get(item.id);
        const dynamics=spec.dynamics?.bodies.find(b=>b.target===item.id);
        if(dynamics){body.enableCcd(dynamics.ccd);if(immediatelyFree){const [x,y,z]=dynamics.angularVelocity;body.setAngvel({x,y,z},true);}}
                const collider = scaleSceneCollider(entry.collider,scale);
        if (collider.shape === 'ball') {
          const shape = RAPIER.ColliderDesc.ball(collider.radius);
          if (collider.offset) shape.setTranslation(...collider.offset);
          shape.setRestitution(material?.restitution ?? 0.3);
                    shape.setFriction(material?.friction ?? 0.7);
          if(dynamics)shape.setMass(dynamics.massKg);
                    colliderById.current.set(item.id,next.createCollider(shape, body));
        } else if (collider.shape === 'cuboid') {
          const shape = RAPIER.ColliderDesc.cuboid(...collider.halfExtents);
          if (collider.offset) shape.setTranslation(...collider.offset);
          shape.setRestitution(material?.restitution ?? 0.3);
                    shape.setFriction(material?.friction ?? 0.7);
          if(dynamics)shape.setMass(dynamics.massKg);
                    colliderById.current.set(item.id,next.createCollider(shape, body));
        }
      }

      for (const initial of spec.physics?.initial ?? []) {
        if (releasedTargets.current.has(initial.target)) {
          bodies.current
            .get(initial.target)
            ?.setLinvel({ x: initial.velocity[0], y: initial.velocity[1], z: initial.velocity[2] }, true);
        }
      }

      world.current = next;
            next.timestep = FIXED_STEP;
      completedSteps.current = 0;
      
      applyActionsAtTime(0);
      completedSteps.current = advanceSceneSteps(0, seekTime, (at) => {
        syncVisuals(at,true);
                applyActionsAtTime(at);
        applyLoads(at);
        next.step();
      });
      
            syncVisuals(seekTime);
      invalidate();
      onSeekReady(seekNonce);
    })().catch(() => {
      if (live) onLoadError();
    });
    return () => {
      live = false;
      world.current?.free();
      world.current = null;
      bodies.current.clear();
            bodyKinds.current.clear();
      colliderById.current.clear();
      scaleById.current.clear();
    };
  }, [applyActionsAtTime, applyLoads,catalog, invalidate, onLoadError, onSeekReady, scenes, seekNonce, seekTime, spec, syncVisuals]);

    React.useEffect(()=>{
    if(!editor?.selectedId||!editor.mode||!gl?.domElement||!scene?.add)return;
    const object=objects.current.get(editor.selectedId);
    if(!object?.isObject3D||!scenes.has(editor.selectedId))return;
    const controls=new TransformControls(camera,gl.domElement);
    controls.setMode(editor.mode);
    controls.setSize(0.75);
    controls.attach(object);
    const helper=controls.getHelper();
    scene.add(helper);
    const start=()=>{editingRef.current=true;};
    const update=()=>invalidate();
    const end=()=>{
      editingRef.current=false;
      const active=editorRef.current;
      if(!active)return;
      const triple=(v:THREE.Vector3)=>v.toArray().map(n=>Number(n.toFixed(4))) as [number,number,number];
      const patch=active.mode==='translate'?{at:triple(object.position)}:active.mode==='scale'?{scale:triple(object.scale)}:{rotation:[object.rotation.x/RAD,object.rotation.y/RAD,object.rotation.z/RAD].map(n=>Number(n.toFixed(3))) as [number,number,number]};
      active.onCommit(patch);
      invalidate();
    };
    controls.addEventListener('mouseDown',start);
    controls.addEventListener('objectChange',update);
    controls.addEventListener('mouseUp',end);
    invalidate();
    return ()=>{editingRef.current=false;scene.remove(helper);controls.detach();controls.dispose();invalidate();};
  },[editor?.selectedId,editor?.mode,scenes,camera,gl,scene,invalidate]);
  React.useEffect(() => {
    const highlighted = activeHighlights(spec.actions, elapsed);
    for (const [id, group] of scenes) {
      applyHighlightTint(group, highlighted.has(id));
    }
    invalidate();
  }, [elapsed, invalidate, scenes, spec.actions]);

    const stepSimulation=React.useCallback(() => {
    const active = world.current;
        if (!active || editingRef.current) return;
    try{completedSteps.current = advanceSceneSteps(completedSteps.current, elapsed, (at) => {
      syncVisuals(at,true);
            applyActionsAtTime(at);
      applyLoads(at);
      active.step();
    });}catch{onLoadError();return;}
    
    syncVisuals(elapsed);
  },[elapsed,syncVisuals,applyActionsAtTime,applyLoads,onLoadError]);
  useFrame(stepSimulation);

    React.useLayoutEffect(()=>{
    captureRef.current={time:elapsed,capture:async(plan,overlay)=>{
      if(!world.current||!gl||!scene||!camera||!advance)throw new Error('SCENE_VIDEO_RENDERER_UNAVAILABLE');
      stepSimulation();
      advance(performance.now(),false);
      const object=guide&&objects.current.get(guide.target),bounds=guide&&localBounds.current.get(guide.target);
      const point=guide&&object&&bounds?guideWorldPoint(object,bounds,guide.anchor):null;
      return captureSceneVideoFrame(gl,scene,camera,plan,{...overlay,guide:guide?{title:guide.title,text:guide.text,point}:undefined});
        }};
    return()=>{captureRef.current=null;};
  },[advance,gl,scene,camera,guide,captureRef,elapsed,stepSimulation]);
  return (
    <>
            <SceneWorld key={worldFrame.preset} preset={worldFrame.preset} hasGround={spec.assets.some(a=>a.asset==='env.ground')} quality={low?'low':'high'} shadows={shadows} hdriBackground={hdriBackground}/>
      <SceneEnvironmentRig preset={worldFrame.preset} light={worldFrame.light} lightingUrl={lightingUrl} backgroundUrl={backgroundUrl} onTextureStatus={onTextureStatus}/>
      <hemisphereLight args={[palette.ambient,palette.floor,(hdriLit?0.12:0.55)*worldFrame.light]} />
      <directionalLight
        position={palette.lightPosition}
        color={palette.sun}
        intensity={(hdriLit?0.8:2.1)*worldFrame.light}
        castShadow={shadows}
        shadow-mapSize-width={shadowMapSize || 1024}
        shadow-mapSize-height={shadowMapSize || 1024}
        shadow-bias={-0.0004}
        shadow-camera-left={-9}
        shadow-camera-right={9}
        shadow-camera-top={9}
        shadow-camera-bottom={-9}
        shadow-camera-near={1}
        shadow-camera-far={30}
      />
      <directionalLight position={[-7, 4, -5]} intensity={(hdriLit?0.10:0.28)*worldFrame.light} color={palette.ambient}/>
      <directionalLight position={[0, 5, -9]} intensity={(hdriLit?0.10:0.3)*worldFrame.light} color={palette.sun}/>
      {spec.environment.grid && <gridHelper args={[20, 20, '#2a3346', '#1a2130']} />}
      {spec.environment.axes && <axesHelper args={[2]} />}
            {(spec.effects??[]).filter(effect=>!effect.target).map(effect=><SceneParticles key={effect.id} effect={effect} time={elapsed} low={low} flow={effect.target?undefined:spec.dynamics?.flowMps} gravity={effect.target?undefined:spec.physics?.gravity} ambient={palette.ambient}/>)}
      {spec.assets.map((item) => (
        <group
          key={item.id}
          ref={(object) => {
            if (object) objects.current.set(item.id, object);
            else objects.current.delete(item.id);
          }}
                    onClick={event=>{if(!editor&&event.delta<5){event.stopPropagation();onFocus(item.id);}}}
          position={item.at}
          rotation={item.rotation.map((value) => value * RAD) as [number, number, number]}
          scale={item.scale}
        >
                    {scenes.has(item.id) && <primitive object={scenes.get(item.id) as THREE.Group} />}
          {(spec.effects??[]).filter(effect=>effect.target===item.id).map(effect=><SceneParticles key={effect.id} effect={effect} time={elapsed} low={low} flow={effect.target?undefined:spec.dynamics?.flowMps} gravity={effect.target?undefined:spec.physics?.gravity} ambient={palette.ambient}/>)}
        </group>
      ))}
      <CameraRig
        spec={spec}
        elapsed={elapsed}
        
        orbit={orbit}
        userLocked={userLocked}
                positions={positions} objects={objects} bounds={localBounds} focus={focus}
      />
      <GuideProjection guide={guide} objects={objects} bounds={localBounds} overlay={guideOverlay}/>
    </>
  );
};

/** Host-rendered asset scene: catalog meshes, Rapier physics, keyframe director, and bounded camera. */
type SceneStageProps={spec:Scene3DSpec;catalog?:SceneAssetCatalog;editor?:SceneTransformEditor;previewTime?:number};
type SceneResume={time:number;hdriMode:HdriMode;playbackRate:number;guidesEnabled:boolean;orbit:SceneOrbit;userLocked:boolean;focus?:FocusPoint};
const SceneStageRuntime:React.FC<SceneStageProps&{resume?:SceneResume;onRelease:(resume:SceneResume)=>void}>=({
  spec,
    catalog:baseCatalog = DEV_SCENE_CATALOG,
  editor,
    previewTime,resume,onRelease,
}) => {
  const { t } = useTranslation();
  const {
    enabled: narrationEnabled,
    setEnabled: setNarrationEnabled,
    speak,
    prefetch,
    stop,
    supported,
  } = useNarration();
  const [resolvedAssets,setResolvedAssets]=React.useState<import('@/common/adapter/ipcBridge').SceneAssetResolveResult['assets']>([]);
  const catalog=React.useMemo<SceneAssetCatalog>(()=>({...baseCatalog,assets:[...baseCatalog.assets,...resolvedAssets.filter(asset=>asset.reference&&!baseCatalog.assets.some(entry=>entry.id===asset.id)).flatMap(asset=>{
   const entry=findSceneAsset(baseCatalog,asset.id);
   return entry?[{...entry,reference:asset.reference,lods:[{level:0,triangles:asset.triangles,bytes:asset.bytes}]}]:[];
  })]}),[baseCatalog,resolvedAssets]);
  const [loadReason,setLoadReason]=React.useState('');
  const [urls, setUrls] = React.useState<Record<string, string> | null>(null);
    const [failed, setFailed] = React.useState(false);
  const [retry,setRetry]=React.useState(0);
  const [sceneReady,setSceneReady]=React.useState(false);
  const [downloadProgress,setDownloadProgress]=React.useState<import('@/common/adapter/ipcBridge').SceneAssetDownloadProgress|null>(null);
    const [hdriMode,setHdriMode]=React.useState<HdriMode>(resume?.hdriMode??'lighting');
  const [hdriRetry,setHdriRetry]=React.useState(0);
  const [textureStatus,setTextureStatus]=React.useState<Record<string,boolean>>({});
  const onTextureStatus=React.useCallback((url:string,ok:boolean)=>setTextureStatus(current=>current[url]===ok?current:{[url]:ok,...Object.fromEntries(Object.entries(current).slice(-3).filter(([key])=>key!==url))}),[]);
  const [playing, setPlaying] = React.useState(false);
  const [waitingForVoice, setWaitingForVoice] = React.useState(false);
    const [exporting, setExporting] = React.useState(false);
  const [exportError,setExportError]=React.useState('');
   const [videoHeight,setVideoHeight]=React.useState<SceneVideoHeight>(1080);
   const [videoFps,setVideoFps]=React.useState<SceneVideoFps>(30);
   const [videoProgress,setVideoProgress]=React.useState({done:0,total:0});
   const captureRef=React.useRef<{time:number;capture:SceneFrameCapture}|null>(null);
   const exportTask=React.useRef<{controller:AbortController;sessionId:string|null}|null>(null);
   const cancelExport=React.useCallback(()=>{const task=exportTask.current;if(!task)return;task.controller.abort();if(task.sessionId)void ipcBridge.richUiExport.sceneCancel.invoke({sessionId:task.sessionId}).catch(()=>{});},[]);
   React.useEffect(()=>()=>cancelExport(),[cancelExport,spec]);
    const initialTime=previewTime??(resume&&resume.time<spec.durationSec?Math.max(0,resume.time):0);
  const [elapsed, setElapsed] = React.useState(initialTime);
  const hdriProfile=getHdriProfile(environmentAt(spec,elapsed).preset);
  const hdriEnabled=Boolean(urls&&!failed&&hdriMode!=='off');
  const hdriLight=useSceneHdri(hdriProfile,'1k',hdriEnabled,hdriRetry);
  const hdriBack=useSceneHdri(hdriProfile,'2k',hdriEnabled&&hdriMode==='background',hdriRetry);
  const lightingUrl=hdriLight.result?.url,backgroundUrl=hdriBack.result?.url;
  const hdriLit=Boolean(lightingUrl&&textureStatus[lightingUrl]===true);
  const hdriBackground=Boolean(backgroundUrl&&hdriLit&&textureStatus[backgroundUrl]===true);
  const hdriError=hdriLight.phase==='error'||hdriBack.phase==='error'||Boolean(lightingUrl&&textureStatus[lightingUrl]===false)||Boolean(backgroundUrl&&textureStatus[backgroundUrl]===false);
  const lightPending=hdriLight.phase==='loading'||Boolean(lightingUrl&&textureStatus[lightingUrl]===undefined);
  const backgroundPending=hdriBack.phase==='loading'||Boolean(backgroundUrl&&hdriLight.phase==='ready'&&hdriLit&&textureStatus[backgroundUrl]===undefined);
  const hdriLoading=hdriEnabled&&Boolean(hdriProfile)&&(lightPending||backgroundPending);
  // Export with a single environment profile only; changing HDRIs during capture
  // would otherwise race asynchronous downloads and produce inconsistent frames.
  const hdriExportBlocked=hdriMode!=='off'&&new Set([spec.environment.preset,...(spec.environmentFrames??[]).map(frame=>frame.preset)]).size>1;
  const useInternalExportLighting=hdriExportBlocked||hdriError;

    const [seek, setSeek] = React.useState({ nonce: 0, time: initialTime });
  const seekSequence=React.useRef(0);
  const readySequence=React.useRef(-1);
  const onSeekReady=React.useCallback((nonce:number)=>{readySequence.current=nonce;setSceneReady(true);},[]);
    const [orbit, setOrbit] = React.useState<SceneOrbit>(resume?.orbit??{ yaw: 0, pitch: 0, zoom: 0 });
  const [guidesEnabled,setGuidesEnabled]=React.useState(resume?.guidesEnabled??true);
  const [manualFocus,setManualFocus]=React.useState<FocusPoint|undefined>(resume?.focus&&spec.assets.some(a=>a.id===resume.focus?.target)?resume.focus:undefined);
  const guideOverlay=React.useRef<SVGSVGElement|null>(null);
  const guides=spec.guides??[];
  const guideIndex=guideIndexAt(guides,elapsed);
  const guide=guidesEnabled&&guideIndex>=0?guides[guideIndex]:undefined;
  const focus=manualFocus??guide;
  const [playbackRate,setPlaybackRate]=React.useState(resume?.playbackRate??1);
  const [expanded,setExpanded]=React.useState(false);
  const shellRef=React.useRef<HTMLDivElement|null>(null);
  const [fullScreen,setFullScreen]=React.useState(false);
  const fullScreenToggle=async()=>{
   const shell=shellRef.current;if(!shell)return;
   try{
    if(fullScreen){await document.exitFullscreen();return;}
    if(typeof shell.requestFullscreen==='function'){await shell.requestFullscreen();return;}
   }catch{/* fallback to inline expanded view */}
   setExpanded(v=>!v);
  };
  React.useEffect(()=>{
   const sync=()=>setFullScreen(Boolean(shellRef.current?.matches(':fullscreen')));
   document.addEventListener('fullscreenchange',sync);
   return()=>document.removeEventListener('fullscreenchange',sync);
  },[]);
  const assetIdsKey=JSON.stringify([...new Set(spec.assets.map(a=>a.asset))].sort());
  const [userLocked, setUserLocked] = React.useState(resume?.userLocked??false);
  const [inView, setInView] = React.useState(true);
  const [tabVisible, setTabVisible] = React.useState(
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const [reducedMotion, setReducedMotion] = React.useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const hostRef = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);
  const playingRef = React.useRef(playing);
  const elapsedRef = React.useRef(elapsed);
  const waitingForVoiceRef = React.useRef(waitingForVoice);
  const speakingActiveRef = React.useRef(false);
  const lastSpokenIndexRef = React.useRef(-1);
  const safetyTimerRef = React.useRef<number | null>(null);
  playingRef.current = playing;
  elapsedRef.current = elapsed;

  const clearSafetyTimer = React.useCallback(() => {
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
  }, []);

  const updateWaitingForVoice = React.useCallback((next: boolean) => {
    waitingForVoiceRef.current = next;
    setWaitingForVoice(next);
  }, []);

    const handleLoadError = React.useCallback(() => setFailed(true), []);
  // The start gesture loads this scene and starts it once, after geometry and
  // lighting have settled. Reduced-motion and editor previews remain paused.
  const startPending=React.useRef(true);
  React.useEffect(()=>{
    if(!startPending.current||!sceneReady||hdriLoading||failed)return;
    startPending.current=false;
    if(!reducedMotion&&!editor&&previewTime===undefined&&inView&&tabVisible)setPlaying(true);
  },[sceneReady,hdriLoading,failed,reducedMotion,editor,previewTime,inView,tabVisible]);
  const releaseRuntime=()=>{
    if(exporting)return;
    setPlaying(false);clearSafetyTimer();stop();
    if(fullScreen&&document.fullscreenElement===shellRef.current)void document.exitFullscreen().catch(()=>{});
    onRelease({time:elapsedRef.current,hdriMode,playbackRate,guidesEnabled,orbit,userLocked,focus:manualFocus});
  };

  const triangles = React.useMemo(() => totalSceneTriangles(spec, catalog), [spec, catalog]);
  const budget = React.useMemo(
    () =>
      selectQualityTier({
        totalTriangles: triangles,
        hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined,
        reducedMotion,
      }),
    [triangles, reducedMotion]
  );

    React.useEffect(() => {
    let live = true;
    let polling=false;
    let resolved=false;
    const requestId=crypto.randomUUID();
    const assetIds=JSON.parse(assetIdsKey) as string[];
    setFailed(false);setUrls(null);setResolvedAssets([]);setLoadReason('');setSceneReady(false);setPlaying(false);
    setDownloadProgress({phase:'loading',loaded:0,total:null,completed:0,count:assetIds.length});
    const interval=window.setInterval(async()=>{
      if(!live||resolved||polling||!ipcBridge.sceneAsset.progress)return;
      polling=true;
      try{
        const state=await ipcBridge.sceneAsset.progress.invoke({requestId});
        if(live&&!resolved&&state)setDownloadProgress(state);
      }catch{/* transfer remains in progress; never fabricate bytes */}
      finally{polling=false;}
    },200);
    ipcBridge.sceneAsset.resolve.invoke({assetIds,requestId}).then(result=>{
      if(!live)return;
      const map=Object.fromEntries(result.assets.map(asset=>[asset.id,asset.url]));
      if(assetIds.some(id=>!map[id])){setLoadReason(result.error??'');setFailed(true);return;}
      setResolvedAssets(result.assets);
      setDownloadProgress({phase:'ready',loaded:0,total:null,completed:assetIds.length,count:assetIds.length});
      setUrls(map);
    }).catch(()=>{if(live)setFailed(true);}).finally(()=>{resolved=true;window.clearInterval(interval);});
    // No speculative permanent downloads: the scene owns every downloaded asset.
    return ()=>{
      live=false;window.clearInterval(interval);
      void ipcBridge.sceneAsset.release?.invoke({requestId}).catch(():undefined=>undefined);
    };
        },[assetIdsKey,retry]);

  React.useEffect(() => {
    const node = hostRef.current;
    if (!node || typeof IntersectionObserver !== 'function') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting);
      },
      { threshold: 0.05 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [failed]);

  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(media.matches);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  React.useEffect(() => {
    const node = hostRef.current;
          if (!node) return;
    const onWheel = (event: WheelEvent) => {
            if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
            setUserLocked(true);
      setOrbit((current) => ({ ...current, zoom: clamp(current.zoom + event.deltaY * 0.01, -39.5, 39.5) }));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [failed]);

  React.useEffect(() => {
    if ((!inView || !tabVisible || reducedMotion) && playing) {
      setPlaying(false);
    }
  }, [inView, tabVisible, reducedMotion, playing]);

    const captions = React.useMemo(() => spec.captions.toSorted((a, b) => a.at - b.at), [spec.captions]);
  const timelineMarks=React.useMemo(()=>Array.from(new Set([0,spec.durationSec,...(spec.keyframes??[]).map(frame=>frame.at),...spec.camera.map(shot=>shot.at),...spec.actions.map(action=>action.at),...spec.captions.map(caption=>caption.at),...(spec.guides??[]).map(g=>g.at),...(spec.environmentFrames??[]).map(f=>f.at)])).sort((a,b)=>a-b),[spec]);
  const previousMark=timelineMarks.findLast(mark=>mark<elapsed-0.0001);
  const nextMark=timelineMarks.find(mark=>mark>elapsed+0.0001);

  const captionIndex = React.useMemo(() => {
    let active = -1;
    for (let i = 0; i < captions.length; i += 1) {
      if (captions[i].at <= elapsed + 1e-4) active = i;
      else break;
    }
    return active;
  }, [captions, elapsed]);

  const caption = captionIndex >= 0 ? captions[captionIndex] : undefined;
  const annotations = React.useMemo(() => activeAnnotations(spec.actions, elapsed), [spec.actions, elapsed]);
  const labelById = React.useMemo(
    () => new Map(spec.assets.map((asset) => [asset.id, asset.label ?? asset.id])),
    [spec.assets]
  );

  React.useEffect(() => {
    if (!playing || waitingForVoice) return;
        let previousTick = Date.now();
    const handle = window.setInterval(() => {
      const now = Date.now();
      const delta = Math.max(0, Math.min(0.1, (now - previousTick) / 1000));
      previousTick = now;
      if (waitingForVoiceRef.current) return;
      const current = elapsedRef.current;
      const candidate = Math.min(spec.durationSec, current + delta*playbackRate);
      if (narrationEnabled && supported && speakingActiveRef.current) {
        const nextBeat = captions[lastSpokenIndexRef.current + 1];
        if (nextBeat && candidate >= nextBeat.at) {
          updateWaitingForVoice(true);
          return;
        }
        if (candidate >= spec.durationSec) {
          elapsedRef.current = spec.durationSec;
          setElapsed(spec.durationSec);
          updateWaitingForVoice(true);
          return;
        }
      }
      elapsedRef.current = candidate;
      setElapsed(candidate);
        }, 1000 / 60);
    return () => window.clearInterval(handle);
  }, [playing, waitingForVoice, narrationEnabled, supported, captions, spec.durationSec, updateWaitingForVoice,playbackRate]);

  React.useEffect(() => {
    if (elapsed < spec.durationSec) return;
    if (narrationEnabled && supported && (speakingActiveRef.current || waitingForVoice)) return;
    setPlaying(false);
    setUserLocked(false);
  }, [elapsed, spec.durationSec, narrationEnabled, supported, waitingForVoice]);

  React.useEffect(() => {
    if (!playing || !narrationEnabled || !supported) return;
    if (captionIndex < 0 || captionIndex === lastSpokenIndexRef.current) return;
    if (speakingActiveRef.current) {
      updateWaitingForVoice(true);
      return;
    }

    const activeCaption = captions[captionIndex];
    const nextCaption = captions[captionIndex + 1];
    const spokenText = activeCaption.narration ?? activeCaption.text;
    lastSpokenIndexRef.current = captionIndex;
    speakingActiveRef.current = true;
    updateWaitingForVoice(false);
    clearSafetyTimer();

    if (nextCaption) {
      prefetch?.(nextCaption.narration ?? nextCaption.text);
    }

    let beatDone = false;
    const finishBeat = () => {
      if (beatDone) return;
      beatDone = true;
      clearSafetyTimer();
      speakingActiveRef.current = false;
      const wasWaiting = waitingForVoiceRef.current;
      updateWaitingForVoice(false);
      if (!playingRef.current) return;
      if (elapsedRef.current >= spec.durationSec && captionIndex >= captions.length - 1) {
        setPlaying(false);
        setUserLocked(false);
        return;
      }
      if (wasWaiting && nextCaption && elapsedRef.current < nextCaption.at) {
        elapsedRef.current = nextCaption.at;
        setElapsed(nextCaption.at);
      }
    };

    const safetyMs = Math.max(4000, Math.min(20000, spokenText.length * 120 + 2000));
    safetyTimerRef.current = window.setTimeout(finishBeat, safetyMs);

    const started = speak(spokenText, {
      onEnd: () => finishBeat(),
    });
    if (!started) {
      finishBeat();
    }
  }, [
    playing,
    narrationEnabled,
    supported,
    captionIndex,
    captions,
    prefetch,
    speak,
    spec.durationSec,
    clearSafetyTimer,
    updateWaitingForVoice,
  ]);

  React.useEffect(() => {
    if (!playing || !narrationEnabled) {
      clearSafetyTimer();
      speakingActiveRef.current = false;
      lastSpokenIndexRef.current = -1;
      updateWaitingForVoice(false);
      stop();
    }
  }, [playing, narrationEnabled, stop, clearSafetyTimer, updateWaitingForVoice]);

  React.useEffect(
    () => () => {
      clearSafetyTimer();
      stop();
    },
    [clearSafetyTimer, stop]
  );

  const seekTo = React.useCallback(
    (time: number) => {
      const next = clamp(time, 0, spec.durationSec);
      clearSafetyTimer();
      speakingActiveRef.current = false;
      lastSpokenIndexRef.current = -1;
      updateWaitingForVoice(false);
      setPlaying(false);
      elapsedRef.current = next;
      setElapsed(next);
            const nonce=++seekSequence.current;
      setSeek({nonce,time:next});
      return nonce;
    },
    [spec.durationSec, clearSafetyTimer, updateWaitingForVoice]
  );

      React.useEffect(()=>{if(previewTime!==undefined)seekTo(previewTime);},[previewTime,seekTo]);
  const lastSpec=React.useRef(spec);
  React.useEffect(()=>{
    if(lastSpec.current===spec)return;
    lastSpec.current=spec;
    setManualFocus(undefined);
    seekTo(previewTime??0);
  },[spec,previewTime,seekTo]);
  const toggle = () => {
    if (reducedMotion || exporting || editor) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (elapsed >= spec.durationSec) {
      elapsedRef.current = 0;
      setElapsed(0);
      setUserLocked(false);
            setSeek({nonce:++seekSequence.current,time:0});
    }
    setPlaying(true);
  };

    const resetView = () => {
    setManualFocus(undefined);
    setOrbit({ yaw: 0, pitch: 0, zoom: 0 });
    setUserLocked(false);
  };

    const exportVideo = async () => {
    if(exportTask.current||exporting||!sceneReady||!urls||(hdriLoading&&!useInternalExportLighting)||editor)return;
    const plan=parseSceneVideoSettings({height:videoHeight,fps:videoFps,durationSec:spec.durationSec});
    if(!plan)return;
    const task={controller:new AbortController(),sessionId:null as string|null};
    exportTask.current=task;
    const signal=task.controller.signal;
    const previous={time:elapsedRef.current,orbit,locked:userLocked,focus:manualFocus,hdriMode};
    setPlaying(false);stop();setExporting(true);setExportError('');setVideoProgress({done:0,total:plan.frameCount});
    try{
      const result=await ipcBridge.richUiExport.sceneBegin.invoke({settings:{height:videoHeight,fps:videoFps,durationSec:spec.durationSec},label:spec.title??'tomni-scene-3d'});
      task.sessionId=result.sessionId;
      signal.throwIfAborted();if(!task.sessionId)return;
      flushSync(()=>{if(useInternalExportLighting)setHdriMode('off');resetView();seekTo(0);});
      const nonce=seekSequence.current,deadline=Date.now()+10000;
      while(readySequence.current!==nonce){signal.throwIfAborted();if(Date.now()>deadline)throw new Error('SCENE_VIDEO_NOT_READY');await new Promise<void>(resolve=>window.setTimeout(resolve,16));}
      for(let index=0;index<plan.frameCount;index++){
        signal.throwIfAborted();
        const time=sceneVideoFrameTime(index,plan);
        flushSync(()=>{elapsedRef.current=time;setElapsed(time);});
        const frameDeadline=Date.now()+10000;
        while(!captureRef.current||Math.abs(captureRef.current.time-time)>1e-7){signal.throwIfAborted();if(Date.now()>frameDeadline)throw new Error('SCENE_VIDEO_FRAME_NOT_READY');await new Promise<void>(resolve=>window.setTimeout(resolve,8));}
        const capture=captureRef.current.capture;
        const activeCaption=spec.captions.findLast(c=>c.at<=time);
        const notes=activeAnnotations(spec.actions,time).map(note=>(spec.assets.find(a=>a.id===note.target)?.label??note.target)+': '+note.text);
        const png=await capture(plan,{title:spec.title,caption:activeCaption?.text,annotations:notes});
        signal.throwIfAborted();
        await ipcBridge.richUiExport.sceneFrame.invoke({sessionId:task.sessionId,index,png});
        setVideoProgress({done:index+1,total:plan.frameCount});
      }
      signal.throwIfAborted();
      await ipcBridge.richUiExport.sceneFinish.invoke({sessionId:task.sessionId});
        }catch(error){
      const message=error instanceof Error?error.message:String(error);
      if(!signal.aborted)setExportError(/DISK_SPACE_LOW|Not enough free disk space/i.test(message)?'Ổ đĩa lưu video không đủ dung lượng. Giải phóng thêm dung lượng (cần tối thiểu 1 GB dự phòng) hoặc chọn ổ khác.':/SCENE_VIDEO_ENCODER_UNAVAILABLE/.test(message)?'Chưa có bộ mã hóa FFmpeg. Cài thành phần xuất video rồi thử lại.':'Không xuất được video. Hãy giữ cửa sổ hiển thị và thử lại.');
    }finally{
      if(task.sessionId)await ipcBridge.richUiExport.sceneCancel.invoke({sessionId:task.sessionId}).catch(()=>{});
      if(exportTask.current===task){exportTask.current=null;setExporting(false);setHdriMode(previous.hdriMode);if(!signal.aborted){setOrbit(previous.orbit);setUserLocked(previous.locked);setManualFocus(previous.focus);seekTo(previous.time);}}
    }
  };


  if (failed) {
    return (
      <div className='tomni-scene3d' data-testid='rich-ui-scene3d'>
        <div className='tomni-scene3d-fallback' role='alert'>
          {t('messages.scene3dLoadFailed',{defaultValue:'Không tải được mô hình 3D. Kiểm tra kết nối rồi thử lại.'})}
                    {loadReason&&<p>{loadReason}</p>}
          {spec.fallbackText&&<p>{spec.fallbackText}</p>}
                    <button type='button' onClick={()=>{startPending.current=true;setRetry(n=>n+1);}}>{t('messages.scene3dRetry',{defaultValue:'Tải lại mô hình'})}</button>
          <button type='button' onClick={releaseRuntime}>Giải phóng tài nguyên</button>
        </div>
      </div>
    );
  }

  return (
    <div ref={shellRef} className={'tomni-scene3d'+(expanded||fullScreen?' tomni-scene3d-expanded':'')} data-testid='rich-ui-scene3d' data-quality-tier={budget.tier} data-scene-resource-state={sceneReady?'ready':'loading'}>
      <div className='tomni-scene3d-heading'>
        <strong>{spec.title ?? ''}</strong>
        {captions.length > 0 && captionIndex >= 0 && (
          <span className='tomni-scene3d-beat'>
            {captionIndex + 1}/{captions.length}
            {waitingForVoice ? ` · ${t('messages.scene3dNarrationSync', { defaultValue: 'Đang thuyết minh…' })}` : ''}
          </span>
        )}
        {caption && <span>{caption.text}</span>}
      </div>
      <div
        ref={hostRef}
        className='tomni-scene3d-stage'
                onPointerDown={(event) => {
          if (exporting || editor || event.button !== 0) return;
          drag.current = { x: event.clientX, y: event.clientY, yaw: orbit.yaw, pitch: orbit.pitch };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start) return;
          setUserLocked(true);
          setOrbit((current) => ({
            ...current,
            yaw: start.yaw + (event.clientX - start.x) * 0.4,
            pitch: clamp(start.pitch + (event.clientY - start.y) * 0.3, -60, 70),
          }));
        }}
                onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => { drag.current = null; }}
      >
        {urls ? (
          <SceneCanvasBoundary onError={handleLoadError}>
            <Canvas
                            className='tomni-scene3d-canvas'
              style={{visibility:sceneReady?'visible':'hidden'}}

              shadows={exporting||budget.shadows}
              frameloop={playing && inView && tabVisible && !reducedMotion && !waitingForVoice ? 'always' : 'demand'}
              dpr={[1, budget.maxDpr]}
              gl={{ antialias: true, preserveDrawingBuffer: true }}
              camera={{ fov: 45, near: 0.1, far: 200, position: [8, 6, 8] }}
              onCreated={({ gl }) => {
                const canvas = gl.domElement;
                canvas.addEventListener('webglcontextlost', (event) => {
                  event.preventDefault();
                  setFailed(true);
                });
              }}
            >
              <SceneContent
                spec={spec}
                catalog={catalog}
                urls={urls}
                
                seekNonce={seek.nonce}
                seekTime={seek.time}
                elapsed={elapsed}
                orbit={orbit}
                userLocked={userLocked}
                shadows={exporting||budget.shadows}
                shadowMapSize={exporting?2048:budget.shadowMapSize}
                                onLoadError={handleLoadError}
                onSeekReady={onSeekReady}
                                editor={editor}
                                 lightingUrl={lightingUrl} backgroundUrl={hdriLit?backgroundUrl:undefined} hdriLit={hdriLit} hdriBackground={hdriBackground} onTextureStatus={onTextureStatus}
                 guide={guide} focus={focus} guideOverlay={guideOverlay} captureRef={captureRef} low={!exporting&&budget.tier==='L0'} onFocus={id=>{if(exporting)return;setManualFocus({target:id,anchor:[0.5,0.5,0.5],distance:4});setUserLocked(true);setOrbit({yaw:0,pitch:0,zoom:0});}}


              />
            </Canvas>
          </SceneCanvasBoundary>
                ) : null}
                {sceneReady&&hdriLoading&&<div className='tomni-scene3d-hdri-progress' role='status' aria-live='polite'>
          <span>{hdriLight.phase==='loading'||hdriBack.phase==='loading'?'Đang tải HDRI…':'Đang xử lý ánh sáng HDRI…'}</span>
          <progress aria-label='Tiến trình tải HDRI' max={hdriLight.total+hdriBack.total||1} value={hdriLight.loaded+hdriBack.loaded}/>
        </div>}
        {!sceneReady&&<div className='tomni-scene3d-loading tomni-scene3d-download' role='status' aria-live='polite'>
          <strong>{urls?t('messages.scene3dPreparing',{defaultValue:'Đang dựng mô hình 3D…'}):downloadProgress?.phase==='verify'?t('messages.scene3dVerifying',{defaultValue:'Đang kiểm tra mô hình…'}):t('messages.scene3dDownloading',{defaultValue:'Đang tải mô hình 3D…'})}</strong>
          <progress aria-label={t('messages.scene3dDownloadProgress',{defaultValue:'Tiến trình tải mô hình'})} max={downloadProgress?.total||1} value={!urls&&downloadProgress?.total?Math.min(downloadProgress.loaded,downloadProgress.total):undefined}/>
          {!urls&&downloadProgress?.total?<small>{(downloadProgress.loaded/1000000).toFixed(2)} / {(downloadProgress.total/1000000).toFixed(2)} MB · {Math.floor(Math.min(1,downloadProgress.loaded/downloadProgress.total)*100)}%</small>:<small>{downloadProgress?.completed??0}/{downloadProgress?.count??0} mô hình đã tải</small>}
          <small>{t('messages.scene3dFullQuality',{defaultValue:'Chờ tải đúng mô hình gốc; không thay bằng mô hình đơn giản.'})}</small>
        </div>}
                {sceneReady&&guide&&<svg ref={guideOverlay} className='tomni-scene3d-guide-line' viewBox='0 0 100 100' preserveAspectRatio='none' aria-hidden='true' style={{visibility:'hidden'}}><line x1='78' y1='12' x2='50' y2='50' stroke='#38bdf8' strokeWidth='1.5' vectorEffect='non-scaling-stroke'/><circle cx='50' cy='50' r='1.2' fill='#38bdf8' stroke='#fff' strokeWidth='1' vectorEffect='non-scaling-stroke'/></svg>}
        {sceneReady&&guide&&<div className='tomni-scene3d-guide-card'><strong>{guide.title}</strong><span>{guide.text}</span></div>}
        {annotations.length > 0 && (
          <div className='tomni-scene3d-overlay' aria-live='polite'>
            {annotations.map((item) => (
              <span key={`${item.target}:${item.text}`} className='tomni-scene3d-annotation'>
                {labelById.get(item.target) ?? item.target}: {item.text}
              </span>
            ))}
          </div>
        )}
      </div>
                        <div className='tomni-scene3d-toolbar' data-export-ignore='true'>
          <div className='tomni-scene3d-control-row tomni-rich-ui-motion-controls'><span className='tomni-scene3d-control-label'>Góc nhìn</span>
         <button type='button' disabled={!sceneReady||exporting} aria-label='Phóng to' onClick={()=>{setUserLocked(true);setOrbit(o=>({...o,zoom:clamp(o.zoom-1,-39.5,39.5)}));}}>＋</button>
         <button type='button' disabled={!sceneReady||exporting} aria-label='Thu nhỏ' onClick={()=>{setUserLocked(true);setOrbit(o=>({...o,zoom:clamp(o.zoom+1,-39.5,39.5)}));}}>−</button>
         {(['left','right','up','down'] as const).map(direction=><button key={direction} type='button' disabled={!sceneReady||exporting} aria-label={{left:'Dịch trái',right:'Dịch phải',up:'Dịch lên',down:'Dịch xuống'}[direction]} onClick={()=>{setUserLocked(true);setOrbit(o=>({...o,panX:clamp((o.panX??0)+(direction==='left'?-0.5:direction==='right'?0.5:0),-50,50),panY:clamp((o.panY??0)+(direction==='down'?-0.5:direction==='up'?0.5:0),-50,50)}));}}>{{left:'←',right:'→',up:'↑',down:'↓'}[direction]}</button>)}
         <button type='button' disabled={exporting} aria-pressed={expanded||fullScreen} onClick={()=>{void fullScreenToggle();}}>{expanded||fullScreen?'Thu gọn':'Toàn màn hình'}</button>
         <button type='button' disabled={exporting} onClick={resetView} aria-pressed={!userLocked}>Camera tự động</button>
          </div><div className='tomni-scene3d-control-row tomni-rich-ui-motion-controls'><span className='tomni-scene3d-control-label'>Trình chiếu</span>
         <label>Ánh sáng <select aria-label='Chất lượng HDRI' value={hdriMode} disabled={exporting} onChange={e=>setHdriMode(e.currentTarget.value as HdriMode)}><option value='off'>Nội bộ</option><option value='lighting'>HDRI 1K</option><option value='background'>HDRI 1K + nền 2K</option></select></label>
          <label>Tốc độ <select aria-label='Tốc độ phát' value={playbackRate} disabled={exporting} onChange={e=>setPlaybackRate(Number(e.target.value))}>{[0.25,0.5,1,1.5,2].map(rate=><option key={rate} value={rate}>{rate}×</option>)}</select></label>
        </div><div className='tomni-scene3d-playback tomni-rich-ui-motion-controls'>
         <button type='button' disabled={exporting||previousMark===undefined} onClick={()=>previousMark!==undefined&&seekTo(previousMark)} aria-label={t('messages.scene3dPreviousMark',{defaultValue:'Mốc trước'})}>⏮</button>
        <button type='button' disabled={exporting||nextMark===undefined} onClick={()=>nextMark!==undefined&&seekTo(nextMark)} aria-label={t('messages.scene3dNextMark',{defaultValue:'Mốc tiếp theo'})}>⏭</button>
        <select className='tomni-scene3d-mark-select' aria-label={t('messages.scene3dTimelineMark',{defaultValue:'Chọn mốc thời gian'})} value={timelineMarks.includes(elapsed)?String(elapsed):''} disabled={exporting} onChange={event=>{if(event.currentTarget.value!=='')seekTo(Number(event.currentTarget.value));}}>
          <option value=''>{t('messages.scene3dTimelineMark',{defaultValue:'Chọn mốc thời gian'})}</option>
          {timelineMarks.map(mark=><option key={mark} value={mark}>{Number(mark.toFixed(3))}s{captions.find(caption=>caption.at===mark)?' · '+captions.find(caption=>caption.at===mark)!.text.slice(0,60):''}</option>)}
        </select>
        <button
          type='button'
          onClick={toggle}
                    disabled={reducedMotion || exporting || !sceneReady || !!editor}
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
                    step='any'
                    value={elapsed}
          disabled={exporting}
          aria-label={t('messages.scene3dFrame', { defaultValue: 'Tiến trình' })}
          onChange={(event) => seekTo(Number(event.target.value))}
        />
        <span className='tomni-rich-ui-muted'>
          {elapsed.toFixed(1)}s / {spec.durationSec}s
        </span>
        <button
          type='button'
                    onClick={resetView}
          disabled={exporting}

          aria-label={t('messages.scene3dResetView', { defaultValue: 'Đặt lại góc nhìn' })}
        >
          ⤾
        </button>
                <button type='button' disabled={exporting} onClick={() => setNarrationEnabled(!narrationEnabled)} aria-pressed={narrationEnabled}>
          {narrationEnabled
            ? t('messages.richUiStopNarrating', { defaultValue: 'Dừng đọc' })
            : t('messages.richUiNarrate', { defaultValue: 'Đọc nội dung' })}
        </button>
                </div><div className='tomni-scene3d-control-row tomni-rich-ui-motion-controls'><span className='tomni-scene3d-control-label'>Xuất video</span><label>Chất lượng <select aria-label='Độ phân giải video' value={videoHeight} disabled={exporting} onChange={e=>setVideoHeight(Number(e.target.value) as SceneVideoHeight)}><option value={720}>720p</option><option value={1080}>1080p Full HD</option><option value={1440}>1440p QHD</option></select></label>
        <label>FPS <select aria-label='FPS video' value={videoFps} disabled={exporting} onChange={e=>setVideoFps(Number(e.target.value) as SceneVideoFps)}><option value={30}>30</option><option value={60}>60</option></select></label>
        <button
          type='button'
          onClick={exportVideo}
          disabled={exporting || !sceneReady || !!editor || (hdriLoading&&!useInternalExportLighting)}
          className='tomni-scene3d-export-primary'
          title={useInternalExportLighting?'Xuất với ánh sáng nội bộ; phục hồi HDRI sau khi xuất':undefined}
          aria-label={t('messages.richUiExportVideo', { defaultValue: 'Xuất video' })}
        >
          {exporting
            ? t('messages.richUiExporting', { defaultValue: 'Đang xuất…' })
            : t('messages.richUiExportVideo', { defaultValue: 'Xuất video' })}
        </button><button type='button' disabled={exporting} onClick={releaseRuntime}>Giải phóng tài nguyên</button>
        </div></div>
      {exporting&&<div className='tomni-rich-ui-motion-controls' data-export-ignore='true' role='status'><progress aria-label='Tiến trình xuất video' max={videoProgress.total||1} value={videoProgress.done}/><span>{videoProgress.done}/{videoProgress.total} khung hình</span><button type='button' onClick={cancelExport}>Hủy xuất video</button></div>}
                        {guides.length>0&&<div className='tomni-scene3d-guide-steps' data-export-ignore='true'>
             <div className='tomni-rich-ui-motion-controls'><button type='button' aria-pressed={guidesEnabled} disabled={exporting} onClick={()=>{setGuidesEnabled(v=>!v);resetView();}}>Hướng dẫn</button><span>{Math.max(0,guideIndex+1)}/{guides.length}</span></div>
             {guidesEnabled&&guide&&<div className='tomni-scene3d-guide-description'><strong>{guide.title}</strong><div>{guide.text}</div></div>}
              {guidesEnabled&&<div className='tomni-scene3d-guide-list'>{guides.map((step,i)=><button key={step.id} type='button' disabled={exporting||!sceneReady} aria-pressed={guideIndex===i} onClick={()=>{seekTo(step.at);resetView();}}>{i+1}. {step.title}</button>)}</div>}
            </div>}
            {hdriError&&<div className='tomni-rich-ui-muted' role='status'>HDRI chưa khả dụng; {hdriLit?'đang dùng ánh sáng HDRI 1K với nền nội bộ.':'đang dùng ánh sáng nội bộ.'} Khi xuất, tự dùng ánh sáng nội bộ nếu HDRI lỗi. <button type='button' disabled={exporting} onClick={()=>setHdriRetry(n=>n+1)}>Tải lại HDRI</button></div>}
            {hdriLit&&hdriLight.result&&<p className='tomni-rich-ui-muted'>{hdriLight.result.title} · {hdriLight.result.credit}{hdriBackground?' · nền 2K':' · ánh sáng 1K'}</p>}
            {hdriExportBlocked&&<small className='tomni-rich-ui-muted'>Video dùng ánh sáng nội bộ nhất quán khi cảnh đổi môi trường; HDRI được phục hồi sau khi xuất.</small>}
            {exportError && <p role='alert' className='tomni-scene3d-export-error'>{exportError}</p>}
            {Array.from(new Set(spec.assets.map(item=>item.asset))).map(id=>findSceneAsset(catalog,id)?.reference).filter(Boolean).map(reference=>reference&&<p key={reference.sourceUrl} className='tomni-rich-ui-muted'>{reference.title} · {reference.credit} · {t('messages.sceneReferenceScale',{defaultValue:'Mô hình tham chiếu, tỷ lệ hiển thị đã chuẩn hóa.'})}</p>)}
      {spec.misconceptionGuards && spec.misconceptionGuards.length > 0 && (
        <ul className='tomni-scene3d-guards'>
          {spec.misconceptionGuards.map((guard) => (
            <li key={guard}>{guard}</li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** A lightweight per-block gate. No Canvas, physics, model requests or HDRI
 * hooks exist before the explicit start gesture. Unmounting the runtime runs
 * every existing asset/HDRI/geometry/world/timer cleanup independently. */
const SceneStage3D:React.FC<SceneStageProps>=(props)=>{
 const [active,setActive]=React.useState(false);
 const [resume,setResume]=React.useState<SceneResume|undefined>();
 const lastSpec=React.useRef(props.spec);
 React.useEffect(()=>{
  if(lastSpec.current!==props.spec){lastSpec.current=props.spec;if(!active)setResume(previous=>previous?{...previous,time:0,focus:undefined}:undefined);}
 },[props.spec,active]);
 const release=React.useCallback((snapshot:SceneResume)=>{setResume(snapshot);setActive(false);},[]);
 if(active)return <SceneStageRuntime {...props} resume={resume} onRelease={release}/>;
 return <div className='tomni-scene3d tomni-scene3d-idle' data-testid='rich-ui-scene3d' data-scene-resource-state={resume?'released':'unloaded'}>
  <div className='tomni-scene3d-heading'><strong>{props.spec.title??'Scene 3D'}</strong></div>
  <div className='tomni-scene3d-idle-body'>
   <strong>{resume?'Đã giải phóng tài nguyên':'Chưa tải Scene 3D'}</strong>
   <span>{props.spec.fallbackText??'Mô hình và ánh sáng chỉ được tải khi bạn bắt đầu chạy.'}</span>
   {resume&&<small>Vị trí đã lưu: {resume.time.toFixed(1)}s / {props.spec.durationSec}s</small>}
   <div className='tomni-rich-ui-motion-controls' data-export-ignore='true'><button type='button' onClick={()=>setActive(true)}>Bắt đầu chạy</button></div>
  </div>
  {Boolean(props.spec.misconceptionGuards?.length)&&<ul className='tomni-scene3d-guards'>{props.spec.misconceptionGuards?.map(guard=><li key={guard}>{guard}</li>)}</ul>}
 </div>;
};
export default SceneStage3D;
