import {beforeAll,describe,expect,it} from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import {advanceSceneSteps,SCENE_FIXED_STEP} from '@/renderer/components/Markdown/richUi/scene3d/sceneTimeline';
import {scaleSceneCollider} from '@/renderer/components/Markdown/richUi/scene3d/sceneRuntime';

beforeAll(async()=>{await RAPIER.init();});
describe('real physics timeline',()=>{
 it('matches playback and reconstructed seek regardless of render cadence',()=>{
  const run=(times:number[])=>{
   const world=new RAPIER.World({x:0,y:-9.81,z:0});
   try{
    world.timestep=SCENE_FIXED_STEP;
    const desc=RAPIER.RigidBodyDesc.dynamic().setTranslation(0,10,0);
    const ball=world.createRigidBody(desc);
    world.createCollider(RAPIER.ColliderDesc.ball(0.5),ball);
    let step=0;
    for(const time of times)step=advanceSceneSteps(step,time,()=>world.step());
    return {step,y:ball.translation().y,velocity:ball.linvel().y};
   }finally{world.free();}
  };
  const playback=run(Array.from({length:121},(_,i)=>i/120));
  const seek=run([1]);
  expect(playback).toEqual(seek);
  expect(playback.step).toBe(60);
  expect(playback.y).toBeGreaterThan(4.9);
  expect(playback.y).toBeLessThan(5.2);
 });
 it('supports the actual Rapier shape and kinematic rotation APIs',()=>{
  const world=new RAPIER.World({x:0,y:0,z:0});
  try{
   const desc=RAPIER.RigidBodyDesc.kinematicPositionBased().setRotation({x:0,y:0,z:0,w:1});
   const body=world.createRigidBody(desc);
   const collider=world.createCollider(RAPIER.ColliderDesc.cuboid(1,1,1),body);
   const bounds=scaleSceneCollider({shape:'cuboid',halfExtents:[1,1,1],offset:[0,0.5,0]},[2,3,4]);
   if(bounds.shape!=='cuboid')throw new Error('invalid bounds');
   collider.setShape(new RAPIER.Cuboid(...bounds.halfExtents));
   collider.setTranslationWrtParent({x:0,y:bounds.offset![1],z:0});
   body.setNextKinematicTranslation({x:1,y:2,z:3});
   body.setNextKinematicRotation({x:0,y:1,z:0,w:0});
   world.step();
   expect(body.translation().x).toBeCloseTo(1);
   expect(Math.abs(body.rotation().y)).toBeCloseTo(1);
  }finally{world.free();}
 });
});
