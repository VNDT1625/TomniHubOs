import * as THREE from 'three';
import type {Scene3DEnvironmentPreset} from '@/common/scene3d/sceneSpec';
import type {SceneVec3} from '@/common/scene3d/catalog';

export const deterministicNoise=(i:number)=>{const v=Math.sin(i*91.739+37.19)*43758.5453;return v-Math.floor(v);};
type Surface={color:string;grain:number;seams:boolean;roughness:number;metalness:number;repeat:number};
export const SURFACES:Record<Scene3DEnvironmentPreset,Surface>={
 lab:{color:'#65717c',grain:0.06,seams:true,roughness:0.62,metalness:0.06,repeat:24},
 space:{color:'#272b31',grain:0.06,seams:false,roughness:0.9,metalness:0,repeat:12},
 abstract:{color:'#454455',grain:0.025,seams:false,roughness:0.75,metalness:0,repeat:12},
 outdoor:{color:'#657d50',grain:0.19,seams:false,roughness:0.98,metalness:0,repeat:30},
 launchpad:{color:'#92908b',grain:0.12,seams:true,roughness:0.92,metalness:0,repeat:16},
 ocean:{color:'#326f85',grain:0.025,seams:false,roughness:0.22,metalness:0.05,repeat:12},
 underwater:{color:'#848a78',grain:0.18,seams:false,roughness:0.92,metalness:0,repeat:24},
 forest:{color:'#675d46',grain:0.25,seams:false,roughness:0.98,metalness:0,repeat:24},
 workshop:{color:'#65666a',grain:0.13,seams:true,roughness:0.74,metalness:0.08,repeat:16},
 desert:{color:'#b9a07b',grain:0.14,seams:false,roughness:0.94,metalness:0,repeat:22},
};
const channel=(n:number)=>Math.round(Math.max(0,Math.min(255,n)));
export function createGroundTextures(preset:Scene3DEnvironmentPreset){
 const profile=SURFACES[preset],n=128,base=new THREE.Color(profile.color).convertLinearToSRGB();
 const color=new Uint8Array(n*n*4),rough=new Uint8Array(n*n*4);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x,k=i*4,grain=(deterministicNoise(i)-0.5)*profile.grain;
  const broad=Math.sin(x/n*Math.PI*2)*Math.sin(y/n*Math.PI*4)*profile.grain*0.22;
  const seam=profile.seams&&(x<2||y<2)?0.18:0;
  const factor=1+grain+broad-seam;
  color[k]=channel(base.r*255*factor);color[k+1]=channel(base.g*255*factor);color[k+2]=channel(base.b*255*factor);color[k+3]=255;
  const r=channel((profile.roughness+grain*0.25+seam)*255);
  rough.set([r,r,r,255],k);
 }
 const build=(data:Uint8Array,srgb:boolean)=>{
  const texture=new THREE.DataTexture(data,n,n,THREE.RGBAFormat);
  texture.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(profile.repeat,profile.repeat);
  texture.minFilter=THREE.LinearMipmapLinearFilter;texture.magFilter=THREE.LinearFilter;texture.generateMipmaps=true;texture.needsUpdate=true;
  return texture;
 };
 return {map:build(color,true),roughnessMap:build(rough,false),metalness:profile.metalness,dispose(){this.map.dispose();this.roughnessMap.dispose();}};
}
/** Soft, transparent sprites avoid visible square particles. Texture is local,
 * deterministic and generated once per effect type, not each animation frame. */
export function createParticleTexture(kind:string){
 const n=64,rgba=new Uint8Array(n*n*4);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const dx=(x+0.5-n/2)/(n/2),dy=(y+0.5-n/2)/(n/2),r=Math.hypot(dx,dy);
  const envelope=Math.max(0,1-r*r);
  const grain=kind==='smoke'||kind==='dust'?0.72+0.28*deterministicNoise(x+y*n):1;
  const alpha=kind==='bubbles'?Math.exp(-Math.pow((r-0.72)/0.1,2))*envelope:Math.pow(envelope,kind==='flame'?2.6:1.8)*grain;
  const k=(y*n+x)*4;
  rgba[k]=255;rgba[k+1]=kind==='flame'?channel(115+140*envelope):255;rgba[k+2]=kind==='flame'?channel(25+210*envelope*envelope):255;rgba[k+3]=channel(alpha*255);
 }
 const texture=new THREE.DataTexture(rgba,n,n,THREE.RGBAFormat);texture.colorSpace=THREE.SRGBColorSpace;
 texture.minFilter=texture.magFilter=THREE.LinearFilter;texture.needsUpdate=true;return texture;
}
const SKY_VERTEX=`varying vec3 vDirection;void main(){vDirection=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const SKY_FRAGMENT=`varying vec3 vDirection;uniform vec3 zenith;uniform vec3 horizon;uniform vec3 ground;uniform vec3 sunlight;uniform vec3 sunDir;uniform float sunPower;void main(){vec3 d=normalize(vDirection);float up=max(0.0,d.y);vec3 c=mix(horizon,zenith,pow(up,0.55));c=mix(c,ground,smoothstep(0.0,0.42,-d.y));float sun=max(dot(d,normalize(sunDir)),0.0);c+=sunlight*sunPower*(pow(sun,180.0)*1.4+pow(sun,12.0)*0.16);gl_FragColor=vec4(c,1.0);#include <tonemapping_fragment>
#include <colorspace_fragment>
}`.replace(';#include',';\n#include');
export function createSkyMaterial(preset:Scene3DEnvironmentPreset,sky:string,sun:string,lightPosition:SceneVec3,reflection=false){
 const isSpace=preset==='space',underwater=preset==='underwater',indoor=['lab','workshop','abstract'].includes(preset);
 const zenith=new THREE.Color(isSpace?'#050914':underwater?'#145a7a':indoor?sky:'#4e91c4');
 const horizon=new THREE.Color(isSpace?'#070d1b':underwater?'#1d6271':indoor?'#65717d':sky);
 const ground=new THREE.Color(underwater?'#28453d':isSpace?'#050914':'#333b42');
 return new THREE.ShaderMaterial({
  uniforms:{zenith:{value:zenith},horizon:{value:horizon},ground:{value:ground},sunlight:{value:new THREE.Color(sun)},sunDir:{value:new THREE.Vector3(...lightPosition).normalize()},sunPower:{value:indoor?0.15:isSpace?1.8:underwater?0.5:1.0}},
  vertexShader:SKY_VERTEX,fragmentShader:SKY_FRAGMENT,side:THREE.BackSide,depthWrite:false,toneMapped:!reflection,
 });
}
/** Exact analytic solution for dv/dt = acceleration - drag*(v-flow),
 * avoiding frame-rate-dependent decorative particle motion. */
export function particleDisplacement(age:number,velocity:SceneVec3,acceleration:SceneVec3,flow:SceneVec3,drag:number):SceneVec3{
 if(drag<1e-6)return velocity.map((v,i)=>v*age+0.5*acceleration[i]*age*age) as unknown as SceneVec3;
 const t=-Math.expm1(-drag*age)/drag;
 return velocity.map((v,i)=>{const terminal=flow[i]+acceleration[i]/drag;return terminal*age+(v-terminal)*t;}) as unknown as SceneVec3;
}
