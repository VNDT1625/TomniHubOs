import {createHash} from 'node:crypto';
import {findSceneRemoteSource,type SceneRemoteSource} from '@/common/scene3d/remoteSources';
import {systemEgressAuthority} from '@/process/services/security/systemEgressAuthority';
import {validateGlbSafety} from './glbSafety';
import type {SceneAssetEntry} from '@/common/scene3d/catalog';
import type {SceneAssetCache,SceneCacheHit} from './sceneAssetCache';

const sha256=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
export function prepareRemoteGlb(source:SceneRemoteSource,raw:Buffer):Buffer{
  if(source.transform==='polyhaven-gltf-v1')throw new Error('Multipart model requires verified dependencies');
 if(raw.length!==source.bytes||sha256(raw)!==source.sha256)throw new Error('Remote model integrity mismatch');
 if(source.transform==='identity')return raw;
 // Only this previously reviewed NASA blob: standard PNG fallback and static scene.
 // Preserve mesh geometry, full textures and binary buffer; do not lower resolution.
 if(raw.readUInt32LE(0)!==0x46546c67||raw.readUInt32LE(4)!==2||raw.readUInt32LE(8)!==raw.length||raw.readUInt32LE(16)!==0x4e4f534a)throw new Error('Invalid model');
 const size=raw.readUInt32LE(12);
 const doc=JSON.parse(raw.subarray(20,20+size).toString('utf8'));
 if(doc.extensionsRequired?.includes('EXT_texture_webp'))throw new Error('No standard texture fallback');
 for(const texture of doc.textures??[]){
  if(texture.extensions?.EXT_texture_webp){
   if(doc.images?.[texture.source]?.mimeType!=='image/png')throw new Error('No PNG fallback');
   delete texture.extensions.EXT_texture_webp;
   if(!Object.keys(texture.extensions).length)delete texture.extensions;
  }
 }
 doc.extensionsUsed=(doc.extensionsUsed??[]).filter((name:string)=>name!=='EXT_texture_webp');
 delete doc.animations;
 const json=Buffer.from(JSON.stringify(doc),'utf8');
 const padded=Buffer.alloc(Math.ceil(json.length/4)*4,32);json.copy(padded);
 const tail=raw.subarray(20+size);
 const header=Buffer.alloc(20);
 header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(20+padded.length+tail.length,8);
 header.writeUInt32LE(padded.length,12);header.writeUInt32LE(0x4e4f534a,16);
 return Buffer.concat([header,padded,tail]);
}
/** Embed exactly the reviewed glTF dependencies; never follow URLs found in the model. */
export function prepareRemoteGltf(source:Extract<SceneRemoteSource,{transform:'polyhaven-gltf-v1'}>,parts:ReadonlyMap<string,Buffer>):Buffer{
 if(parts.size!==source.parts.length)throw new Error('Unexpected multipart model');
 for(const part of source.parts){const bytes=parts.get(part.name);if(!bytes||bytes.length!==part.bytes||sha256(bytes)!==part.sha256)throw new Error('Multipart model integrity mismatch');}
 const doc=JSON.parse(parts.get('model.gltf')!.toString('utf8'));
 if(doc.asset?.version!=='2.0'||doc.buffers?.length!==1||!Array.isArray(doc.bufferViews)||!Array.isArray(doc.images))throw new Error('Unsupported glTF model');
 const geometry=parts.get(doc.buffers[0].uri);
 if(!geometry||geometry.length!==doc.buffers[0].byteLength)throw new Error('Invalid embedded geometry');
 const chunks:Buffer[]=[geometry];let length=geometry.length;
 delete doc.buffers[0].uri;
 for(const image of doc.images){
  const bytes=parts.get(image.uri);
  if(!bytes||image.mimeType!=='image/jpeg'||image.bufferView!==undefined)throw new Error('Unsupported texture dependency');
  const padding=(4-length%4)%4;if(padding){chunks.push(Buffer.alloc(padding));length+=padding;}
  image.bufferView=doc.bufferViews.length;
  doc.bufferViews.push({buffer:0,byteLength:bytes.length,byteOffset:length});
  delete image.uri;chunks.push(bytes);length+=bytes.length;
 }
 doc.buffers[0].byteLength=length;
 const json=Buffer.from(JSON.stringify(doc),'utf8');
 const padded=Buffer.alloc(Math.ceil(json.length/4)*4,32);json.copy(padded);
 const bin=Buffer.concat([...chunks,Buffer.alloc((4-length%4)%4)]);
 const header=Buffer.alloc(20);header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(28+padded.length+bin.length,8);header.writeUInt32LE(padded.length,12);header.writeUInt32LE(0x4e4f534a,16);
 const binHeader=Buffer.alloc(8);binHeader.writeUInt32LE(bin.length,0);binHeader.writeUInt32LE(0x004e4942,4);
 return Buffer.concat([header,padded,binHeader,bin]);
}
import {joinSceneTransfer,type SceneTransfer} from './sceneTransfer';
type Pending=SceneTransfer<SceneCacheHit>&{loaded:number;listeners:Set<(bytes:number)=>void>};
const pendingByCache=new WeakMap<SceneAssetCache,Map<string,Pending>>();
export async function downloadRemoteSceneAsset(entry:SceneAssetEntry,cache:SceneAssetCache,progress:(bytes:number)=>void=()=>{},fetchImpl:typeof fetch=fetch,signal?:AbortSignal):Promise<SceneCacheHit>{
 signal?.throwIfAborted();
 const source=findSceneRemoteSource(entry.id,entry.version);
 if(!source)throw new Error('Unknown remote model');
 const key=entry.id+'@'+entry.version;
 let pending=pendingByCache.get(cache);
 if(!pending){pending=new Map();pendingByCache.set(cache,pending);}
 const existing=pending.get(key);
 if(existing&&!existing.controller.signal.aborted){
  const listener=(n:number)=>progress(n);existing.listeners.add(listener);progress(existing.loaded);
  try{return await joinSceneTransfer(existing,signal);}finally{existing.listeners.delete(listener);}
 }
 const state:Pending={controller:new AbortController(),consumers:0,promise:null as unknown as Promise<SceneCacheHit>,loaded:0,listeners:new Set([progress])};
 pending.set(key,state);
 state.promise=(async()=>{
     const controller=state.controller;const timeout=setTimeout(()=>controller.abort(),60000);
  try{
      const fetchPart=async(url:string,expected:number)=>{
     controller.signal.throwIfAborted();
    if(systemEgressAuthority.authorize({egressClass:'reviewed-scene-model',destination:url}).decision!=='allow')throw new Error('Scene source blocked');
    const response=await fetchImpl(url,{redirect:'error',headers:{Accept:'application/octet-stream','User-Agent':'Tomny-SceneAssets/1.0'},signal:controller.signal});
    if(!response.ok||!response.body)throw new Error('Scene source unavailable');
    const reader=response.body.getReader();const chunks:Uint8Array[]=[];let length=0;
 const cancelReader=()=>{void reader.cancel().catch(()=>{});};controller.signal.addEventListener('abort',cancelReader,{once:true});if(controller.signal.aborted)cancelReader();
    try{
     for(;;){
      const {done,value}=await reader.read();controller.signal.throwIfAborted();if(done)break;
      length+=value.byteLength;state.loaded+=value.byteLength;
      if(length>expected||state.loaded>source.bytes)throw new Error('Scene model exceeds expected size');
      chunks.push(value);for(const listener of state.listeners)listener(state.loaded);
     }
    }finally{controller.signal.removeEventListener('abort',cancelReader);await reader.cancel().catch(()=>{});}
    if(length!==expected)throw new Error('Incomplete scene model');
    return Buffer.concat(chunks,length);
   };
   let bytes:Buffer;
   if(source.transform==='polyhaven-gltf-v1'){
    const parts=new Map<string,Buffer>();
    for(const part of source.parts)parts.set(part.name,await fetchPart(part.url,part.bytes));
    bytes=prepareRemoteGltf(source,parts);
   }else bytes=prepareRemoteGlb(source,await fetchPart(source.url,source.bytes));
   controller.signal.throwIfAborted();
    const validation=validateGlbSafety(bytes);
   if(validation.ok===false)throw new Error('Model failed safety check: '+validation.reason);
   const lod=entry.lods[0];
   if(!lod||lod.hash!==sha256(bytes)||lod.bytes!==bytes.length)throw new Error('Prepared model version mismatch');
   return await cache.put({pack:entry.pack,version:entry.version,assetId:entry.id,lodLevel:0,bytes,sha256:lod.hash,triangles:lod.triangles,signal:controller.signal});
  }finally{clearTimeout(timeout);}
 })().finally(()=>{if(pending.get(key)===state)pending.delete(key);});
 try{return await joinSceneTransfer(state,signal);}finally{state.listeners.delete(progress);}
}