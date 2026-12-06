import {spawn,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {rename,rm} from 'node:fs/promises';
import path from 'node:path';
import {resolveFfmpeg} from '@process/testing/engines/toolResolver';
import {checkVolumeCapacity} from '@process/resource/diskCapacity';
import {parseSceneVideoSettings,type SceneVideoPlan} from '@/common/scene3d/sceneVideo';
const MAX_PNG=16*1024*1024;
export function validateSceneVideoPng(value:unknown,width:number,height:number):Buffer{
 if(typeof value!=='string'||value.length>Math.ceil(MAX_PNG/3)*4||!value.length)throw new Error('SCENE_VIDEO_FRAME_INVALID');
 const bytes=Buffer.from(value,'base64');
 if(bytes.length<33||bytes.length>MAX_PNG||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR'||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height||bytes[24]!==8||![2,6].includes(bytes[25])||bytes[28]!==0)throw new Error('SCENE_VIDEO_FRAME_INVALID');
  // Accept exactly one complete, non-animated PNG per numbered video frame.
 let offset=8,count=0,hasData=false;
 while(offset+12<=bytes.length&&++count<=2048){
  const length=bytes.readUInt32BE(offset),kind=bytes.toString('ascii',offset+4,offset+8),end=offset+12+length;
  if(end>bytes.length||['acTL','fcTL','fdAT'].includes(kind)||(offset!==8&&kind==='IHDR'))throw new Error('SCENE_VIDEO_FRAME_INVALID');
  if(kind==='IDAT')hasData=true;
  if(kind==='IEND'){if(length===0&&hasData&&end===bytes.length)return bytes;break;}
  offset=end;
 }
 throw new Error('SCENE_VIDEO_FRAME_INVALID');
}
export function sceneVideoArgs(settings:SceneVideoPlan,output:string):string[]{
 return ['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate',String(settings.fps),'-vcodec','png','-i','pipe:0','-an','-c:v','libx264','-preset','fast','-crf','16','-pix_fmt','yuv420p','-vf','scale=out_color_matrix=bt709','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-threads','2','-movflags','+faststart','-f','mp4',output];
}
type Session={id:string;settings:SceneVideoPlan;output:string;temp:string;child:ChildProcess;done:Promise<void>;count:number;busy:boolean;closed:boolean;finishing:boolean;timer:ReturnType<typeof setTimeout>;cleanup?:Promise<void>};
const sessions=new Map<string,Session>();
export async function openSceneVideo(output:string,raw:unknown,ffmpegOverride?:string):Promise<string>{
 const settings=parseSceneVideoSettings(raw);if(!settings||sessions.size>=1)throw new Error('SCENE_VIDEO_BUSY_OR_INVALID');
 const ffmpeg=ffmpegOverride??resolveFfmpeg().path;if(!ffmpeg)throw new Error('SCENE_VIDEO_ENCODER_UNAVAILABLE');
 await checkVolumeCapacity(path.dirname(output),0);
 if(sessions.size>=1)throw new Error('SCENE_VIDEO_BUSY');
 const id=randomUUID(),temp=path.join(path.dirname(output),'.tomny-scene-'+id+'.mp4');
 const child=spawn(ffmpeg,sceneVideoArgs(settings,temp),{stdio:['pipe','ignore','pipe'],windowsHide:true});
 let stderr='';child.stderr?.on('data',chunk=>{stderr=(stderr+String(chunk)).slice(-3000);});
 child.stdin?.on('error',()=>{});
 const done=new Promise<void>((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error('SCENE_VIDEO_ENCODER_FAILED '+stderr)));});
 void done.catch(()=>{});
 const session:Session={id,settings,output,temp,child,done,count:0,busy:false,closed:false,finishing:false,timer:setTimeout(()=>{void cancelSceneVideo(id);},30*60*1000)};
 sessions.set(id,session);
 return id;
}
export async function appendSceneVideoFrame(id:unknown,index:unknown,png:unknown){
 const s=typeof id==='string'?sessions.get(id):undefined;
 if(!s||s.closed||s.finishing||s.busy||index!==s.count||s.count>=s.settings.frameCount||!s.child.stdin||s.child.stdin.destroyed)throw new Error('SCENE_VIDEO_FRAME_ORDER');
 const bytes=validateSceneVideoPng(png,s.settings.width,s.settings.height);
 s.busy=true;
 try{
  await new Promise<void>((resolve,reject)=>{s.child.stdin!.write(bytes,error=>error?reject(error):resolve());});
  if(s.closed)throw new Error('SCENE_VIDEO_CANCELLED');return {frame:s.count++};
 }finally{s.busy=false;}
}
export async function finishSceneVideo(id:unknown){
 const s=typeof id==='string'?sessions.get(id):undefined;
 if(!s||s.closed||s.busy||s.finishing||s.count!==s.settings.frameCount)throw new Error('SCENE_VIDEO_INCOMPLETE');
 s.finishing=true;s.child.stdin!.end();
 try{
  await s.done;if(s.closed)throw new Error('SCENE_VIDEO_CANCELLED');
  await rename(s.temp,s.output);return {saved:true,filePath:s.output};
 }finally{clearTimeout(s.timer);sessions.delete(s.id);await rm(s.temp,{force:true}).catch(()=>{});}
}
export async function cancelSceneVideo(id:unknown){
 const s=typeof id==='string'?sessions.get(id):undefined;if(!s)return;
 if(s.cleanup)return s.cleanup;
 s.closed=true;clearTimeout(s.timer);
 s.cleanup=(async()=>{s.child.stdin?.destroy();s.child.kill();await s.done.catch(()=>{});await rm(s.temp,{force:true}).catch(()=>{});sessions.delete(s.id);})();
 return s.cleanup;
}
export async function disposeSceneVideoEncoders(){await Promise.all([...sessions.keys()].map(cancelSceneVideo));}
