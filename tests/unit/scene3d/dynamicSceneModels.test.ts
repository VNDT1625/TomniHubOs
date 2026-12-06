import {existsSync,readFileSync} from 'node:fs';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {DynamicSceneModels,validateDynamicGeometry} from '@/process/scene3d/dynamicSceneModels';
import {SceneDiscoveryService} from '@/process/scene3d/sceneDiscovery';
import {measureSceneGeometry} from '@/process/scene3d/sceneModelGeometry';
import {SceneAssetCache} from '@/process/scene3d/sceneAssetCache';
import {DYNAMIC_SCENE_PACK,DYNAMIC_SCENE_VERSION,isDynamicProviderUrl,isDynamicSceneAssetId} from '@/common/scene3d/dynamicSources';
import {parseScene3DSpec} from '@/common/scene3d/sceneSpec';
import {SCENE_DISCOVERY_SOURCES,KHRONOS_SCENE_REVISION} from '@/common/scene3d/discoverySources';
import {resolveSceneAssets} from '@/process/scene3d/sceneAssetService';
const roots:string[]=[];
const temp=async()=>{const root=await mkdtemp(path.join(tmpdir(),'tomny-dynamic-model-'));roots.push(root);return root;};
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})));});
const lease=(cache:SceneAssetCache,id:string)=>cache.retain({pack:DYNAMIC_SCENE_PACK,version:DYNAMIC_SCENE_VERSION,assetId:id});
const candidate={id:'khronos:Avocado',name:'Avocado',provider:'Khronos' as const,modelFile:'Avocado.glb'};
const base='https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/'+KHRONOS_SCENE_REVISION+'/Models/Avocado/';
const rights={legal:[{license:'CC0-1.0',spdx:'CC0-1.0',owner:'Public',artist:'Microsoft'}]};
const hash=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
describe('automatic on-demand model admission',()=>{
 it('limits network to exact provider path classes and rejects invented asset IDs',async()=>{
  for(const url of ['https://evil.example/asset.glb','https://api.polyhaven.com/files/ArmChair_01?redirect=evil','https://dl.polyhaven.org/file/ph-assets/Models/gltf/2k/ArmChair_01/%2Fetc','https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Avocado/metadata.json','https://dl.polyhaven.org:8080/file/ph-assets/Models/gltf/2k/ArmChair_01/model.gltf'])expect(isDynamicProviderUrl(url)).toBe(false);
  expect(isDynamicProviderUrl(base+'metadata.json')).toBe(true);
  const cache=new SceneAssetCache(await temp());const registry=new DynamicSceneModels(await temp(),vi.fn() as typeof fetch);
  const unknown='remote.a'+'a'.repeat(48);
  await expect(registry.resolve(unknown,cache)).rejects.toThrow();
  expect(await resolveSceneAssets([unknown])).toEqual([]);
 });
 it('rejects NC, missing author and mixed unsupported licenses before model download',async()=>{
  for(const legal of [[{license:'CC-BY-NC-4.0',spdx:'CC-BY-NC-4.0',owner:'Someone',artist:'Someone'}],[{license:'CC0-1.0',spdx:'CC0-1.0',owner:'Public'}],[...rights.legal,{license:'Other',owner:'Someone',artist:'Someone'}]]){
   const fetcher=vi.fn(async()=>new Response(JSON.stringify({legal})));
   const registry=new DynamicSceneModels(await temp(),fetcher as typeof fetch);
   await expect(registry.admit(candidate)).rejects.toThrow();
   expect(fetcher).toHaveBeenCalledTimes(1);
  }
 });
 it.skipIf(!existsSync('.tmp/khronos-avocado.glb'))('pins verified bytes, shares two consumers, deletes geometry and reloads the same version after restart',async()=>{
  const bytes=readFileSync('.tmp/khronos-avocado.glb');
  const root=await temp();
  const fetcher=vi.fn(async(url:unknown)=>url===base+'metadata.json'?new Response(JSON.stringify(rights)):new Response(bytes));
  const registry=new DynamicSceneModels(path.join(root,'recipes'),fetcher as typeof fetch);
  const cache=new SceneAssetCache(path.join(root,'cache'));
  const admitted=await registry.admit(candidate);
  expect(isDynamicSceneAssetId(admitted.id)).toBe(true);
  expect(fetcher).toHaveBeenCalledTimes(1); // metadata only before scene
  const first=lease(cache,admitted.id),second=lease(cache,admitted.id);
  const progress:string[]=[];
  const [a,b]=await Promise.all([registry.resolve(admitted.id,cache,(_id,_loaded,_total,phase)=>progress.push(phase)),registry.resolve(admitted.id,cache)]);
  expect(a.sha256).toBe(hash(bytes));expect(a.filePath).toBe(b.filePath);expect(fetcher).toHaveBeenCalledTimes(2);
  expect(progress).toContain('verify');expect(progress.at(-1)).toBe('ready');
  await first();expect(existsSync(a.filePath)).toBe(true);
  await second();expect(existsSync(a.filePath)).toBe(false);
  const reopened=new DynamicSceneModels(path.join(root,'recipes'),fetcher as typeof fetch);
  const close=lease(cache,admitted.id);const again=await reopened.resolve(admitted.id,cache);
  expect(again.sha256).toBe(a.sha256);expect(fetcher).toHaveBeenCalledTimes(3);await close();expect(existsSync(again.filePath)).toBe(false);
  expect(await readdir(path.join(root,'recipes'))).toHaveLength(2);
 });
   it.skipIf(process.env.TOMNY_TEST_NASA_LAUNCHER!=='1')('verifies both actual NASA Mobile Launcher assets and releases their geometry',async()=>{
   const root=await temp(),registry=new DynamicSceneModels(path.join(root,'recipes')),cache=new SceneAssetCache(path.join(root,'cache'));
   const candidates=[{name:'Mobile Launcher (assembled)',bytes:198480,blobSha:'89e8b63eab1ac75891961013fd6f2414ddc1807a'},{name:'Mobile Launcher (pad only)',bytes:149408,blobSha:'4f55be5aea927c978250d03aab419b3c08d77205'}];
   for(const candidate of candidates){
    const admitted=await registry.admit({...candidate,provider:'NASA',id:'nasa:3D Models/Mobile Launcher/'+candidate.name+'.glb'});
    const release=lease(cache,admitted.id);
    try{
     const model=await registry.resolve(admitted.id,cache);
     const bounds=measureSceneGeometry(readFileSync(model.filePath),model.reference.fitHeight);
     console.log('NASA_LAUNCHER_VERIFIED',candidate.name,model.triangles,model.bytes,JSON.stringify(bounds.normalizedBounds));
     expect(bounds.normalizedBounds.min[1]).toBeCloseTo(0);
     expect(bounds.normalizedBounds.size[1]).toBeCloseTo(model.reference.fitHeight);
     expect(model.triangles).toBeGreaterThan(0);
     expect(existsSync(model.filePath)).toBe(true);
    }finally{await release();}
   }
   expect((await cache.stats()).entryCount).toBe(0);
  },90000);
  it.skipIf(process.env.TOMNY_TEST_LIVE_SCENE!=='1')('searches live catalogs and automatically prepares/downloads previously unlisted models',async()=>{
  const root=await temp();const discovery=new SceneDiscoveryService(path.join(root,'index'));
  const registry=new DynamicSceneModels(path.join(root,'recipes'));
  const cache=new SceneAssetCache(path.join(root,'cache'));
  await discovery.sync();
  const ids=['polyhaven:food_apple_01','polyhaven:WoodenTable_01','polyhaven:BarberShopChair_01','khronos:WaterBottle','khronos:BarramundiFish','khronos:Lantern','nasa:3D Models/International Space Station (ISS) (A)/International Space Station (ISS) (A).glb'];
  const evidence=await Promise.all(ids.map(async discoveryId=>{
   let release:(()=>Promise<void>)|undefined;
   try{
    const prepared=await discovery.prepare(discoveryId,registry);
    if(prepared.status!=='prepared'||!prepared.block)throw new Error(prepared.note);
    const parsed=parseScene3DSpec(prepared.block);expect(parsed).not.toBeNull();
    const id=parsed!.assets[0].asset;expect(isDynamicSceneAssetId(id)).toBe(true);
    release=lease(cache,id);
    const model=await registry.resolve(id,cache);
    expect(model.triangles).toBeGreaterThan(0);
    expect(existsSync(model.filePath)).toBe(true);
    await release();release=undefined;expect(existsSync(model.filePath)).toBe(false);
    const close=lease(cache,id);release=close;
    const reopened=await registry.resolve(id,cache);
    expect(reopened.sha256).toBe(model.sha256);
    return {discoveryId,status:'ready',triangles:model.triangles,bytes:model.bytes};
   }catch(error){return {discoveryId,status:'unavailable',reason:error instanceof Error?error.message:String(error)};}
   finally{await release?.();}
  }));
  console.log('DYNAMIC_SCENE_LIVE',JSON.stringify(evidence));
  expect(evidence.filter(x=>x.status==='ready').length).toBeGreaterThanOrEqual(6);
  expect(evidence.find(x=>x.discoveryId.includes('International Space Station'))?.status).toBe('ready');
  expect((await cache.stats()).entryCount).toBe(0);
 },120000);
});
