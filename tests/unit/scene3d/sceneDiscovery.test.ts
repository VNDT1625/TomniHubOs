import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {SceneDiscoveryService,parseSceneDiscovery,prepareDiscoveredScene} from '@/process/scene3d/sceneDiscovery';
import {NASA_SCENE_REVISION,SCENE_DISCOVERY_SOURCES} from '@/common/scene3d/discoverySources';
import {systemEgressAuthority} from '@/process/services/security/systemEgressAuthority';
import {parseScene3DSpec} from '@/common/scene3d/sceneSpec';
const roots:string[]=[];
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})));});
const temp=async()=>{const root=await mkdtemp(path.join(tmpdir(),'tomny-discovery-'));roots.push(root);return root;};
const fixtures={
 NASA:{sha:NASA_SCENE_REVISION,truncated:false,tree:[{type:'blob',path:'3D Models/Saturn V/Saturn V.glb',size:927212},{type:'blob',path:'3D Models/Hubble/Hubble.glb',size:12345},{type:'blob',path:'3D Models/Bad/Bad.png',size:10}]},
 Khronos:[{name:'Avocado',label:'Avocado',tags:['core'],variants:{'glTF-Binary':'Avocado.glb'}},{name:'WaterBottle',label:'Water Bottle',variants:{'glTF-Binary':'WaterBottle.glb'}},{name:'ExternalOnly',variants:{glTF:'model.gltf'}}],
 'Poly Haven':{ArmChair_01:{name:'Barber Chair',type:2,categories:['furniture'],tags:['chair'],description:'Vintage barber chair'},broken:{name:'Not a model',type:1}}
};
const mockFetcher=()=>vi.fn(async (input:unknown)=>{
 const provider=Object.entries(SCENE_DISCOVERY_SOURCES).find(([,url])=>url===input)?.[0] as keyof typeof fixtures;
 if(!provider)throw new Error('unexpected network');
 return new Response(JSON.stringify(fixtures[provider]),{headers:{'content-type':'application/json'}});
});
describe('scene metadata and reviewed render handoff',()=>{
 it('synchronizes only metadata once, searches Vietnamese terms, and persists across restart',async()=>{
  const root=await temp();const fetcher=mockFetcher();const service=new SceneDiscoveryService(root,fetcher as typeof fetch);
  const results=await service.search('tên lửa');
  expect(results.sources.map(s=>s.count)).toEqual([2,2,1]);
  expect(results.results[0]).toMatchObject({name:'Saturn V',assetId:'space.saturnv',availability:'ready'});
  expect(await readdir(root)).toHaveLength(3);
  const chair=await service.search('barber chair');
  expect(chair.results[0]).toMatchObject({provider:'Poly Haven',availability:'check-on-load'});
  expect(chair.results[0].assetId).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(3);
  const offline=vi.fn(async()=>{throw new Error('offline')});
  const reopened=new SceneDiscoveryService(root,offline as typeof fetch);
  expect((await reopened.search('kính viễn vọng')).results[0].name).toBe('Hubble');
  expect(offline).not.toHaveBeenCalled();
  const states=await reopened.sync(true);
  expect(states.every(s=>s.state==='stale')).toBe(true);
  expect((await reopened.info('khronos:WaterBottle'))?.name).toBe('Water Bottle');
 });
  it('searches a composition against one metadata sync and emits IDs only for unique exact matches',async()=>{
   const root=await temp(),fetcher=mockFetcher(),service=new SceneDiscoveryService(root,fetcher as typeof fetch);
   const sync=vi.spyOn(service,'sync');
   const batch=await service.searchMany(['Saturn V','Water Bottle']);
   expect(sync).toHaveBeenCalledTimes(1);
   expect(fetcher).toHaveBeenCalledTimes(3);
   expect(batch.selectedIds).toEqual(['tomny:space.saturnv','khronos:WaterBottle']);
   expect(batch.groups).toHaveLength(2);
   const uncertain=await service.searchMany(['Saturn V','rocket']);
   expect(uncertain.selectedIds).toBeUndefined();
   expect(uncertain.groups[1].selection).toBe('choose');
   expect(fetcher).toHaveBeenCalledTimes(3);
 });
 it('denies arbitrary URLs, truncated catalogs and unreviewed model load',()=>{
  expect(systemEgressAuthority.authorize({egressClass:'scene-model-metadata',destination:'https://api.polyhaven.com/assets?t=models&foo=bar'}).decision).toBe('deny');
  expect(systemEgressAuthority.authorize({egressClass:'scene-model-metadata',destination:SCENE_DISCOVERY_SOURCES.NASA}).decision).toBe('allow');
  expect(()=>parseSceneDiscovery('NASA',{...fixtures.NASA,truncated:true})).toThrow();
  expect(prepareDiscoveredScene('polyhaven:ArmChair_01').status).toBe('review-required');
  const ready=prepareDiscoveredScene('tomny:space.saturnv');
  expect(ready.status).toBe('prepared');
  expect(parseScene3DSpec(ready.block)?.assets[0].asset).toBe('space.saturnv');
 });
 it.skipIf(process.env.TOMNY_TEST_LIVE_SCENE!=='1')('synchronizes all three real public metadata sources and prepares a verified model',async()=>{
  const root=await temp();const service=new SceneDiscoveryService(root);
  const result=await service.search('tên lửa');
  console.log('LIVE_SCENE_DISCOVERY',JSON.stringify(result.sources));
  expect(result.sources.every(source=>source.state==='fresh'&&source.count>0)).toBe(true);
  expect(result.results.some(model=>model.assetId==='space.saturnv')).toBe(true);
  expect((await service.search('arm chair',{provider:'Poly Haven'})).results.length).toBeGreaterThan(0);
 },30000);
});
