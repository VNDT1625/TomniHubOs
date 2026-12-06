import type {Scene3DSpec,Scene3DEnvironmentPreset} from './sceneSpec';
import type {SceneVec3} from './catalog';

export const ENVIRONMENT_PRESETS=['lab','space','abstract','outdoor','launchpad','ocean','underwater','forest','workshop','desert'] as const;
export const EFFECT_KINDS=['smoke','flame','rain','snow','bubbles','dust','flow'] as const;
export type SceneControlKind='gravity'|'position'|'velocity'|'scale'|'friction'|'restitution';
export type SceneControl=Readonly<{id:string;label:string;kind:SceneControlKind;target?:string;axis?:0|1|2;min:number;max:number;step:number;unit?:string}>;
export type SceneGuide=Readonly<{id:string;at:number;target:string;anchor:SceneVec3;title:string;text:string;distance?:number;yawDeg?:number;pitchDeg?:number}>;
export type SceneEnvironmentFrame=Readonly<{at:number;preset:Scene3DEnvironmentPreset;light:number}>;
export type SceneEffect=Readonly<{id:string;kind:typeof EFFECT_KINDS[number];target?:string;at:number;until:number;position:SceneVec3;intensity:number}>;
export type SceneEnhancements=Readonly<{controls?:readonly SceneControl[];guides?:readonly SceneGuide[];environmentFrames?:readonly SceneEnvironmentFrame[];effects?:readonly SceneEffect[]}>;
const rec=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
const str=(v:unknown,max:number)=>typeof v==='string'&&v.trim()&&v.trim().length<=max?v.trim():undefined;
const num=(v:unknown,min:number,max:number):number|undefined=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:undefined;
const vector=(v:unknown,min:number,max:number):SceneVec3|undefined=>Array.isArray(v)&&v.length===3&&v.every(n=>num(n,min,max)!==undefined)?[v[0],v[1],v[2]]:undefined;
const idOk=(s:unknown):s is string=>typeof s==='string'&&/^[a-z][a-z0-9_]{0,23}$/u.test(s);
const bounds:Record<SceneControlKind,readonly [number,number]>={gravity:[0,50],position:[-50,50],velocity:[-100,100],scale:[0.05,20],friction:[0,2],restitution:[0,1]};
export function controlValue(spec:Scene3DSpec,control:SceneControl):number{
 const asset=spec.assets.find(a=>a.id===control.target);
 const body=spec.physics?.bodies.find(b=>b.target===control.target);
 switch(control.kind){
 case 'gravity':return -(spec.physics?.gravity[1]??-9.81);
 case 'position':return asset?.at[control.axis??1]??0;
 case 'velocity':return spec.physics?.initial.find(v=>v.target===control.target)?.velocity[control.axis??0]??0;
 case 'scale':return asset?.scale[0]??1;
 case 'friction':return body?.material?.friction??0.7;
 case 'restitution':return body?.material?.restitution??0.3;
 }
}
export function applySceneControl(spec:Scene3DSpec,control:SceneControl,value:number):Scene3DSpec{
 if(!Number.isFinite(value)||value<control.min||value>control.max)return spec;
 const {pattern:_,...base}=spec;
 const physics=spec.physics??{gravity:[0,-9.81,0] as SceneVec3,bodies:[],initial:[]};
 const axis=control.axis??1;
 const replace=(v:SceneVec3,n:number):SceneVec3=>v.map((old,i)=>i===axis?n:old) as unknown as SceneVec3;
 switch(control.kind){
 case 'gravity':return {...base,physics:{...physics,gravity:[physics.gravity[0],-value,physics.gravity[2]]}};
 case 'position':return {...base,assets:spec.assets.map(a=>a.id===control.target?{...a,at:replace(a.at,value)}:a)};
 case 'scale':return {...base,assets:spec.assets.map(a=>a.id===control.target?{...a,scale:[value,value,value]}:a)};
 case 'velocity':{const existing=physics.initial.find(v=>v.target===control.target);return {...base,physics:{...physics,initial:[...physics.initial.filter(v=>v.target!==control.target),{target:control.target!,velocity:replace(existing?.velocity??[0,0,0],value)}]}};}
 case 'friction':case 'restitution':return {...base,physics:{...physics,bodies:physics.bodies.map(b=>b.target===control.target?{...b,material:{...b.material,[control.kind]:value}}:b)}};
 }
}
export function parseSceneEnhancements(raw:Record<string,unknown>,spec:Scene3DSpec):SceneEnhancements|null{
 const result:{controls?:SceneControl[];guides?:SceneGuide[];environmentFrames?:SceneEnvironmentFrame[];effects?:SceneEffect[]}={};
 for(const [field,limit] of [['controls',8],['guides',12],['environmentFrames',12],['effects',6]] as const){
  if(raw[field]!==undefined&&(!Array.isArray(raw[field])||(raw[field] as unknown[]).length>limit))return null;
 }
 const ids=new Set(spec.assets.map(a=>a.id));
 const used=new Set<string>();const bindingKeys=new Set<string>();
 for(const v of (raw.controls as unknown[]|undefined)??[]){
  const x=rec(v);if(!x||!idOk(x.id)||used.has(x.id)||typeof x.kind!=='string'||!Object.hasOwn(bounds,x.kind))return null;
  const kind=x.kind as SceneControlKind;const label=str(x.label,80);const unit=x.unit===undefined?undefined:str(x.unit,24);
  const target=typeof x.target==='string'?x.target:undefined;const axis=x.axis;
  const [low,high]=bounds[kind];const min=num(x.min,low,high),max=num(x.max,low,high),step=num(x.step,0.001,high-low);
  const asset=spec.assets.find(a=>a.id===target);const body=spec.physics?.bodies.find(b=>b.target===target);
  if(!label||(x.unit!==undefined&&!unit)||min===undefined||max===undefined||step===undefined||max<=min||step>max-min||(max-min)/step>100000)return null;
  if(kind==='gravity'){if(x.target!==undefined||x.axis!==undefined||!spec.physics?.bodies.some(b=>b.type==='dynamic'))return null;}
  else if(!asset||((kind==='position'||kind==='scale')&&spec.keyframes?.some(k=>k.target===target))||(kind==='velocity'&&body?.type!=='dynamic')||((kind==='friction'||kind==='restitution')&&!body))return null;
  if(kind==='position'||kind==='velocity'){if(axis!==0&&axis!==1&&axis!==2)return null;}else if(axis!==undefined)return null;
  if(kind==='scale'&&asset&&asset.scale.some(n=>n!==asset.scale[0]))return null;
  const control={id:x.id,label,kind,min,max,step,...(target?{target}:{}),...(axis!==undefined?{axis:axis as 0|1|2}:{}),...(unit?{unit}:{})};
  const key=[kind,target,axis].join(':');const initial=controlValue(spec,control);
  if(bindingKeys.has(key)||initial<min||initial>max)return null;
  used.add(x.id);bindingKeys.add(key);(result.controls??=[]).push(control);
 }
 used.clear();
 for(const v of (raw.guides as unknown[]|undefined)??[]){
  const x=rec(v);if(!x||!idOk(x.id)||used.has(x.id)||typeof x.target!=='string'||!ids.has(x.target))return null;
  const at=num(x.at,0,spec.durationSec),anchor=vector(x.anchor,0,1),title=str(x.title,100),text=str(x.text,400);
  const distance=x.distance===undefined?undefined:num(x.distance,0.5,40),yawDeg=x.yawDeg===undefined?undefined:num(x.yawDeg,-360,360),pitchDeg=x.pitchDeg===undefined?undefined:num(x.pitchDeg,-10,85);
  if(at===undefined||!anchor||!title||!text||x.distance!==undefined&&distance===undefined||x.yawDeg!==undefined&&yawDeg===undefined||x.pitchDeg!==undefined&&pitchDeg===undefined)return null;
  used.add(x.id);(result.guides??=[]).push({id:x.id,at,target:x.target,anchor,title,text,...(distance!==undefined?{distance}:{}),...(yawDeg!==undefined?{yawDeg}:{}),...(pitchDeg!==undefined?{pitchDeg}:{})});
 }
 if(result.guides){result.guides.sort((a,b)=>a.at-b.at);if(new Set(result.guides.map(g=>g.at)).size!==result.guides.length)return null;}
 for(const v of (raw.environmentFrames as unknown[]|undefined)??[]){
  const x=rec(v),at=num(x?.at,0,spec.durationSec),light=num(x?.light??1,0.2,2);
  if(!x||at===undefined||light===undefined||!ENVIRONMENT_PRESETS.includes(x.preset as Scene3DEnvironmentPreset))return null;
  (result.environmentFrames??=[]).push({at,preset:x.preset as Scene3DEnvironmentPreset,light});
 }
 if(result.environmentFrames){result.environmentFrames.sort((a,b)=>a.at-b.at);if(new Set(result.environmentFrames.map(f=>f.at)).size!==result.environmentFrames.length)return null;}
 used.clear();
 for(const v of (raw.effects as unknown[]|undefined)??[]){
  const x=rec(v);if(!x||!idOk(x.id)||used.has(x.id)||!EFFECT_KINDS.includes(x.kind as SceneEffect['kind']))return null;
  const at=num(x.at,0,spec.durationSec),until=num(x.until,0,spec.durationSec),position=vector(x.position??[0,0,0],-50,50),intensity=num(x.intensity??1,0.1,2);
  if(at===undefined||until===undefined||until<=at||!position||intensity===undefined||(x.target!==undefined&&(typeof x.target!=='string'||!ids.has(x.target))))return null;
  used.add(x.id);(result.effects??=[]).push({id:x.id,kind:x.kind as SceneEffect['kind'],at,until,position,intensity,...(typeof x.target==='string'?{target:x.target}:{})});
 }
 return result;
}
export function environmentAt(spec:Scene3DSpec,time:number):SceneEnvironmentFrame{
 return spec.environmentFrames?.findLast(frame=>frame.at<=time)??{at:0,preset:spec.environment.preset,light:1};
}
export function guideIndexAt(guides:readonly SceneGuide[],time:number):number{return guides.findLastIndex(g=>g.at<=time);}
