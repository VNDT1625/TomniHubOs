import type {Scene3DSpec} from './sceneSpec';
import {findSceneAsset,type SceneAssetCatalog,type SceneVec3} from './catalog';

export type BodyDynamics=Readonly<{target:string;massKg:number;dragCoefficient:number;areaM2:number;volumeM3:number;ccd:boolean;angularVelocity:SceneVec3}>;
export type ForceWindow=Readonly<{target:string;at:number;until:number;forceN:SceneVec3;torqueNm:SceneVec3}>;
export type SpringLink=Readonly<{a:string;b:string;restM:number;stiffnessNPerM:number;dampingNsPerM:number}>;
export type SceneDynamics=Readonly<{bodies:readonly BodyDynamics[];fluidDensityKgM3:number;flowMps:SceneVec3;fluidSurfaceY?:number;forces:readonly ForceWindow[];springs:readonly SpringLink[]}>;
const rec=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
const num=(v:unknown,min:number,max:number)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:undefined;
const vec=(v:unknown,max:number):SceneVec3|undefined=>Array.isArray(v)&&v.length===3&&v.every(n=>num(n,-max,max)!==undefined)?[v[0],v[1],v[2]]:undefined;
const array=(v:unknown,max:number):unknown[]|null=>v===undefined?[]:Array.isArray(v)&&v.length<=max?v:null;
export function parseSceneDynamics(raw:unknown,spec:Scene3DSpec,catalog:SceneAssetCatalog):SceneDynamics|null{
 const r=rec(raw);if(!r||!spec.physics)return null;
 const b=array(r.bodies,24),f=array(r.forces,24),s=array(r.springs,12);
 const density=num(r.fluidDensityKgM3??0,0,1500),flow=vec(r.flowMps??[0,0,0],30);
 const surface=r.fluidSurfaceY===undefined?undefined:num(r.fluidSurfaceY,-50,50);
  if(!b||!f||!s||density===undefined||!flow||(r.fluidSurfaceY!==undefined&&surface===undefined))return null;
 if(surface!==undefined&&(spec.physics.gravity[0]!==0||spec.physics.gravity[2]!==0||spec.physics.gravity[1]>0))return null;
 const dynamic=new Set(spec.physics.bodies.filter(x=>x.type==='dynamic').map(x=>x.target));
 const bodies:BodyDynamics[]=[];const used=new Set<string>();
 for(const value of b){
  const x=rec(value);if(!x||typeof x.target!=='string'||!dynamic.has(x.target)||used.has(x.target))return null;
  const asset=spec.assets.find(a=>a.id===x.target);
  if(!asset||findSceneAsset(catalog,asset.asset)?.collider.shape==='none'||!findSceneAsset(catalog,asset.asset))return null;
  const mass=num(x.massKg,0.01,100000),cd=num(x.dragCoefficient??0,0,3),area=num(x.areaM2??0,0,100),volume=num(x.volumeM3??0,0,100);
  const angularVelocity=vec(x.angularVelocity??[0,0,0],30);
  if(mass===undefined||cd===undefined||area===undefined||volume===undefined||!angularVelocity||x.ccd!==undefined&&typeof x.ccd!=='boolean')return null;
  // Restrict explicit-force integration to stable educational ranges.
  if(density*volume/mass>10||density*cd*area/mass>30)return null;
  used.add(x.target);bodies.push({target:x.target,massKg:mass,dragCoefficient:cd,areaM2:area,volumeM3:volume,ccd:x.ccd!==false,angularVelocity});
 }
  if(!bodies.length)return null;
 // SI mass, projected area and displaced volume are explicit, not inferred from a normalized GLB.
 // Reject size-changing controls/keyframes on bodies whose force properties would become stale.
 if(spec.controls?.some(c=>c.kind==='scale'&&c.target&&used.has(c.target))||spec.keyframes?.some(k=>k.scale&&used.has(k.target)))return null;
 const massOf=(id:string)=>bodies.find(x=>x.target===id)!.massKg;
 const forces:ForceWindow[]=[];
 for(const value of f){
  const x=rec(value);if(!x||typeof x.target!=='string'||!used.has(x.target))return null;
  const at=num(x.at,0,spec.durationSec),until=num(x.until,0,spec.durationSec),forceN=vec(x.forceN??[0,0,0],100000),torqueNm=vec(x.torqueNm??[0,0,0],10000);
  if(at===undefined||until===undefined||until<=at||!forceN||!torqueNm||Math.hypot(...forceN)/massOf(x.target)>200)return null;
  forces.push({target:x.target,at,until,forceN,torqueNm});
 }
 const springs:SpringLink[]=[];const links=new Set<string>();
 for(const value of s){
  const x=rec(value);if(!x||typeof x.a!=='string'||typeof x.b!=='string'||x.a===x.b||!used.has(x.a)||!used.has(x.b))return null;
  const rest=num(x.restM,0.05,30),k=num(x.stiffnessNPerM,0,10000),d=num(x.dampingNsPerM,0,1000);
  const key=[x.a,x.b].sort().join(':');const reduced=1/(1/massOf(x.a)+1/massOf(x.b));
  if(rest===undefined||k===undefined||d===undefined||links.has(key)||k/reduced>400||d/reduced>30)return null;
  links.add(key);springs.push({a:x.a,b:x.b,restM:rest,stiffnessNPerM:k,dampingNsPerM:d});
 }
 return {bodies,fluidDensityKgM3:density,flowMps:flow,...(surface!==undefined?{fluidSurfaceY:surface}:{}),forces,springs};
}
export type DynamicsState={position:SceneVec3;velocity:SceneVec3;halfHeight:number};
export type AppliedLoad={force:SceneVec3;torque:SceneVec3};
const add=(a:SceneVec3,b:SceneVec3):SceneVec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sub=(a:SceneVec3,b:SceneVec3):SceneVec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const mul=(a:SceneVec3,n:number):SceneVec3=>[a[0]*n,a[1]*n,a[2]*n];
const dot=(a:SceneVec3,b:SceneVec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
/** Quadratic drag relative to fluid, Archimedes buoyancy with a bounded
 * vertical immersion approximation, timed external force and damped springs.
 * This is a rigid-body model, not CFD or a measured engineering model. */
export function evaluateSceneLoads(d:SceneDynamics,gravity:SceneVec3,states:ReadonlyMap<string,DynamicsState>,time:number,dt:number):Map<string,AppliedLoad>{
 const result=new Map<string,AppliedLoad>();
 for(const body of d.bodies){
  const state=states.get(body.target);if(!state)continue;
  const fraction=d.fluidSurfaceY===undefined?1:Math.min(1,Math.max(0,(d.fluidSurfaceY-state.position[1]+state.halfHeight)/(2*Math.max(0.001,state.halfHeight))));
  const relative=sub(state.velocity,d.flowMps),speed=Math.hypot(...relative);
  // Limit the explicit drag impulse to the current relative momentum, preventing
  // a numerically induced velocity reversal in a single fixed step.
  const dragMagnitude=Math.min(0.5*d.fluidDensityKgM3*body.dragCoefficient*body.areaM2*speed*speed*fraction,body.massKg*speed/Math.max(dt,1e-6));
  let force=add(mul(relative,speed>1e-9?-dragMagnitude/speed:0),mul(gravity,-d.fluidDensityKgM3*body.volumeM3*fraction));
  let torque:SceneVec3=[0,0,0];
  for(const load of d.forces)if(load.target===body.target&&time>=load.at&&time<load.until){force=add(force,load.forceN);torque=add(torque,load.torqueNm);}
  result.set(body.target,{force,torque});
 }
 for(const link of d.springs){
  const a=states.get(link.a),b=states.get(link.b),la=result.get(link.a),lb=result.get(link.b);if(!a||!b||!la||!lb)continue;
  const delta=sub(b.position,a.position),length=Math.hypot(...delta);if(length<1e-6)continue;
  const axis=mul(delta,1/length),relative=dot(sub(b.velocity,a.velocity),axis);
  const force=mul(axis,link.stiffnessNPerM*(length-link.restM)+link.dampingNsPerM*relative);
  result.set(link.a,{...la,force:add(la.force,force)});result.set(link.b,{...lb,force:sub(lb.force,force)});
 }
 return result;
}
