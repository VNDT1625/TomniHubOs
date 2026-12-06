import React from 'react';
import * as THREE from 'three';
import {useFrame,useThree} from '@react-three/fiber';
import type {SceneGuide} from '@/common/scene3d/sceneInteraction';
import type {SceneVec3} from '@/common/scene3d/catalog';
export type FocusPoint={target:string;anchor:SceneVec3;distance?:number;yawDeg?:number;pitchDeg?:number};
export function guideWorldPoint(object:THREE.Object3D,bounds:THREE.Box3,anchor:SceneVec3):THREE.Vector3|null{
 if(bounds.isEmpty())return null;
 const p=new THREE.Vector3(...anchor).multiply(bounds.getSize(new THREE.Vector3())).add(bounds.min);
 object.updateWorldMatrix(true,false);object.localToWorld(p);
 return p.toArray().every(Number.isFinite)?p:null;
}
/** Correct excessively wide guide shots without changing intentional close-ups. */
export function frameGuideObject(object:THREE.Object3D,bounds:THREE.Box3,point:THREE.Vector3,distance:number,fov=45,aspect=16/9){
 object.updateWorldMatrix(true,false);
 const sphere=bounds.clone().applyMatrix4(object.matrixWorld).getBoundingSphere(new THREE.Sphere());
 if(!Number.isFinite(sphere.radius)||sphere.radius<=0)return {target:point,distance};
 const vertical=Math.max(5,Math.min(85,fov))*Math.PI/360;
 const horizontal=Math.atan(Math.tan(vertical)*Math.max(0.2,aspect));
 const fit=Math.max(0.5,Math.min(40,sphere.radius/Math.sin(Math.min(vertical,horizontal))*1.25));
 if(distance>fit*1.25)return {target:sphere.center,distance:fit};
 return {target:point,distance};
}
export function guideScreenPoint(point:THREE.Vector3,camera:THREE.Camera):{x:number;y:number}|null{
 camera.updateMatrixWorld();
 const projected=point.clone().project(camera);
 if(!projected.toArray().every(Number.isFinite)||projected.z< -1||projected.z>1||Math.abs(projected.x)>1||Math.abs(projected.y)>1)return null;
 return {x:Math.round((projected.x+1)*500)/10,y:Math.round((1-projected.y)*500)/10};
}
export const GuideProjection:React.FC<{guide?:SceneGuide;objects:React.RefObject<Map<string,THREE.Object3D>>;bounds:React.RefObject<Map<string,THREE.Box3>>;overlay:React.RefObject<SVGSVGElement|null>}>=({guide,objects,bounds,overlay})=>{
 const {camera}=useThree();
 const apply=()=>{
  const svg=overlay.current;if(!svg)return;
  const object=guide&&objects.current.get(guide.target),box=guide&&bounds.current.get(guide.target);
  const point=object&&box&&guide?guideWorldPoint(object,box,guide.anchor):null;
  const screen=point&&camera?.isCamera?guideScreenPoint(point,camera):null;
  svg.style.visibility=screen?'visible':'hidden';
  if(!screen)return;
  const line=svg.querySelector('line'),circle=svg.querySelector('circle');
  if(line){line.setAttribute('x2',String(screen.x));line.setAttribute('y2',String(screen.y));}
  if(circle){circle.setAttribute('cx',String(screen.x));circle.setAttribute('cy',String(screen.y));}
 };
 useFrame(apply);
 React.useEffect(()=>{apply();return()=>{if(overlay.current)overlay.current.style.visibility='hidden';};});
 return null;
};
