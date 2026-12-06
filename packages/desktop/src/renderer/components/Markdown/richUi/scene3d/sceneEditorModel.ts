import {parseScene3DSpec,type Scene3DSpec,type Scene3DAssetInstance,type Scene3DBody,type Scene3DKeyframe,type Scene3DCameraShot} from '@/common/scene3d/sceneSpec';
import {findSceneAsset,type SceneAssetCatalog,type SceneVec3} from '@/common/scene3d/catalog';

export type SceneEdit =
 | {kind:'asset-add';asset:string}
 | {kind:'asset-remove';id:string}
 | {kind:'asset-update';id:string;patch:Partial<Pick<Scene3DAssetInstance,'at'|'rotation'|'scale'|'label'|'color'>>}
 | {kind:'body';id:string;bodyType:Scene3DBody['type'];restitution:number;friction:number;velocity:SceneVec3}
 | {kind:'gravity';gravity:SceneVec3}
 | {kind:'keyframe-set';frame:Scene3DKeyframe}
 | {kind:'keyframe-remove';id:string;at:number}
 | {kind:'camera-set';shot:Scene3DCameraShot}
 | {kind:'camera-remove';at:number}
 | {kind:'environment';environment:Scene3DSpec['environment']};

const explicit=(spec:Scene3DSpec)=>{const {pattern:_,...rest}=spec;return rest;};
const withoutDynamicsTarget=(spec:Scene3DSpec,id:string)=>{
 if(!spec.dynamics)return undefined;
 const bodies=spec.dynamics.bodies.filter(b=>b.target!==id);
 return bodies.length?{...spec.dynamics,bodies,forces:spec.dynamics.forces.filter(f=>f.target!==id),springs:spec.dynamics.springs.filter(s=>s.a!==id&&s.b!==id)}:undefined;
};
export function editScene(spec:Scene3DSpec,edit:SceneEdit,catalog:SceneAssetCatalog):Scene3DSpec|null {
 let next:Scene3DSpec=explicit(spec);
 const physics=next.physics??{gravity:[0,-9.81,0] as SceneVec3,bodies:[],initial:[]};
 switch(edit.kind){
  case 'asset-add':{
   const entry=findSceneAsset(catalog,edit.asset);
   if(!entry||next.assets.length>=24)return null;
   let index=1;while(next.assets.some(asset=>asset.id==='object_'+index))index++;
   next={...next,assets:[...next.assets,{id:'object_'+index,asset:entry.id,at:[0,1,0],rotation:[0,0,0],scale:[1,1,1]}]};break;
  }
  case 'asset-remove':{
   if(next.assets.length<=1||!next.assets.some(asset=>asset.id===edit.id))return null;
   next={...next,dynamics:withoutDynamicsTarget(next,edit.id),assets:next.assets.filter(a=>a.id!==edit.id),
    keyframes:next.keyframes?.filter(k=>k.target!==edit.id),actions:next.actions.filter(a=>a.target!==edit.id),controls:next.controls?.filter(c=>c.target!==edit.id),guides:next.guides?.filter(g=>g.target!==edit.id),effects:next.effects?.filter(e=>e.target!==edit.id),
    camera:next.camera.map(c=>c.target===edit.id?{at:c.at,mode:'orbit',yawDeg:c.yawDeg,pitchDeg:c.pitchDeg,distance:c.distance}:c),
    physics:{...physics,bodies:physics.bodies.filter(b=>b.target!==edit.id),initial:physics.initial.filter(b=>b.target!==edit.id)}};
   break;
  }
  case 'asset-update':{
   if(!next.assets.some(a=>a.id===edit.id))return null;
   next={...next,assets:next.assets.map(a=>a.id===edit.id?{...a,...edit.patch}:a)};break;
  }
  case 'body':{
   if(!next.assets.some(a=>a.id===edit.id))return null;
   next={...next,dynamics:edit.bodyType==='dynamic'?next.dynamics:withoutDynamicsTarget(next,edit.id),physics:{...physics,bodies:[...physics.bodies.filter(b=>b.target!==edit.id),{target:edit.id,type:edit.bodyType,material:{restitution:edit.restitution,friction:edit.friction}}],
     initial:[...physics.initial.filter(b=>b.target!==edit.id),...(edit.bodyType==='dynamic'?[{target:edit.id,velocity:edit.velocity}]:[])]},
     actions:edit.bodyType==='dynamic'?next.actions:next.actions.filter(a=>a.target!==edit.id||!['release','impulse'].includes(a.kind))};
   break;
  }
  case 'gravity':next={...next,physics:{...physics,gravity:edit.gravity}};break;
  case 'keyframe-set':next={...next,keyframes:[...(next.keyframes??[]).filter(k=>k.target!==edit.frame.target||k.at!==edit.frame.at),edit.frame]};break;
  case 'keyframe-remove':next={...next,keyframes:next.keyframes?.filter(k=>k.target!==edit.id||k.at!==edit.at)};break;
  case 'camera-set':next={...next,camera:[...next.camera.filter(c=>c.at!==edit.shot.at),edit.shot]};break;
  case 'camera-remove':if(next.camera.length<=1)return null;next={...next,camera:next.camera.filter(c=>c.at!==edit.at)};break;
  case 'environment':next={...next,environment:edit.environment};break;
 }
 const parsed=parseScene3DSpec(next,catalog);
 if(!parsed)return null;
 return {...parsed,...(spec.misconceptionGuards?{misconceptionGuards:spec.misconceptionGuards}:{})};
}
export function serializeEditedScene(spec:Scene3DSpec):string {
 return JSON.stringify({version:1,title:spec.title??'3D Scene',fallbackText:spec.fallbackText??'Editable 3D scene',blocks:[{type:'scene3d',engine:'assets',...explicit(spec)}]},null,2);
}
export function importEditedScene(source:string,catalog:SceneAssetCatalog):Scene3DSpec|null {
 if(source.length>180000)return null;
 try{
  const raw=JSON.parse(source);
  if(raw?.version!==1||!Array.isArray(raw.blocks)||raw.blocks.length!==1||raw.blocks[0]?.type!=='scene3d'||raw.blocks[0]?.engine!=='assets')return null;
  return parseScene3DSpec(raw.blocks[0],catalog);
 }catch{return null;}
}
