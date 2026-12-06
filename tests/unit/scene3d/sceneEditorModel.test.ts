import {describe,it,expect} from 'vitest';
import {DEV_SCENE_CATALOG} from '@/common/scene3d/catalog';
import {parseScene3DSpec} from '@/common/scene3d/sceneSpec';
import {editScene,serializeEditedScene,importEditedScene} from '@/renderer/components/Markdown/richUi/scene3d/sceneEditorModel';
const catalog=DEV_SCENE_CATALOG;
const initial=()=>parseScene3DSpec({pattern:'projectile',bindings:{angleDeg:45,speed:9}})!;
describe('scene editor operations',()=>{
 it('adds a reference model and keeps original pattern assets intact',()=>{
  const original=initial();
  const next=editScene(original,{kind:'asset-add',asset:'space.saturnv'},catalog)!;
  expect(next.assets.length).toBe(original.assets.length+1);
  expect(next.pattern).toBeUndefined();
  expect(next.assets.at(-1)?.asset).toBe('space.saturnv');
  expect(importEditedScene(serializeEditedScene(next),catalog)?.assets).toEqual(next.assets);
 });
 it('checks edited transforms, colors and unknown assets',()=>{
  const original=initial();
  const id=original.assets[0].id;
  expect(editScene(original,{kind:'asset-update',id,patch:{at:[200,0,0]}},catalog)).toBeNull();
  expect(editScene(original,{kind:'asset-update',id,patch:{color:'url(https://example.com)'}},catalog)).toBeNull();
  expect(editScene(original,{kind:'asset-add',asset:'http://example.com/model.glb'},catalog)).toBeNull();
  const next=editScene(original,{kind:'asset-update',id,patch:{at:[1,2,3],color:'#aa3355'}},catalog)!;
  expect(next.assets[0]).toMatchObject({at:[1,2,3],color:'#aa3355'});
 });
 it('removes dependent camera, physics and action references when deleting an object',()=>{
  const original=initial();
  const id=original.assets[0].id;
  const next=editScene(original,{kind:'asset-remove',id},catalog)!;
  expect(next.assets.some(a=>a.id===id)).toBe(false);
  expect(next.actions.some(a=>a.target===id)).toBe(false);
  expect(next.camera.some(c=>c.target===id)).toBe(false);
  expect(next.physics?.bodies.some(b=>b.target===id)).toBe(false);
 });
 it('adds validated keyframes and camera poses and rejects invalid import',()=>{
  const original=initial();
  const target=original.assets[0].id;
  const next=editScene(original,{kind:'keyframe-set',frame:{target,at:2,position:[2,3,4]}},catalog)!;
  expect(next.keyframes?.find(k=>k.at===2&&k.target===target)?.position).toEqual([2,3,4]);
  expect(editScene(next,{kind:'camera-set',shot:{at:2,mode:'follow',target:'unknown',yawDeg:0,pitchDeg:20,distance:12}},catalog)).toBeNull();
  expect(importEditedScene('{"version":1,"blocks":[{"type":"html","code":"bad"}]}',catalog)).toBeNull();
 });
});
