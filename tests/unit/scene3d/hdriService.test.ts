import {afterEach,describe,expect,it,vi} from 'vitest';
import {HDRLoader} from 'three/examples/jsm/loaders/HDRLoader.js';
import {HalfFloatType} from 'three';
import {HdriService} from '@/process/scene3d/hdriService';
import {getHdriFile,getHdriProfile,HDRI_CATALOG} from '@/common/scene3d/hdriCatalog';
import {systemEgressAuthority} from '@/process/services/security/systemEgressAuthority';
import {stopSceneAssetServer} from '@/process/scene3d/sceneAssetServer';
afterEach(async()=>{await stopSceneAssetServer();});
const req=(n:number)=>'hdri-test-request-'+n;
describe('verified HDRI lifecycle',()=>{
 it('allows only exact pinned source URLs and supported environments',()=>{
  expect(getHdriProfile('forest')).toBe('forest');expect(getHdriProfile('space')).toBeNull();
  expect(getHdriFile('__proto__','1k')).toBeNull();expect(getHdriFile('studio','8k')).toBeNull();
  const url=getHdriFile('studio','1k')!.url;
  for(const destination of [url+'?x=1','https://example.com/hdr','http://127.0.0.1/hdr'])expect(systemEgressAuthority.authorize({egressClass:'reviewed-scene-hdri',destination}).decision).toBe('deny');
  expect(systemEgressAuthority.authorize({egressClass:'reviewed-scene-hdri',destination:url}).decision).toBe('allow');
 });
 it('rejects corrupted or incomplete downloads and releases their reservation',async()=>{
  const f=getHdriFile('studio','1k')!;
  for(const data of [new Uint8Array(1),new Uint8Array(f.bytes)]){
   const service=new HdriService(vi.fn(async()=>new Response(data)) as typeof fetch);
   expect(await service.resolve(req(1),'studio','1k')).toBeNull();
   expect(service.stats()).toEqual({requests:0,files:0,bytes:0});
  }
 });
 it('cancels the in-flight network transfer only when the last viewer closes',async()=>{
  let aborted=false;
  const fetcher=vi.fn((_url:unknown,options?:RequestInit)=>new Promise<Response>((_resolve,reject)=>{
   options?.signal?.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'));},{once:true});
  }));
  const service=new HdriService(fetcher as typeof fetch);
  const a=service.resolve(req(1),'studio','1k'),b=service.resolve(req(2),'studio','1k');
  expect(fetcher).toHaveBeenCalledTimes(1);expect(service.stats().requests).toBe(2);
  service.release(req(1));expect(aborted).toBe(false);
  service.release(req(2));expect(aborted).toBe(true);
  expect(await a).toBeNull();expect(await b).toBeNull();expect(service.stats().files).toBe(0);
 });
 it.skipIf(process.env.TOMNY_TEST_LIVE_SCENE!=='1')('downloads and decodes all eight real HDRIs, shares bytes, revokes URLs and reloads',async()=>{
  const fetcher=vi.fn(fetch);const service=new HdriService(fetcher as typeof fetch);
  let n=0;
  for(const profile of Object.keys(HDRI_CATALOG)){
   for(const resolution of ['1k','2k'] as const){
    const f=getHdriFile(profile,resolution)!;const a=req(++n),b=req(++n);
    const [one,two]=await Promise.all([service.resolve(a,profile,resolution),service.resolve(b,profile,resolution)]);
    expect(one).not.toBeNull();expect(two).not.toBeNull();expect(service.stats().files).toBe(1);
    expect(service.progress(a)).toEqual({phase:'ready',loaded:f.bytes,total:f.bytes});
    const response=await fetch(one!.url);expect(response.headers.get('content-type')).toBe('image/vnd.radiance');
    const raw=await response.arrayBuffer();
    const decoded=new HDRLoader().setDataType(HalfFloatType).parse(raw);
    expect(decoded.width).toBe(f.width);expect(decoded.height).toBe(f.height);
    expect(decoded.data.byteLength).toBe(f.width*f.height*8);
    console.log('HDRI_LIVE',profile,resolution,raw.byteLength,decoded.data.byteLength);
    service.release(a);expect((await fetch(one!.url)).status).toBe(404);expect((await fetch(two!.url,{method:'HEAD'})).status).toBe(200);
    service.release(b);expect((await fetch(two!.url)).status).toBe(404);expect(service.stats()).toEqual({requests:0,files:0,bytes:0});
   }
  }
  expect(fetcher).toHaveBeenCalledTimes(8);
  const reopened=await service.resolve(req(++n),'studio','1k');expect(reopened).not.toBeNull();expect(fetcher).toHaveBeenCalledTimes(9);service.release(req(n));
 },90000);
});
