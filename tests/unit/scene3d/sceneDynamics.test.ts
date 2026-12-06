import {beforeAll,describe,expect,it} from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import {parseScene3DSpec} from '@/common/scene3d/sceneSpec';
import {evaluateSceneLoads,type SceneDynamics,type DynamicsState} from '@/common/scene3d/sceneDynamics';
import {advanceSceneSteps,SCENE_FIXED_STEP} from '@/renderer/components/Markdown/richUi/scene3d/sceneTimeline';
import {createGroundTextures,createParticleTexture,particleDisplacement} from '@/renderer/components/Markdown/richUi/scene3d/sceneVisuals';
import type {SceneVec3} from '@/common/scene3d/catalog';

beforeAll(async()=>{await RAPIER.init();});
const body=(target:string,massKg=2)=>({target,massKg,dragCoefficient:1,areaM2:0.2,volumeM3:0,ccd:true,angularVelocity:[0,0,0] as SceneVec3});
const base=():SceneDynamics=>({bodies:[body('ball')],fluidDensityKgM3:1.2,flowMps:[0,0,0],forces:[],springs:[]});
const state=(position:SceneVec3,velocity:SceneVec3):DynamicsState=>({position,velocity,halfHeight:0.5});
describe('bounded SI-unit scene dynamics',()=>{
 it('uses quadratic drag relative to fluid velocity and actual displaced volume',()=>{
  const dynamics={...base(),bodies:[{...body('ball'),volumeM3:0.1}],fluidDensityKgM3:10,flowMps:[2,0,0] as SceneVec3,fluidSurfaceY:0};
  const states=new Map([['ball',state([0,0,0],[6,0,0])]]);
  const load=evaluateSceneLoads(dynamics,[0,-10,0],states,0,SCENE_FIXED_STEP).get('ball')!;
  expect(load.force[0]).toBeCloseTo(-8);expect(load.force[1]).toBeCloseTo(5);
  const dry=evaluateSceneLoads(dynamics,[0,-10,0],new Map([['ball',state([0,1,0],[6,0,0])]]),0,SCENE_FIXED_STEP).get('ball')!;
  expect(dry.force.map(n=>Math.abs(n))).toEqual([0,0,0]);
 });
 it('applies equal and opposite spring forces and time-window torque',()=>{
  const d={...base(),bodies:[body('ball'),body('other')],fluidDensityKgM3:0,springs:[{a:'ball',b:'other',restM:1,stiffnessNPerM:10,dampingNsPerM:2}],forces:[{target:'ball',at:1,until:2,forceN:[0,4,0] as SceneVec3,torqueNm:[0,0,3] as SceneVec3}]};
  const states=new Map([['ball',state([0,0,0],[0,0,0])],['other',state([2,0,0],[1,0,0])]]);
  const active=evaluateSceneLoads(d,[0,0,0],states,1.5,SCENE_FIXED_STEP);
  expect(active.get('ball')?.force).toEqual([12,4,0]);expect(active.get('other')?.force[0]).toBe(-12);expect(Math.abs(active.get('other')!.force[1])).toBe(0);expect(Math.abs(active.get('other')!.force[2])).toBe(0);expect(active.get('ball')?.torque).toEqual([0,0,3]);
  expect(evaluateSceneLoads(d,[0,0,0],states,2,SCENE_FIXED_STEP).get('ball')?.torque).toEqual([0,0,0]);
 });
 it('validates real supported bodies and rejects missing/unsafe parameters',()=>{
  const raw={durationSec:5,assets:[{id:'ball',asset:'physics.ball',at:[0,5,0]}],physics:{bodies:[{target:'ball',type:'dynamic'}]},dynamics:base()};
  expect(parseScene3DSpec(raw)?.dynamics?.bodies[0].massKg).toBe(2);
  expect(parseScene3DSpec({...raw,dynamics:{...base(),bodies:[{...body('ball'),massKg:0}]}})).toBeNull();
  expect(parseScene3DSpec({...raw,dynamics:{...base(),bodies:[body('missing')]}})).toBeNull();
  expect(parseScene3DSpec({...raw,dynamics:{...base(),forces:[{target:'ball',at:4,until:2,forceN:[1,0,0]}]}})).toBeNull();
 });
 it('produces real mass-dependent acceleration and replay-identical drag trajectory',()=>{
  const simulate=(mass:number,density:number,times:number[])=>{
   const world=new RAPIER.World({x:0,y:0,z:0});
   try{
    world.timestep=SCENE_FIXED_STEP;
    const rb=world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true));
    world.createCollider(RAPIER.ColliderDesc.ball(0.5).setMass(mass),rb);
    expect(rb.mass()).toBeCloseTo(mass);
    const dynamics:SceneDynamics={...base(),bodies:[body('ball',mass)],fluidDensityKgM3:density,forces:[{target:'ball',at:0,until:2,forceN:[10,0,0],torqueNm:[0,0,0]}]};
    let step=0;
    for(const t of times)step=advanceSceneSteps(step,t,at=>{
     const p=rb.translation(),v=rb.linvel();
     const load=evaluateSceneLoads(dynamics,[0,0,0],new Map([['ball',state([p.x,p.y,p.z],[v.x,v.y,v.z])]]),at-SCENE_FIXED_STEP,SCENE_FIXED_STEP).get('ball')!;
     rb.resetForces(false);rb.addForce({x:load.force[0],y:load.force[1],z:load.force[2]},true);world.step();
    });
    return {x:rb.translation().x,v:rb.linvel().x,step};
   }finally{world.free();}
  };
  expect(simulate(2,0,[1]).v).toBeCloseTo(5,3);expect(simulate(4,0,[1]).v).toBeCloseTo(2.5,3);
  const drag=simulate(2,1.2,[1]);expect(drag.v).toBeLessThan(5);
  expect(simulate(2,1.2,Array.from({length:121},(_,i)=>i/120))).toEqual(drag);
 });
 it('keeps particle motion analytic and sprites soft, with bounded material textures',()=>{
  expect(particleDisplacement(2,[1,2,0],[0,-10,0],[0,0,0],0)).toEqual([2,-16,0]);
  const wind=particleDisplacement(1,[0,0,0],[0,0,0],[3,0,0],2);expect(wind[0]).toBeGreaterThan(0);expect(wind[0]).toBeLessThan(3);
  const sprite=createParticleTexture('smoke');
  try{const data=sprite.image.data as Uint8Array;expect(data[3]).toBe(0);expect(data[(32*64+32)*4+3]).toBeGreaterThan(150);}finally{sprite.dispose();}
  const material=createGroundTextures('launchpad');
  try{expect(material.map.image.width).toBe(128);expect(material.roughnessMap.image.data.length).toBe(128*128*4);expect(material.map.colorSpace).not.toBe(material.roughnessMap.colorSpace);}finally{material.dispose();}
 });
});
