import * as THREE from 'three';
import {guideScreenPoint} from './SceneGuide';
import type {SceneVideoPlan} from '@/common/scene3d/sceneVideo';
export type SceneVideoOverlay={title?:string;caption?:string;annotations?:string[];guide?:{title:string;text:string;point:THREE.Vector3|null}};
export type SceneFrameCapture=(plan:SceneVideoPlan,overlay:SceneVideoOverlay)=>Promise<string>;
function wrap(ctx:CanvasRenderingContext2D,text:string,width:number,maxLines:number){
 const lines:string[]=[];let line='';
 for(const word of text.split(/\s+/u)){
  if(line&&ctx.measureText(line+' '+word).width>width){lines.push(line);line=word;}else line+=(line?' ':'')+word;
 }
 if(line)lines.push(line);
 const result=lines.slice(0,maxLines);
 if(lines.length>maxLines)result[result.length-1]+='…';
 return result.map(line=>{let s=line;while(s.length>1&&ctx.measureText(s).width>width)s=s.slice(0,-2)+'…';return s;});
}
function paintOverlay(ctx:CanvasRenderingContext2D,w:number,h:number,overlay:SceneVideoOverlay,camera:THREE.Camera){
 const s=h/1080;ctx.save();ctx.scale(s,s);const width=w/s,height=h/s;
 ctx.textBaseline='top';ctx.fillStyle='#fff';
 if(overlay.title){ctx.font='600 28px sans-serif';const title=wrap(ctx,overlay.title,width-84,1)[0];if(title){ctx.fillStyle='rgba(8,15,25,.77)';ctx.fillRect(32,28,Math.min(width-64,ctx.measureText(title).width+32),48);ctx.fillStyle='#fff';ctx.fillText(title,48,39);}}
 if(overlay.guide){
  const g=overlay.guide,cardW=440,x=width-cardW-32,y=96;
  ctx.font='600 26px sans-serif';const title=wrap(ctx,g.title,cardW-40,2);
  ctx.font='22px sans-serif';const body=wrap(ctx,g.text,cardW-40,5);
  const cardH=48+title.length*32+body.length*28;
  const p=g.point&&guideScreenPoint(g.point,camera);
  if(p){const px=p.x*width/100,py=p.y*height/100;ctx.strokeStyle='#7dd3fc';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(x,y+cardH/2);ctx.lineTo(px,py);ctx.stroke();ctx.fillStyle='#38bdf8';ctx.beginPath();ctx.arc(px,py,8,0,Math.PI*2);ctx.fill();}
  ctx.fillStyle='rgba(8,15,25,.88)';ctx.fillRect(x,y,cardW,cardH);ctx.fillStyle='#7dd3fc';ctx.font='600 26px sans-serif';title.forEach((line,i)=>ctx.fillText(line,x+20,y+18+i*32));ctx.fillStyle='#fff';ctx.font='22px sans-serif';body.forEach((line,i)=>ctx.fillText(line,x+20,y+30+title.length*32+i*28));
 }
 const text=[overlay.caption,...(overlay.annotations??[]).slice(0,3)].filter(Boolean).join(' · ');
 if(text){ctx.font='500 30px sans-serif';const lines=wrap(ctx,text,width-120,4);const block=lines.length*38+40;ctx.fillStyle='rgba(8,15,25,.86)';ctx.fillRect(0,height-block,width,block);ctx.fillStyle='#fff';lines.forEach((line,i)=>ctx.fillText(line,42,height-block+20+i*38));}
 ctx.restore();
}
export async function captureSceneVideoFrame(gl:THREE.WebGLRenderer,scene:THREE.Scene,camera:THREE.Camera,plan:SceneVideoPlan,overlay:SceneVideoOverlay):Promise<string>{
 if(!gl||!(camera instanceof THREE.PerspectiveCamera))throw new Error('SCENE_VIDEO_CAMERA_UNAVAILABLE');
 const {width,height}=plan;
 const max=gl.getContext().getParameter(gl.getContext().MAX_RENDERBUFFER_SIZE);
 if(width>max||height>max)throw new Error('SCENE_VIDEO_GPU_LIMIT');
 const size=gl.getSize(new THREE.Vector2()),ratio=gl.getPixelRatio(),aspect=camera.aspect;
 const output=document.createElement('canvas');output.width=width;output.height=height;
 const ctx=output.getContext('2d',{alpha:false});if(!ctx)throw new Error('SCENE_VIDEO_CANVAS_UNAVAILABLE');
 try{
  gl.setPixelRatio(1);gl.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();
  gl.render(scene,camera);
  ctx.drawImage(gl.domElement,0,0,width,height);paintOverlay(ctx,width,height,overlay,camera);
 }finally{
  gl.setPixelRatio(ratio);gl.setSize(size.x,size.y,false);camera.aspect=aspect;camera.updateProjectionMatrix();
  gl.render(scene,camera);
 }
 const blob=await new Promise<Blob>((resolve,reject)=>output.toBlob(value=>value?resolve(value):reject(new Error('SCENE_VIDEO_FRAME_EMPTY')),'image/png'));
 output.width=1;output.height=1;
 return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>{const value=String(reader.result);resolve(value.slice(value.indexOf(',')+1));};reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
}
