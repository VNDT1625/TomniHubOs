import {afterEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {downloadRemoteSceneAsset} from '@/process/scene3d/remoteSceneAsset';
import {DynamicSceneModels} from '@/process/scene3d/dynamicSceneModels';
import {fetchBoundedScenePackArchive} from '@/process/scene3d/sceneAssetPack';
import {SceneAssetCache} from '@/process/scene3d/sceneAssetCache';
import {DEV_SCENE_CATALOG,findSceneAsset} from '@/common/scene3d/catalog';
import {KHRONOS_SCENE_REVISION} from '@/common/scene3d/discoverySources';
import {DYNAMIC_SCENE_PACK,DYNAMIC_SCENE_VERSION} from '@/common/scene3d/dynamicSources';
const roots:string[]=[];
async function temp(){const dir=await mkdtemp(path.join(tmpdir(),'tomny-cancel-'));roots.push(dir);return dir;}
afterEach(async()=>{await Promise.all(roots.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));});
function stalled(){
 let requests:AbortSignal[]=[];let cancellations=0;
 const fetcher=vi.fn(async(_url:unknown,options?:RequestInit)=>{
  requests.push(options!.signal!);
  return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2,3]));},cancel(){cancellations++;}}));
 });
 return {fetcher:fetcher as typeof fetch,requests,cancelled:()=>cancellations};
}
describe('scene immediate cancellation',()=>{
 it('cancels shared remote download only after the last consumer releases, without waiting for EOF',async()=>{
  const cache=new SceneAssetCache(await temp()),entry=findSceneAsset(DEV_SCENE_CATALOG,'space.saturnv')!;
  const retain=()=>cache.retain({pack:entry.pack,version:entry.version,assetId:entry.id});
  const dropA=retain(),dropB=retain(),a=new AbortController(),b=new AbortController(),net=stalled();
  const p1=downloadRemoteSceneAsset(entry,cache,()=>{},net.fetcher,a.signal);
  const p2=downloadRemoteSceneAsset(entry,cache,()=>{},net.fetcher,b.signal);
  const first=expect(p1).rejects.toMatchObject({name:'AbortError'}),second=expect(p2).rejects.toMatchObject({name:'AbortError'});
  await vi.waitFor(()=>expect(net.requests).toHaveLength(1));
  a.abort();await first;await dropA();expect(net.requests[0].aborted).toBe(false);expect(net.cancelled()).toBe(0);
  b.abort();expect(net.requests[0].aborted).toBe(true);await second;await dropB();
  expect(net.cancelled()).toBe(1);expect((await cache.stats()).entryCount).toBe(0);
  const c=new AbortController(),dropC=retain();const next=downloadRemoteSceneAsset(entry,cache,()=>{},net.fetcher,c.signal);
  const reopened=expect(next).rejects.toMatchObject({name:'AbortError'});await vi.waitFor(()=>expect(net.requests).toHaveLength(2));
  c.abort();await reopened;await dropC();expect(net.cancelled()).toBe(2);
 },5000);
 it('cancels dynamic model streams and does not leave a cached GLB',async()=>{
  const root=await temp(),net=stalled();
  const base='https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/'+KHRONOS_SCENE_REVISION+'/Models/Avocado/';
  const registry=new DynamicSceneModels(path.join(root,'recipes'),(async(url,opts)=>String(url)===base+'metadata.json'?new Response(JSON.stringify({legal:[{license:'CC0-1.0',spdx:'CC0-1.0',owner:'Public',artist:'Microsoft'}]})):net.fetcher(url,opts)) as typeof fetch);
  const admitted=await registry.admit({id:'khronos:Avocado',name:'Avocado',provider:'Khronos',modelFile:'Avocado.glb'});
  const cache=new SceneAssetCache(path.join(root,'cache')),drop=cache.retain({pack:DYNAMIC_SCENE_PACK,version:DYNAMIC_SCENE_VERSION,assetId:admitted.id});
  const c=new AbortController(),p=registry.resolve(admitted.id,cache,()=>{},c.signal);
  const rejected=expect(p).rejects.toMatchObject({name:'AbortError'});
  await vi.waitFor(()=>expect(net.requests).toHaveLength(1));c.abort();expect(net.requests[0].aborted).toBe(true);
  await rejected;await drop();expect(net.cancelled()).toBe(1);expect((await cache.stats()).entryCount).toBe(0);
 },5000);
 it('stops a signed pack body stream after headers',async()=>{
  const net=stalled(),c=new AbortController(),p=fetchBoundedScenePackArchive('https://example.com/models.zip',{fetchImpl:net.fetcher,signal:c.signal});
  const rejected=expect(p).rejects.toThrow();await vi.waitFor(()=>expect(net.requests).toHaveLength(1));
  c.abort();expect(net.requests[0].aborted).toBe(true);await rejected;expect(net.cancelled()).toBe(1);
 },5000);
});
