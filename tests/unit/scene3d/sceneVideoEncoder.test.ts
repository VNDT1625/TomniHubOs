import {afterEach,describe,expect,it} from 'vitest';
import {mkdtemp,rm,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {parseSceneVideoSettings,sceneVideoFrameTime} from '@/common/scene3d/sceneVideo';
import {openSceneVideo,appendSceneVideoFrame,finishSceneVideo,cancelSceneVideo,validateSceneVideoPng,sceneVideoArgs,disposeSceneVideoEncoders} from '@/process/visualArtifact/sceneVideoEncoder';
import {resolveFfmpeg} from '@/process/testing/engines/toolResolver';
const roots:string[]=[];
async function temp(){const dir=await mkdtemp(path.join(tmpdir(),'tomny-scene-video-'));roots.push(dir);return dir;}
afterEach(async()=>{await disposeSceneVideoEncoders();await Promise.all(roots.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));});
function chunk(name:string,data:Buffer){
 const kind=Buffer.from(name),body=Buffer.concat([kind,data]);let crc=0xffffffff;
 for(const b of body){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length);body.copy(out,4);out.writeUInt32BE((crc^0xffffffff)>>>0,8+data.length);return out;
}
function png(width:number,height:number,color=210){
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const rows=Buffer.alloc((width*3+1)*height);
 for(let y=0;y<height;y++)rows.fill(y%2?color:0,y*(width*3+1)+1,(y+1)*(width*3+1));
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
describe('native resolution scene video',()=>{
 it('plans bounded constant-FPS output independent of the chat viewport',()=>{
  const plan=parseSceneVideoSettings({height:1440,fps:60,durationSec:60})!;
  expect(plan).toMatchObject({width:2560,height:1440,frameCount:3600});
  expect(sceneVideoFrameTime(3599,plan)).toBeCloseTo(60-1/60);
  expect(parseSceneVideoSettings({height:4320,fps:60,durationSec:60})).toBeNull();
  expect(sceneVideoArgs(plan,'out.mp4')).toEqual(expect.arrayContaining(['-framerate','60','-crf','16','image2pipe','yuv420p']));
 });
 it('rejects invalid dimensions, truncated and concatenated PNGs',()=>{
  const p=png(1280,720);expect(validateSceneVideoPng(p.toString('base64'),1280,720)).toEqual(p);
  for(const bad of [p.subarray(0,40),Buffer.concat([p,p]),png(720,720)])expect(()=>validateSceneVideoPng(bad.toString('base64'),1280,720)).toThrow();
 });
 const ffmpeg=resolveFfmpeg().path;
 it.skipIf(!ffmpeg)('encodes 1080p at 30 actual frames per second with a single real encoder',async()=>{
  const dir=await temp(),output=path.join(dir,'scene.mp4'),id=await openSceneVideo(output,{height:1080,fps:30,durationSec:1},ffmpeg);
  const frames=[png(1920,1080,180).toString('base64'),png(1920,1080,220).toString('base64')];
  await expect(appendSceneVideoFrame(id,1,frames[0])).rejects.toThrow('SCENE_VIDEO_FRAME_ORDER');
  for(let i=0;i<30;i++)expect((await appendSceneVideoFrame(id,i,frames[i%2])).frame).toBe(i);
  expect(await finishSceneVideo(id)).toEqual({saved:true,filePath:output});
  expect((await stat(output)).size).toBeGreaterThan(1000);
  const result=execFileSync(ffmpeg!,['-hide_banner','-i',output,'-f','null','-'],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
  // Probe by capturing stderr explicitly; ffmpeg reports stream metadata there.
  expect(result).toBe('');
  const info=await new Promise<string>((resolve,reject)=>{import('node:child_process').then(({execFile})=>execFile(ffmpeg!,['-hide_banner','-i',output,'-f','null','-'],(error,_stdout,stderr)=>error?reject(error):resolve(stderr)));});
  expect(info).toMatch(/1920x1080/);expect(info).toMatch(/30 fps/);expect(info).toMatch(/frame=\s*30\b/);
  expect(await readdir(dir)).toEqual(['scene.mp4']);
 },30000);
 it.skipIf(!ffmpeg)('cancels partial output without overwriting a destination',async()=>{
  const dir=await temp(),output=path.join(dir,'cancelled.mp4'),id=await openSceneVideo(output,{height:720,fps:30,durationSec:1},ffmpeg);
  await appendSceneVideoFrame(id,0,png(1280,720).toString('base64'));
  await expect(finishSceneVideo(id)).rejects.toThrow('SCENE_VIDEO_INCOMPLETE');
  await cancelSceneVideo(id);expect(await readdir(dir)).toEqual([]);
 },15000);
});
