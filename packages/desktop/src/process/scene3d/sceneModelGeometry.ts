import {Box3,Matrix4,Quaternion,Vector3} from 'three';
import {readFile} from 'node:fs/promises';
import {DEV_SCENE_CATALOG,findSceneAsset} from '@/common/scene3d/catalog';
import {isDynamicSceneAssetId,MAX_DYNAMIC_SCENE_BYTES} from '@/common/scene3d/dynamicSources';
import {getDefaultSceneAssetCache,resolveSceneAssets} from './sceneAssetService';
import {getDynamicSceneModels} from './dynamicSceneModels';
import {validateGlbSafety} from './glbSafety';

/** Only verified embedded geometry; no renderer, decoder downloads or animation execution.
 * Bounds use the same transformed local AABB convention as Three.Box3.setFromObject. */
export function measureSceneGeometry(raw:Buffer,fitHeight:number){
 const safety=validateGlbSafety(raw,{maxBytes:MAX_DYNAMIC_SCENE_BYTES,maxTexturePixels:24*1024*1024});
 if(!safety.ok)throw new Error('Scene geometry is not verified');
 const jsonLength=raw.readUInt32LE(12),binaryStart=28+jsonLength;
 const doc=JSON.parse(raw.subarray(20,20+jsonLength).toString('utf8'));
 if(!Number.isFinite(fitHeight)||fitHeight<=0||!Array.isArray(doc.nodes)||!Array.isArray(doc.meshes)||!Array.isArray(doc.accessors)||doc.skins?.length||doc.accessors.length>1024)throw new Error('Unsupported static scene geometry');
 const binLength=raw.readUInt32LE(binaryStart-8);
 if(raw.readUInt32LE(binaryStart-4)!==0x004e4942||binaryStart+binLength>raw.length)throw new Error('Invalid geometry buffer');
 const widths:Record<number,number>={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
 const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
 const vec=(n:unknown,size:number)=>Array.isArray(n)&&n.length===size&&n.every(v=>typeof v==='number'&&Number.isFinite(v));
 const localBoxes=new Map<number,Box3>();
 let scanned=0;
 const localBox=(index:number):Box3=>{
  const old=localBoxes.get(index);if(old)return old;
  const a=doc.accessors[index],v=doc.bufferViews?.[a?.bufferView],width=widths[a?.componentType];
  if(!a||!v||!width||a.type!=='VEC3'||a.sparse||v.buffer!==0||!integer(a.count)||a.count<1||!integer(v.byteLength)||!integer(v.byteOffset??0)||!integer(a.byteOffset??0))throw new Error('Unsupported positions');
  const stride=v.byteStride??width*3,start=(v.byteOffset??0)+(a.byteOffset??0);
  if(!integer(stride)||stride<width*3||stride>252||(a.byteOffset??0)+(a.count-1)*stride+width*3>v.byteLength||start+(a.count-1)*stride+width*3>binLength||(scanned+=a.count)>900000)throw new Error('Geometry bounds budget exceeded');
  const read=(offset:number)=>{
   const t=a.componentType,p=binaryStart+offset;
   if(t===5126)return raw.readFloatLE(p);
   const signed=t===5120||t===5122;const n=signed?raw.readIntLE(p,width):raw.readUIntLE(p,width);
   return a.normalized?Math.max(-1,n/(signed?2**(width*8-1)-1:2**(width*8)-1)):n;
  };
  const box=new Box3(),point=new Vector3();
  for(let i=0;i<a.count;i++){const p=start+i*stride;point.set(read(p),read(p+width),read(p+2*width));if(!point.toArray().every(Number.isFinite))throw new Error('Nonfinite positions');box.expandByPoint(point);}
  localBoxes.set(index,box);return box;
 };
 const bounds=new Box3(),visited=new Set<number>();let meshNodes=0,primitives=0;
 const visit=(index:number,parent:Matrix4,depth:number)=>{
  const node=doc.nodes[index];if(!node||visited.has(index)||depth>32)throw new Error('Invalid geometry hierarchy');
  visited.add(index);
  const local=new Matrix4();
  if(node.matrix!==undefined){if(!vec(node.matrix,16))throw new Error('Invalid node matrix');local.fromArray(node.matrix);}
  else{
   const t=node.translation??[0,0,0],r=node.rotation??[0,0,0,1],s=node.scale??[1,1,1];
   if(!vec(t,3)||!vec(r,4)||!vec(s,3))throw new Error('Invalid node transform');
   local.compose(new Vector3().fromArray(t),new Quaternion().fromArray(r),new Vector3().fromArray(s));
  }
  const world=parent.clone().multiply(local);
  if(node.mesh!==undefined){
   const mesh=doc.meshes[node.mesh];if(!Array.isArray(mesh?.primitives))throw new Error('Invalid geometry mesh');
   meshNodes++;
   for(const primitive of mesh.primitives){
    const position=primitive.attributes?.POSITION;
    if(!integer(position)||primitive.targets?.length||++primitives>1024)throw new Error('Unsupported primitive');
    bounds.union(localBox(position).clone().applyMatrix4(world));
   }
  }
  for(const child of node.children??[])visit(child,world,depth+1);
 };
 const roots=doc.scenes?.[doc.scene??0]?.nodes;if(!Array.isArray(roots)||!roots.length)throw new Error('Missing scene roots');
 for(const root of roots)visit(root,new Matrix4(),0);
 const size=bounds.getSize(new Vector3()),center=bounds.getCenter(new Vector3());
 if(bounds.isEmpty()||!size.toArray().every(Number.isFinite)||size.y<=0)throw new Error('Invalid measured bounds');
 const factor=fitHeight/size.y;
 const translate=new Vector3(-center.x*factor,-bounds.min.y*factor,-center.z*factor);
 const normalized=bounds.clone();
 normalized.min.multiplyScalar(factor).add(translate);normalized.max.multiplyScalar(factor).add(translate);
 return {status:'verified-geometry' as const,upAxis:'Y' as const,sourceBounds:{min:bounds.min.toArray(),max:bounds.max.toArray(),size:size.toArray()},sourceSceneOrigin:[0,0,0],normalizedBounds:{min:normalized.min.toArray(),max:normalized.max.toArray(),size:normalized.getSize(new Vector3()).toArray()},pivot:[0,0,0],pivotMeaning:'bottom center of normalized bounds',fitHeight,normalizationScale:factor,meshNodes,primitives,note:'Static rest-pose bounds in scene units, not certified engineering dimensions. Y up; at places the normalized bottom center. For unrotated objects multiply normalized size by instance scale. Bounds do not identify semantic attachment points or separable rocket stages.'};
}
type Geometry=ReturnType<typeof measureSceneGeometry>;
const memo=new Map<string,Geometry>();
let busy=false;
export async function inspectSceneModelGeometry(id:string,signal?:AbortSignal):Promise<Geometry>{
 signal?.throwIfAborted();
 const known=memo.get(id);if(known)return known;
 const entry=findSceneAsset(DEV_SCENE_CATALOG,id);
 if(!entry?.reference)throw new Error('Model reference not available');
 if(busy)throw new Error('Another geometry inspection is running');
 busy=true;
 const cache=getDefaultSceneAssetCache(),release=cache.retain({pack:entry.pack,version:entry.version,assetId:id,lodLevel:0});
 try{
  const hit=isDynamicSceneAssetId(id)?await getDynamicSceneModels().resolve(id,cache,()=>{},signal):(await resolveSceneAssets([id],DEV_SCENE_CATALOG,undefined,{cache,transient:true,signal}))[0];
  if(!hit)throw new Error('Scene asset unavailable');
  const raw=await readFile(hit.filePath);signal?.throwIfAborted();
  const result=measureSceneGeometry(raw,hit.reference?.fitHeight??entry.reference.fitHeight);
  if(memo.size>=128)memo.delete(memo.keys().next().value!);
  memo.set(id,result);return result;
 }finally{try{await release();}finally{busy=false;}}
}
