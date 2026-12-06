import {existsSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {validateGlbSafety} from '@/process/scene3d/glbSafety';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {DEV_SCENE_CATALOG,findSceneAsset} from '@/common/scene3d/catalog';
import {SCENE_REMOTE_SOURCES} from '@/common/scene3d/remoteSources';
import {SceneAssetCache} from '@/process/scene3d/sceneAssetCache';
import {resolveSceneAssets} from '@/process/scene3d/sceneAssetService';
import {downloadRemoteSceneAsset,prepareRemoteGlb,prepareRemoteGltf} from '@/process/scene3d/remoteSceneAsset';
import {systemEgressAuthority} from '@/process/services/security/systemEgressAuthority';
const dirs:string[]=[];
afterEach(async()=>{await Promise.all(dirs.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));});
const temp=async()=>{const dir=await mkdtemp(path.join(tmpdir(),'tomny-scene-download-'));dirs.push(dir);return dir;};
const fixtures=[['space.saturnv','.tmp/nasa-saturn-original.glb'],['food.avocado','.tmp/khronos-avocado.glb']] as const;
describe('reviewed remote scene sources',()=>{
 const chairFiles=['poly-chair.gltf','poly-chair.bin','poly-chair-diff.jpg','poly-chair-arm.jpg','poly-chair-normal.jpg'];
 it.skipIf(!chairFiles.every(file=>existsSync('.tmp/'+file)))('packs the reviewed Poly Haven dependencies without reducing geometry or texture quality',()=>{
   const source=SCENE_REMOTE_SOURCES['furniture.armchair'];
   const parts=new Map(source.parts.map((part,i)=>[part.name,readFileSync('.tmp/'+chairFiles[i])] as const));
   const model=prepareRemoteGltf(source,parts);
   expect(createHash('sha256').update(model).digest('hex')).toBe('64f5479b7ec6a95b0307b8013073f6907e8798520c3ffaafe129dd5aadd10968');
   expect(model.length).toBe(2804352);
   expect(validateGlbSafety(model).ok).toBe(true);
   const json=JSON.parse(model.subarray(20,20+model.readUInt32LE(12)).toString());
   expect(json.accessors[3].count/3).toBe(5626);
   expect(json.images.every((image:{uri?:string;bufferView?:number})=>!image.uri&&Number.isInteger(image.bufferView))).toBe(true);
   expect(()=>prepareRemoteGltf(source,new Map())).toThrow();
 });
 it.skipIf(process.env.TOMNY_TEST_LIVE_SCENE!=='1')('fetches all three approved upstream assets over real HTTPS, releases and downloads again',async()=>{
  const root=await temp();const cache=new SceneAssetCache(root);
  for(const id of ['space.saturnv','food.avocado','furniture.armchair']){
   const entry=findSceneAsset(DEV_SCENE_CATALOG,id)!;
   const request=()=>cache.retain({pack:entry.pack,version:entry.version,assetId:id});
   const release=request();const seen:number[]=[];
   const result=await resolveSceneAssets([id],DEV_SCENE_CATALOG,root,{cache,transient:true,onProgress:(_id,n)=>seen.push(n)});
   expect(result[0]?.id).toBe(id);expect(seen.at(-1)).toBe(SCENE_REMOTE_SOURCES[id as keyof typeof SCENE_REMOTE_SOURCES].bytes);
   expect(existsSync(result[0].filePath)).toBe(true);
   await release();expect(existsSync(result[0].filePath)).toBe(false);
   const close=request();const reopened=await resolveSceneAssets([id],DEV_SCENE_CATALOG,root,{cache,transient:true});
   expect(reopened[0].id).toBe(id);await close();
  }
  expect((await cache.stats()).entryCount).toBe(0);
 },120000);
 it('only authorizes exact pinned URLs',()=>{
  const url=SCENE_REMOTE_SOURCES['space.saturnv'].url;
  expect(systemEgressAuthority.authorize({egressClass:'reviewed-scene-model',destination:url}).decision).toBe('allow');
  for(const destination of [url+'?x=1','https://example.com/model.glb','https://api.github.com/repos/unknown/model','https://127.0.0.1/file'])expect(systemEgressAuthority.authorize({egressClass:'reviewed-scene-model',destination}).decision).toBe('deny');
 });
 it('rejects tampered upstream data before processing',()=>{
  expect(()=>prepareRemoteGlb(SCENE_REMOTE_SOURCES['space.saturnv'],Buffer.from('tampered'))).toThrow();
 });
 for(const [id,fixture] of fixtures){
  it.skipIf(!existsSync(fixture))('downloads verified '+id+' with exact bytes, shares leases, removes file, and re-downloads',async()=>{
   const entry=findSceneAsset(DEV_SCENE_CATALOG,id)!;
   const source=SCENE_REMOTE_SOURCES[id];
   const bytes=readFileSync(fixture);
   const root=await temp();const cache=new SceneAssetCache(root);
   const fetcher=vi.fn(async (url:unknown)=>{
    expect(url).toBe(source.url);
    return new Response(new ReadableStream({start(controller){const halfway=Math.floor(bytes.length/2);controller.enqueue(bytes.subarray(0,halfway));controller.enqueue(bytes.subarray(halfway));controller.close();}}));
   });
   const first=cache.retain({pack:entry.pack,version:entry.version,assetId:id});
   const second=cache.retain({pack:entry.pack,version:entry.version,assetId:id});
   const progress:number[]=[];
   const [a,b]=await Promise.all([
    downloadRemoteSceneAsset(entry,cache,n=>progress.push(n),fetcher as typeof fetch),
    downloadRemoteSceneAsset(entry,cache,()=>{},fetcher as typeof fetch)
   ]);
   expect(fetcher).toHaveBeenCalledTimes(1);
   expect(progress.at(-1)).toBe(source.bytes);
   expect(a.filePath).toBe(b.filePath);
   expect(existsSync(a.filePath)).toBe(true);
   await first();expect(existsSync(a.filePath)).toBe(true);
   await second();expect(existsSync(a.filePath)).toBe(false);
   expect((await cache.stats()).entryCount).toBe(0);
   const again=cache.retain({pack:entry.pack,version:entry.version,assetId:id});
   const phases:string[]=[];
   const reopened=await resolveSceneAssets([id],DEV_SCENE_CATALOG,root,{cache,transient:true,fetchImpl:fetcher as typeof fetch,onProgress:(_id,_bytes,_total,phase)=>phases.push(phase)});
   expect(fetcher).toHaveBeenCalledTimes(2);
   expect(reopened[0].id).toBe(id);expect(phases).toContain('download');expect(phases.at(-1)).toBe('ready');
   await again();expect(existsSync(reopened[0].filePath)).toBe(false);
  });
 }
});
