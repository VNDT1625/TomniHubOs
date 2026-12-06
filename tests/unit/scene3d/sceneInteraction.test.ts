import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {parseScene3DSpec} from '@/common/scene3d/sceneSpec';
import {applySceneControl,controlValue,environmentAt,guideIndexAt} from '@/common/scene3d/sceneInteraction';
import {guideWorldPoint,guideScreenPoint} from '@/renderer/components/Markdown/richUi/scene3d/SceneGuide';
import {effectPositions,WORLD_PALETTES} from '@/renderer/components/Markdown/richUi/scene3d/SceneWorld';

const raw=()=>({durationSec:8,environment:{preset:'launchpad',grid:false},assets:[{id:'ball',asset:'physics.ball',at:[0,5,0]},{id:'ground',asset:'env.ground'}],physics:{gravity:[0,-9.81,0],bodies:[{target:'ball',type:'dynamic',material:{friction:0.5}},{target:'ground',type:'fixed'}],initial:[{target:'ball',velocity:[2,0,0]}]},controls:[{id:'g',label:'Trọng lực',kind:'gravity',min:0,max:20,step:0.01,unit:'m/s²'},{id:'height',label:'Độ cao',kind:'position',target:'ball',axis:1,min:1,max:10,step:0.1},{id:'speed',label:'Vận tốc',kind:'velocity',target:'ball',axis:0,min:0,max:10,step:0.1},{id:'friction',label:'Ma sát',kind:'friction',target:'ball',min:0,max:2,step:0.1}],guides:[{id:'start',at:0,target:'ball',anchor:[0.5,1,0.5],title:'Vật thể',text:'Điểm trên cùng',distance:3},{id:'end',at:4,target:'ground',anchor:[0.5,0.5,0.5],title:'Mặt đất',text:'Điểm chạm'}],environmentFrames:[{at:3,preset:'outdoor',light:1.3},{at:6,preset:'space',light:0.7}],effects:[{id:'trail',kind:'smoke',target:'ball',at:0,until:3,position:[0,-1,0],intensity:1}]});
describe('interactive scene specification',()=>{
 it('changes actual physics and transforms without changing asset identities',()=>{
  const s=parseScene3DSpec(raw())!;
  expect(s).not.toBeNull();
  let next=s;
  for(const [id,v] of [['g',1.62],['height',8],['speed',6],['friction',1]] as const){const c=s.controls!.find(c=>c.id===id)!;next=applySceneControl(next,c,v);expect(controlValue(next,c)).toBe(v);}
  expect(next.physics?.gravity).toEqual([0,-1.62,0]);expect(next.assets[0].at).toEqual([0,8,0]);expect(next.physics?.initial[0].velocity).toEqual([6,0,0]);expect(next.physics?.bodies[0].material?.friction).toBe(1);
  expect(next.assets.map(a=>a.asset)).toEqual(s.assets.map(a=>a.asset));expect(s.assets[0].at[1]).toBe(5);
  expect(parseScene3DSpec(next)).not.toBeNull();expect(applySceneControl(s,s.controls![0],99)).toBe(s);
 });
 it('rejects arbitrary bindings, duplicate bindings, missing targets, invalid intervals, and conflicting keyframes',()=>{
  const s=raw();
  expect(parseScene3DSpec({...s,controls:[{...s.controls[0],kind:'eval'}]})).toBeNull();
  expect(parseScene3DSpec({...s,controls:[s.controls[0],{...s.controls[0],id:'g2'}]})).toBeNull();
  expect(parseScene3DSpec({...s,guides:[{...s.guides[0],target:'unknown'}]})).toBeNull();
  expect(parseScene3DSpec({...s,guides:[{...s.guides[0],anchor:[2,0,0]}]})).toBeNull();
  expect(parseScene3DSpec({...s,effects:[{...s.effects[0],until:0}]})).toBeNull();
  expect(parseScene3DSpec({...s,keyframes:[{target:'ball',at:1,position:[0,2,0]}]})).toBeNull();
 });
 it('uses the same timeline for world, guide and deterministic particles',()=>{
  const s=parseScene3DSpec(raw())!;
  expect(Object.keys(WORLD_PALETTES)).toHaveLength(10);
  expect(environmentAt(s,2).preset).toBe('launchpad');expect(environmentAt(s,3).preset).toBe('outdoor');expect(environmentAt(s,6).preset).toBe('space');
  expect(guideIndexAt(s.guides!,2)).toBe(0);expect(guideIndexAt(s.guides!,4)).toBe(1);
  const effect=s.effects![0];
  expect(effectPositions(effect,1,48)).toEqual(effectPositions(effect,1,48));expect(effectPositions(effect,1,48)).not.toEqual(effectPositions(effect,2,48));
 });
 it('anchors guides in the rotated and scaled object, and hides offscreen points',()=>{
  const object=new THREE.Group();object.position.set(2,3,4);object.scale.set(2,2,2);object.rotation.z=Math.PI/2;
  const bounds=new THREE.Box3(new THREE.Vector3(0,0,0),new THREE.Vector3(1,1,1));
  const p=guideWorldPoint(object,bounds,[1,0,0])!;
  expect(p.x).toBeCloseTo(2);expect(p.y).toBeCloseTo(5);expect(p.z).toBeCloseTo(4);
  const camera=new THREE.PerspectiveCamera(45,1,.1,100);camera.position.set(0,0,10);camera.lookAt(0,0,0);camera.updateProjectionMatrix();
  expect(guideScreenPoint(new THREE.Vector3(0,0,0),camera)).toEqual({x:50,y:50});expect(guideScreenPoint(new THREE.Vector3(100,0,0),camera)).toBeNull();
 });
});
