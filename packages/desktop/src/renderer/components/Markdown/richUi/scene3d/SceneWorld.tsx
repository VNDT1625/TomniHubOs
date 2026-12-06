import React,{useMemo,useEffect} from 'react';
import * as THREE from 'three';
import {createGroundTextures,createSkyMaterial,createParticleTexture,particleDisplacement,deterministicNoise} from './sceneVisuals';
import type {SceneVec3} from '@/common/scene3d/catalog';
import type {Scene3DEnvironmentPreset} from '@/common/scene3d/sceneSpec';
import type {SceneEffect} from '@/common/scene3d/sceneInteraction';

type Palette={sky:string;floor:string;sun:string;ambient:string;fog?:number;lightPosition:[number,number,number]};
export const WORLD_PALETTES:Record<Scene3DEnvironmentPreset,Palette>={
 lab:{sky:'#182433',floor:'#35455a',sun:'#f1f5ff',ambient:'#a5c5ff',lightPosition:[6,10,6]},
 space:{sky:'#030611',floor:'#101827',sun:'#fff0d5',ambient:'#8aa9ed',lightPosition:[10,5,3]},
 abstract:{sky:'#171629',floor:'#34314d',sun:'#e9e4ff',ambient:'#a5b4fc',lightPosition:[6,10,6]},
 outdoor:{sky:'#a7d2ed',floor:'#64845b',sun:'#fff3d3',ambient:'#cceaff',fog:0.012,lightPosition:[10,15,6]},
 launchpad:{sky:'#9bbcd7',floor:'#747b82',sun:'#fff3d3',ambient:'#e1eeff',fog:0.008,lightPosition:[12,15,5]},
 ocean:{sky:'#90c5df',floor:'#286a85',sun:'#fff4d9',ambient:'#c4e7ff',fog:0.014,lightPosition:[8,14,5]},
 underwater:{sky:'#103e55',floor:'#667d72',sun:'#8ae0f5',ambient:'#70bbcb',fog:0.055,lightPosition:[2,10,5]},
 forest:{sky:'#b2cdbd',floor:'#526b43',sun:'#ffe6ba',ambient:'#b7d0b5',fog:0.028,lightPosition:[8,12,4]},
 workshop:{sky:'#303641',floor:'#4a505b',sun:'#fff0d7',ambient:'#b6c4db',lightPosition:[4,8,4]},
 desert:{sky:'#e1c9a1',floor:'#bc9162',sun:'#fff1cb',ambient:'#f1d5b2',fog:0.014,lightPosition:[12,12,6]},
};
const random=deterministicNoise;
export const SceneWorld:React.FC<{preset:Scene3DEnvironmentPreset;hasGround:boolean;quality:'low'|'medium'|'high';shadows:boolean;hdriBackground?:boolean}>=({preset,hasGround,quality,shadows,hdriBackground})=>{
  const palette=WORLD_PALETTES[preset];const low=quality==='low';
 const ground=useMemo(()=>createGroundTextures(preset),[preset]);
 const sky=useMemo(()=>createSkyMaterial(preset,palette.sky,palette.sun,palette.lightPosition),[preset,palette]);
 useEffect(()=>()=>ground.dispose(),[ground]);
 useEffect(()=>()=>sky.dispose(),[sky]);
 const stars=useMemo(()=>Float32Array.from({length:(low?160:480)*3},(_,i)=>{
  const n=Math.floor(i/3);const y=random(n*3)*2-1;const phi=random(n*3+1)*Math.PI*2;const r=Math.sqrt(1-y*y)*80;
  return i%3===0?r*Math.cos(phi):i%3===1?80*y:r*Math.sin(phi);
 }),[low]);
 const trees=useMemo(()=>Array.from({length:low?10:22},(_,i)=>{const angle=i*2.39996;const radius=24+random(i+123)*12;return {x:Math.cos(angle)*radius,z:Math.sin(angle)*radius,h:2+random(i+456)*3};}),[low]);
 return <>
    {/* SceneEnvironmentRig owns background and reflection textures. */}
  <mesh visible={!hdriBackground} frustumCulled={false} renderOrder={-1000}><sphereGeometry args={[90,32,16]}/><primitive object={sky} attach='material'/></mesh>
  {palette.fog!==undefined&&<fogExp2 attach='fog' args={[palette.sky,palette.fog]}/>}
  {preset==='space'?<points><bufferGeometry><bufferAttribute attach='attributes-position' args={[stars,3]}/></bufferGeometry><pointsMaterial color='#d7e8ff' size={0.15} sizeAttenuation transparent opacity={0.9}/></points>:<>
   {!hasGround&&<mesh rotation={[-Math.PI/2,0,0]} position={[0,-0.025,0]} receiveShadow={shadows}><planeGeometry args={[120,120]}/><meshStandardMaterial map={ground.map} roughnessMap={ground.roughnessMap} roughness={1} metalness={ground.metalness}/></mesh>}
   {preset==='launchpad'&&<group position={[6,0,-6]}>
    <mesh position={[0,0.15,0]} receiveShadow><boxGeometry args={[7,0.3,7]}/><meshStandardMaterial color='#8a8d90'/></mesh>
    {[-1,1].map(x=>[-1,1].map(z=><mesh key={x+':'+z} position={[x*1.1,4,z*1.1]}><boxGeometry args={[0.18,8,0.18]}/><meshStandardMaterial color='#697583' metalness={0.5} roughness={0.5}/></mesh>))}
    {Array.from({length:5},(_,i)=><mesh key={i} position={[0,i*1.6+0.5,0]}><boxGeometry args={[2.5,0.12,2.5]}/><meshStandardMaterial color='#8994a2' metalness={0.4}/></mesh>)}
   </group>}
   {preset==='forest'&&trees.map((tree,i)=><group key={i} position={[tree.x,0,tree.z]}><mesh position={[0,tree.h*0.25,0]}><cylinderGeometry args={[0.11,0.18,tree.h*0.5,6]}/><meshStandardMaterial color='#605440'/></mesh><mesh position={[0,tree.h*0.75,0]}><coneGeometry args={[tree.h*0.27,tree.h*0.85,16]}/><meshStandardMaterial color={i%2?'#476c45':'#395a42'}/></mesh></group>)}
   {(preset==='workshop'||preset==='lab')&&<group position={[0,0,-10]}><mesh position={[0,4,0]}><boxGeometry args={[30,8,0.25]}/><meshStandardMaterial color={preset==='lab'?'#536273':'#60666f'}/></mesh>{[-9,-3,3,9].map(x=><mesh key={x} position={[x,5.5,0.18]}><boxGeometry args={[4,1.3,0.1]}/><meshStandardMaterial color='#b6d3e1' emissive='#7d9db7' emissiveIntensity={0.35}/></mesh>)}</group>}
   {preset==='ocean'&&<mesh position={[0,-0.015,0]} rotation={[-Math.PI/2,0,0]}><planeGeometry args={[100,100]}/><meshStandardMaterial color='#377fa1' metalness={0.25} roughness={0.2} transparent opacity={0.82}/></mesh>}
   {preset==='underwater'&&Array.from({length:low?6:12},(_,i)=><mesh key={i} position={[(random(i)-0.5)*30,-0.05,(random(i+50)-0.5)*30]} scale={[1+random(i+20)*2,0.4+random(i+100),1+random(i+40)*2]}><dodecahedronGeometry args={[0.8,0]}/><meshStandardMaterial color='#586c67' roughness={1}/></mesh>)}
   {preset==='desert'&&Array.from({length:low?5:10},(_,i)=><mesh key={i} position={[Math.cos(i*2.4)*22,-0.7,Math.sin(i*2.4)*22]} scale={[5,1.7+random(i)*1.6,3]}><sphereGeometry args={[1,12,6]}/><meshStandardMaterial color='#c4a075'/></mesh>)}
  </>}
 </>;
};
const EFFECT_STYLE:Record<SceneEffect['kind'],{color:string;size:number;speed:number;spread:number;opacity:number}>={smoke:{color:'#aeb6c2',size:0.35,speed:0.7,spread:1.4,opacity:0.35},flame:{color:'#ff9b3a',size:0.22,speed:1.8,spread:0.55,opacity:0.8},rain:{color:'#c4e3ff',size:0.045,speed:3,spread:8,opacity:0.65},snow:{color:'#f0f6ff',size:0.08,speed:0.8,spread:8,opacity:0.8},bubbles:{color:'#a8e7fa',size:0.13,speed:0.8,spread:2,opacity:0.5},dust:{color:'#d2b58b',size:0.08,speed:0.5,spread:4,opacity:0.4},flow:{color:'#64c7f5',size:0.1,speed:1.5,spread:0.6,opacity:0.85}};
export function effectPositions(effect:SceneEffect,time:number,count:number,flow:SceneVec3=[0,0,0],gravity:SceneVec3=[0,-9.81,0]):Float32Array{
 const style=EFFECT_STYLE[effect.kind],out=new Float32Array(count*3),t=Math.max(0,time-effect.at);
 for(let i=0;i<count;i++){
  const phase=(random(i+2)+t*style.speed*0.35)%1;const angle=random(i+100)*Math.PI*2;
  const spread=style.spread*(effect.kind==='smoke'?0.2+phase:1);
  const radius=Math.sqrt(random(i+300))*spread;
    const age=phase*(effect.kind==='flame'?0.65:effect.kind==='rain'?0.85:2.4);
  const down=effect.kind==='rain'||effect.kind==='snow';
  const velocity:SceneVec3=effect.kind==='flow'?[0,0,2.8]:[Math.cos(angle)*0.45,effect.kind==='flame'?-3.5:down?-2.2:0.5,Math.sin(angle)*0.45];
  const gravityFactor=effect.kind==='smoke'?-0.085:effect.kind==='bubbles'?-0.07:effect.kind==='rain'?1:effect.kind==='snow'?0.14:effect.kind==='dust'?0.035:0;
  const acceleration=gravity.map(n=>n*gravityFactor) as unknown as SceneVec3;
  const offset=particleDisplacement(age,velocity,acceleration,flow,effect.kind==='rain'?0.3:effect.kind==='flame'?1.1:effect.kind==='flow'?0:0.85);
  out[i*3]=Math.cos(angle)*radius+offset[0];
  out[i*3+1]=(down?6:0)+offset[1];
  out[i*3+2]=Math.sin(angle)*radius+offset[2];
 }
 return out;
}
export const SceneParticles:React.FC<{effect:SceneEffect;time:number;low:boolean;flow?:SceneVec3;gravity?:SceneVec3;ambient?:string}>=({effect,time,low,flow,gravity,ambient})=>{
 const style=EFFECT_STYLE[effect.kind];const count=Math.min(96,Math.max(8,Math.round((low?24:48)*effect.intensity)));
  const data=useMemo(()=>effectPositions(effect,time,count,flow,gravity),[effect,time,count,flow,gravity]);
 const texture=useMemo(()=>createParticleTexture(effect.kind),[effect.kind]);
 useEffect(()=>()=>texture.dispose(),[texture]);
 const tint=useMemo(()=>new THREE.Color(style.color).lerp(new THREE.Color(ambient??'#ffffff'),effect.kind==='flame'?0.05:0.18),[style.color,ambient,effect.kind]);
 if(time<effect.at||time>effect.until)return null;
 return <group position={effect.position}><points><bufferGeometry><bufferAttribute attach='attributes-position' args={[data,3]}/></bufferGeometry><pointsMaterial color={tint} map={texture} alphaTest={0.015} size={style.size} transparent opacity={style.opacity} depthWrite={false} sizeAttenuation blending={effect.kind==='flame'?THREE.AdditiveBlending:THREE.NormalBlending}/></points>{effect.kind==='flame'&&!low&&<pointLight color='#ff9a46' position={[0,-0.2,0]} intensity={3*effect.intensity*(0.92+0.08*Math.sin((time-effect.at)*19))} distance={4*effect.intensity} decay={2}/>}</group>;
};
