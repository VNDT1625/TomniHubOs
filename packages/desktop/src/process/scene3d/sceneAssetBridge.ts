/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';

import { publishSceneAssets, revokeSceneAssets, startSceneAssetServer } from './sceneAssetServer';
import { DEV_SCENE_CATALOG, findSceneAsset } from '@/common/scene3d/catalog';
import { findSceneRemoteSource } from '@/common/scene3d/remoteSources';
import {isDynamicSceneAssetId} from '@/common/scene3d/dynamicSources';
import {getDynamicSceneModels} from './dynamicSceneModels';
import {sceneHdriService} from './hdriService';
import type { SceneAssetDownloadProgress, SceneAssetResolveResult } from '@/common/adapter/ipcBridge';
import { getDefaultSceneAssetCache, type ResolvedSceneAsset } from './sceneAssetService';
import { getSceneAssetStatus, prefetchSceneAssets, resolveSceneAssets } from './sceneAssetService';

type Lease={
 closed:boolean;
 controller:AbortController;
 cleanup?:Promise<void>;
 urls:Record<string,string>;
 done:Promise<SceneAssetResolveResult>;
 release:()=>Promise<void>;
 progress:SceneAssetDownloadProgress;
};
const leases=new Map<string,Lease>();
const validRequest=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9_-]{16,80}$/u.test(id);
const empty=():SceneAssetResolveResult=>({assets:[]});
export async function releaseSceneRequest(requestId:unknown):Promise<void>{
 if(!validRequest(requestId))return;
 const lease=leases.get(requestId);
 if(!lease)return;
 if(lease.cleanup)return lease.cleanup;
 lease.closed=true;
 revokeSceneAssets(lease.urls);
 lease.controller.abort();
 lease.cleanup=(async()=>{
  try{await lease.done.catch(()=>empty());await lease.release();}finally{if(leases.get(requestId)===lease)leases.delete(requestId);}
 })();
 return lease.cleanup;
}
export function getSceneRequestProgress(requestId:unknown):SceneAssetDownloadProgress|null{
 return validRequest(requestId)?leases.get(requestId)?.progress??null:null;
}
/** All concurrent viewers retain the same files. Close while loading is safe:
 * the last consumer cancels the transfer before final cache cleanup. */
export async function resolveSceneRequest(requestId:string,rawIds:unknown):Promise<SceneAssetResolveResult>{
 if(!validRequest(requestId)||leases.has(requestId)||leases.size>=64||!Array.isArray(rawIds)||rawIds.length<1||rawIds.length>24||!rawIds.every(id=>typeof id==='string'))return empty();
 const ids=[...new Set(rawIds as string[])];
 if(ids.filter(isDynamicSceneAssetId).length>6)return {assets:[],error:'Một cảnh hỗ trợ tối đa 6 mô hình trực tuyến mới.'};
 const entries=ids.map(id=>findSceneAsset(DEV_SCENE_CATALOG,id));
 if(entries.some(entry=>!entry))return empty();
 const cache=getDefaultSceneAssetCache();
 const releases=entries.map(entry=>cache.retain({pack:entry!.pack,version:entry!.version,assetId:entry!.id,lodLevel:0}));
 const metrics=new Map<string,{loaded:number;total:number|null;phase:string}>();
 for(const entry of entries){
  const source=findSceneRemoteSource(entry!.id,entry!.version);
  metrics.set(entry!.id,{loaded:0,total:source?.bytes??null,phase:'loading'});
 }
 const lease:Lease={closed:false,controller:new AbortController(),urls:{},done:Promise.resolve(empty()),release:async()=>{await Promise.all(releases.map(release=>release()));},progress:{phase:'loading',loaded:0,total:null,completed:0,count:ids.length}};
 const update=(id:string,loaded:number,total:number|null,phase:string)=>{
  metrics.set(id,{loaded,total,phase});
  const values=[...metrics.values()];
  lease.progress={phase:values.every(v=>v.phase==='ready')?'ready':values.some(v=>v.phase==='download')?'download':values.some(v=>v.phase==='verify')?'verify':'loading',loaded:values.reduce((sum,v)=>sum+v.loaded,0),total:values.every(v=>v.total!==null)?values.reduce((sum,v)=>sum+(v.total??0),0):null,completed:values.filter(v=>v.phase==='ready').length,count:ids.length};
 };
 leases.set(requestId,lease);
 lease.done=(async()=>{
  try{
   await startSceneAssetServer();
    lease.controller.signal.throwIfAborted();
    const settled=await Promise.allSettled(ids.map(async id=>{
    if(isDynamicSceneAssetId(id))return getDynamicSceneModels().resolve(id,cache,update,lease.controller.signal);
     const result=await resolveSceneAssets([id],DEV_SCENE_CATALOG,undefined,{cache,transient:true,onProgress:update,signal:lease.controller.signal});
    if(result.length!==1)throw new Error('Scene asset unavailable');
    const bytes=metrics.get(id)?.total??result[0].bytes;
    update(id,bytes,bytes,'ready');return result[0];
   }));
   if(lease.closed||settled.some(result=>result.status==='rejected')){
     lease.progress={...lease.progress,phase:'error'};
     const rejected=settled.find(result=>result.status==='rejected');
     const reason=rejected?.status==='rejected'&&rejected.reason instanceof Error?rejected.reason.message:'';
     return {assets:[],error:/^(?:Mô hình|Nguồn|Không|Thiếu|Giấy phép|Phiên bản|Nội dung|Dung lượng|Cấu trúc|Buffer|Accessor|Node|Mesh|Primitive|Index|Texture|Scene root|Cây mô hình|Thuộc tính|Gói mô hình|Định dạng|Dữ liệu)/u.test(reason)?reason.slice(0,240):'Không thể tải mô hình đạt yêu cầu.'};
    }
    const assets=settled.map(result=>(result as PromiseFulfilledResult<ResolvedSceneAsset>).value);
    if(ids.some(isDynamicSceneAssetId)&&(assets.reduce((sum,a)=>sum+a.bytes,0)>64*1024*1024||assets.reduce((sum,a)=>sum+a.triangles,0)>600000))return {assets:[],error:'Cảnh vượt ngân sách dung lượng hoặc hình học.'};
   lease.urls=publishSceneAssets(assets);
   if(Object.keys(lease.urls).length!==ids.length)throw new Error('Scene publication failed');
   return {assets:assets.map(asset=>({id:asset.id,url:lease.urls[asset.id],bytes:asset.bytes,triangles:asset.triangles,...(asset.reference?{reference:asset.reference}:{})}))};
  }catch{lease.progress={...lease.progress,phase:'error'};return empty();}
 })();
 const result=await lease.done;
 if(!result.assets.length){await releaseSceneRequest(requestId);}
 return result;
}
/**
 * Registers the scene asset channels. The renderer supplies catalog ids only;
 * Main resolves, verifies, caches, and publishes opaque loopback URLs.
 */
export const initSceneAssetBridge = (): void => {
  ipcBridge.sceneAsset.hdriResolve.provider(async params=>sceneHdriService.resolve(params?.requestId,params?.profile,params?.resolution));
  ipcBridge.sceneAsset.hdriProgress.provider(async params=>sceneHdriService.progress(params?.requestId));
  ipcBridge.sceneAsset.hdriRelease.provider(async params=>sceneHdriService.release(params?.requestId));
    ipcBridge.sceneAsset.resolve.provider(async (params) => {
    if(params?.requestId!==undefined)return resolveSceneRequest(params.requestId,params.assetIds);
    await startSceneAssetServer();
    const resolved = await resolveSceneAssets(params?.assetIds);
    const urls = publishSceneAssets(resolved);
    return {
      assets: resolved
        .map((asset) => {
          const url = urls[asset.id];
          return url ? { id: asset.id, url, bytes: asset.bytes, triangles: asset.triangles } : null;
        })
        .filter((asset): asset is NonNullable<typeof asset> => asset !== null),
    };
  });

    ipcBridge.sceneAsset.progress.provider(async params=>getSceneRequestProgress(params?.requestId));
  ipcBridge.sceneAsset.release.provider(async params=>releaseSceneRequest(params?.requestId));
  ipcBridge.sceneAsset.status.provider(async () => getSceneAssetStatus());

  ipcBridge.sceneAsset.prefetch.provider(async (params) => ({
    prefetched: await prefetchSceneAssets(params?.assetIds),
  }));
};