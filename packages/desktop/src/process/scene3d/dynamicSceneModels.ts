import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {getPlatformServices} from '@/common/platform';
import {DYNAMIC_SCENE_PACK,DYNAMIC_SCENE_VERSION,MAX_DYNAMIC_SCENE_BYTES,isDynamicProviderUrl,isDynamicSceneAssetId,isProviderKey,safeProviderFilename} from '@/common/scene3d/dynamicSources';
import {KHRONOS_SCENE_REVISION,NASA_SCENE_REVISION,type SceneDiscoveryProvider} from '@/common/scene3d/discoverySources';
import type {SceneAssetEntry} from '@/common/scene3d/catalog';
import {systemEgressAuthority} from '@/process/services/security/systemEgressAuthority';
import {validateGlbSafety} from './glbSafety';
import {joinSceneTransfer,type SceneTransfer} from './sceneTransfer';
import {expandSceneCompression,normalizeSceneTextureFallback} from './sceneCompression';
import type {SceneAssetCache,SceneCacheHit} from './sceneAssetCache';

type Reference=NonNullable<SceneAssetEntry['reference']>;
export type DynamicCandidate={id:string;name:string;provider:SceneDiscoveryProvider;modelFile?:string;blobSha?:string;bytes?:number};
type Part={name:string;url:string;bytes:number|null;md5?:string;gitSha?:string};
type Recipe={schema:1;provider:SceneDiscoveryProvider;key:string;name:string;license:string;reference:Reference;parts:Part[];format:'glb'|'gltf'};
type Progress=(id:string,loaded:number,total:number|null,phase:'download'|'verify'|'ready')=>void;
type Resolved=SceneCacheHit&{id:string;reference:Reference};
const MAX_RECIPE=64*1024;
const MAX_METADATA=1024*1024;
const MAX_TRIANGLES=300000;
const MAX_ACCESSOR_COUNT=900000;
const sha256=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
const rec=(v:unknown):Record<string,any>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,any>:null;
const clean=(value:unknown,max:number):string=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/gu,' ').trim().slice(0,max):'';
const size=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=MAX_DYNAMIC_SCENE_BYTES;
const safePartName=(name:string)=>name==='model.gltf'||name==='model.glb'||(name.split('/').length<=2&&name.split('/').every(safeProviderFilename)&&/\.(?:bin|jpg|jpeg|png)$/iu.test(name));
const md5Pattern=/^[a-f0-9]{32}$/u;
const gitPattern=/^[a-f0-9]{40}$/u;
const recipeId=(recipe:Recipe)=>'remote.a'+sha256(JSON.stringify(recipe)).slice(0,48);
const khronosBase=(key:string)=>'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/'+KHRONOS_SCENE_REVISION+'/Models/'+encodeURIComponent(key)+'/';
const nasaBase='https://raw.githubusercontent.com/nasa/NASA-3D-Resources/'+NASA_SCENE_REVISION+'/';
const nasaFile=(key:string)=>nasaBase+key.split('/').map(encodeURIComponent).join('/');
const validNasaKey=(key:string)=>key.startsWith('3D Models/')&&key.split('/').length===3&&key.split('/').every(safeProviderFilename)&&/\.glb$/iu.test(key);
const polyPathMatches=(url:string,key:string)=>{
 try{const u=new URL(url);return u.hostname==='dl.polyhaven.org'&&decodeURIComponent(u.pathname.split('/')[6]??'')===key;}catch{return false;}
};
function validateRecipe(raw:unknown):Recipe|null{
 const r=rec(raw);if(!r||r.schema!==1||!['NASA','Khronos','Poly Haven'].includes(r.provider)||typeof r.key!=='string'||!clean(r.name,160)||r.name.length>160||!clean(r.license,300)||r.license.length>300||!Array.isArray(r.parts)||r.parts.length<1||r.parts.length>20)return null;
 const ref=rec(r.reference);
 if(!ref||ref.title!==r.name||typeof ref.sourceUrl!=='string'||!clean(ref.credit,500)||ref.credit.length>500||ref.fitHeight!==1)return null;
 if(r.provider==='NASA'){
  if(!validNasaKey(r.key)||r.format!=='glb'||r.parts.length!==1||r.license!=='NASA media guidelines — informational reference; no endorsement'||ref.sourceUrl!=='https://github.com/nasa/NASA-3D-Resources/blob/'+NASA_SCENE_REVISION+'/'+r.key.split('/').map(encodeURIComponent).join('/'))return null;
 }else if(!isProviderKey(r.key))return null;
 if(r.provider==='Poly Haven'&&(r.format!=='gltf'||r.license!=='CC0-1.0'||ref.sourceUrl!=='https://polyhaven.com/a/'+encodeURIComponent(r.key)))return null;
 if(r.provider==='Khronos'&&(r.format!=='glb'||r.parts.length!==1||!['CC0-1.0','CC-BY-4.0','CC-BY-4.0 + CC0-1.0'].includes(r.license)||ref.sourceUrl!=='https://github.com/KhronosGroup/glTF-Sample-Assets/tree/'+KHRONOS_SCENE_REVISION+'/Models/'+encodeURIComponent(r.key)))return null;
 const names=new Set<string>();let total=0;
 for(const p of r.parts){
  if(!rec(p)||typeof p.name!=='string'||!safePartName(p.name)||names.has(p.name)||typeof p.url!=='string'||!isDynamicProviderUrl(p.url)||!(p.bytes===null||size(p.bytes)))return null;
  names.add(p.name);total+=p.bytes??0;
  if(r.provider==='Poly Haven'&&(!polyPathMatches(p.url,r.key)||!size(p.bytes)||!md5Pattern.test(p.md5??'')))return null;
  if(r.provider==='Khronos'&&(!p.url.startsWith(khronosBase(r.key)+'glTF-Binary/')||p.name!=='model.glb'||p.bytes!==null))return null;
  if(r.provider==='NASA'&&(p.url!==nasaFile(r.key)||p.name!=='model.glb'||!size(p.bytes)||!gitPattern.test(p.gitSha??'')))return null;
 }
 if(total>MAX_DYNAMIC_SCENE_BYTES||!names.has(r.format==='gltf'?'model.gltf':'model.glb'))return null;
 return r as Recipe;
}
async function fetchBounded(url:string,max:number,fetchImpl:typeof fetch,onChunk:(n:number)=>void=()=>{},signal?:AbortSignal):Promise<Buffer>{
 if(systemEgressAuthority.authorize({egressClass:'scene-model-provider',destination:url}).decision!=='allow')throw new Error('Nguồn mô hình không được phép.');
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),45000);
 const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
 try{
  const response=await fetchImpl(url,{redirect:'error',signal:controller.signal,headers:{'User-Agent':'Tomny-SceneAssets/1.0','Accept':'*/*'}});
  if(!response.ok||!response.body)throw new Error('Nguồn mô hình chưa khả dụng.');
  const declared=response.headers.get('content-length');if(declared&&Number(declared)>max)throw new Error('Mô hình vượt giới hạn dung lượng.');
  const reader=response.body.getReader();const chunks:Uint8Array[]=[];let n=0;
 const cancelReader=()=>{void reader.cancel().catch(()=>{});};controller.signal.addEventListener('abort',cancelReader,{once:true});if(controller.signal.aborted)cancelReader();
  try{for(;;){const {done,value}=await reader.read();controller.signal.throwIfAborted();if(done)break;n+=value.byteLength;if(n>max)throw new Error('Mô hình vượt giới hạn dung lượng.');chunks.push(value);onChunk(value.byteLength);}}
  finally{controller.signal.removeEventListener('abort',cancelReader);await reader.cancel().catch(()=>{});}
  return Buffer.concat(chunks,n);
 }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
const jsonOf=(raw:Buffer)=>JSON.parse(raw.toString('utf8'));
function packGltf(parts:ReadonlyMap<string,Buffer>):Buffer{
 const doc=jsonOf(parts.get('model.gltf')!);
 if(doc.asset?.version!=='2.0'||doc.buffers?.length!==1||!Array.isArray(doc.bufferViews)||!Array.isArray(doc.images)||doc.images.length>16)throw new Error('Định dạng glTF chưa hỗ trợ.');
 const geometry=parts.get(doc.buffers[0].uri);
 if(!geometry||geometry.length!==doc.buffers[0].byteLength)throw new Error('Dữ liệu hình học không đầy đủ.');
 const chunks:Buffer[]=[geometry];let length=geometry.length;
 delete doc.buffers[0].uri;
 const used=new Set(['model.gltf']);
 for(const [name,value] of parts)if(value===geometry)used.add(name);
 for(const image of doc.images){
  const texture=parts.get(image.uri);
  if(!texture||!['image/jpeg','image/png'].includes(image.mimeType)||image.bufferView!==undefined)throw new Error('Texture không hợp lệ.');
  used.add(image.uri);
  const padding=(4-length%4)%4;if(padding){chunks.push(Buffer.alloc(padding));length+=padding;}
  image.bufferView=doc.bufferViews.length;doc.bufferViews.push({buffer:0,byteLength:texture.length,byteOffset:length});delete image.uri;chunks.push(texture);length+=texture.length;
 }
 if(used.size!==parts.size)throw new Error('Gói mô hình có tệp không sử dụng.');
 doc.buffers[0].byteLength=length;
 const json=Buffer.from(JSON.stringify(doc),'utf8');const padded=Buffer.alloc(Math.ceil(json.length/4)*4,32);json.copy(padded);
 const bin=Buffer.concat([...chunks,Buffer.alloc((4-length%4)%4)]);
 const header=Buffer.alloc(20);header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(28+padded.length+bin.length,8);header.writeUInt32LE(padded.length,12);header.writeUInt32LE(0x4e4f534a,16);
 const bh=Buffer.alloc(8);bh.writeUInt32LE(bin.length,0);bh.writeUInt32LE(0x004e4942,4);
 return Buffer.concat([header,padded,bh,bin]);
}
/** Extra bounded geometry checks for newly discovered content, not just known catalog models. */
export function validateDynamicGeometry(bytes:Buffer,provider:SceneDiscoveryProvider):number{
 const safety=validateGlbSafety(bytes,{maxBytes:MAX_DYNAMIC_SCENE_BYTES,maxTexturePixels:24*1024*1024});if(!safety.ok)throw new Error('Mô hình không tương thích hoặc vượt giới hạn an toàn: '+('reason' in safety?safety.reason:'unknown'));
 const doc=jsonOf(bytes.subarray(20,20+bytes.readUInt32LE(12)));
 if(doc.asset?.version!=='2.0'||!Array.isArray(doc.nodes)||!Array.isArray(doc.meshes)||!Array.isArray(doc.accessors)||!Array.isArray(doc.bufferViews)||doc.accessors.length>1024||doc.bufferViews.length>1024||doc.skins?.length)throw new Error('Cấu trúc hình học chưa hỗ trợ.');
 if(provider==='NASA'&&doc.asset?.copyright&&!/^NASA(?:\b|\/)/iu.test(String(doc.asset.copyright)))throw new Error('Giấy phép NASA của mô hình cần kiểm tra thêm.');
 const bufferLength=doc.buffers?.[0]?.byteLength??0;
 if(!Number.isSafeInteger(bufferLength)||bufferLength<=0||bufferLength>bytes.length)throw new Error('Buffer không hợp lệ.');
 const binOffset=20+bytes.readUInt32LE(12);
 if(binOffset+8>bytes.length||bytes.readUInt32LE(binOffset+4)!==0x004e4942||bufferLength>bytes.readUInt32LE(binOffset))throw new Error('Buffer không đầy đủ.');
 const safeInt=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
 const sizes:Record<number,number>={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
 const arity:Record<string,number>={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
 for(const v of doc.bufferViews){const offset=v.byteOffset??0;if(v.buffer!==0||!safeInt(offset)||!safeInt(v.byteLength)||offset+v.byteLength>bufferLength)throw new Error('BufferView không hợp lệ.');}
 for(const a of doc.accessors){
  const v=doc.bufferViews[a.bufferView],width=sizes[a.componentType]*arity[a.type],offset=a.byteOffset??0;
  if(!v||!width||!safeInt(a.count)||a.count<1||a.count>MAX_ACCESSOR_COUNT||a.sparse||!safeInt(offset))throw new Error('Accessor không hợp lệ.');
  const stride=v.byteStride??width;
  if(!safeInt(stride)||stride<width||stride>252||offset+(a.count-1)*stride+width>v.byteLength)throw new Error('Accessor vượt giới hạn.');
 }
 const parents=new Map<number,number>();
 for(const node of doc.nodes){
  if(node.mesh!==undefined&&(!safeInt(node.mesh)||!doc.meshes[node.mesh]))throw new Error('Mesh không hợp lệ.');
  if(node.children!==undefined&&!Array.isArray(node.children))throw new Error('Node không hợp lệ.');
  for(const child of node.children??[]){if(!safeInt(child)||!doc.nodes[child]||parents.has(child))throw new Error('Node có nhiều cha hoặc không hợp lệ.');parents.set(child,1);}
 }
 const visiting=new Set<number>(),done=new Set<number>();
 const visit=(i:number,depth:number)=>{if(depth>32||visiting.has(i))throw new Error('Cây mô hình không an toàn.');if(done.has(i))return;visiting.add(i);for(const j of doc.nodes[i].children??[])visit(j,depth+1);visiting.delete(i);done.add(i);};
 for(let i=0;i<doc.nodes.length;i++)visit(i,0);
 for(const scene of doc.scenes??[]){const roots=scene.nodes??[];if(!Array.isArray(roots)||new Set(roots).size!==roots.length||roots.some((i:number)=>!safeInt(i)||!doc.nodes[i]||parents.has(i)))throw new Error('Scene root không hợp lệ.');}
 let triangles=0;
 for(const node of doc.nodes){
  if(node.mesh===undefined)continue;
  const mesh=doc.meshes[node.mesh];
  if(!Array.isArray(mesh.primitives))throw new Error('Mesh không hợp lệ.');
  for(const p of mesh.primitives){
   const positions=doc.accessors[p.attributes?.POSITION];const index=p.indices===undefined?positions:doc.accessors[p.indices];
   if((p.mode??4)!==4||!positions||positions.type!=='VEC3'||!index||index.count%3!==0||p.targets?.length)throw new Error('Primitive chưa hỗ trợ.');
   for(const a of Object.values(p.attributes??{})){const attr=doc.accessors[a as number];if(!attr||attr.count!==positions.count)throw new Error('Thuộc tính vertex không hợp lệ.');}
   if(p.indices!==undefined){
    if(index.type!=='SCALAR'||![5121,5123,5125].includes(index.componentType))throw new Error('Index không hợp lệ.');
    const v=doc.bufferViews[index.bufferView],width=sizes[index.componentType];const start=binOffset+8+(v.byteOffset??0)+(index.byteOffset??0);
    for(let i=0;i<index.count;i++){if(bytes.readUIntLE(start+i*(v.byteStride??width),width)>=positions.count)throw new Error('Index vượt giới hạn vertex.');}
   }
   triangles+=index.count/3;if(triangles>MAX_TRIANGLES)throw new Error('Mô hình vượt giới hạn 300.000 tam giác.');
  }
 }
 if(!triangles)throw new Error('Mô hình không có hình học hiển thị.');
 return triangles;
}
type Pending=SceneTransfer<Resolved>&{loaded:number;total:number|null;phase:'download'|'verify'|'ready';listeners:Set<Progress>};
export class DynamicSceneModels{
 private pending=new WeakMap<SceneAssetCache,Map<string,Pending>>();
 constructor(private readonly dir:string,private readonly fetchImpl:typeof fetch=fetch){}
 private file(id:string,suffix:string){if(!isDynamicSceneAssetId(id))throw new Error('Mã mô hình không hợp lệ.');return path.join(this.dir,id+suffix);}
 private async save(id:string,suffix:string,value:unknown){await mkdir(this.dir,{recursive:true});const target=this.file(id,suffix);const tmp=target+'.'+randomUUID()+'.tmp';await writeFile(tmp,JSON.stringify(value),'utf8');await rename(tmp,target);}
 async recipe(id:string):Promise<Recipe|null>{
  try{const raw=await readFile(this.file(id,'.json'));if(raw.length>MAX_RECIPE)return null;const recipe=validateRecipe(jsonOf(raw));return recipe&&recipeId(recipe)===id?recipe:null;}catch{return null;}
 }
 async admit(candidate:DynamicCandidate):Promise<{id:string;reference:Reference;license:string}>{
  const name=clean(candidate.name,160);if(!name)throw new Error('Thiếu tên mô hình.');
  let recipe:Recipe;
  if(candidate.provider==='Poly Haven'){
   const key=candidate.id.slice('polyhaven:'.length);
   if(!candidate.id.startsWith('polyhaven:')||!isProviderKey(key))throw new Error('Mã Poly Haven không hợp lệ.');
   const data=jsonOf(await fetchBounded('https://api.polyhaven.com/files/'+key,MAX_METADATA,this.fetchImpl));
   // Explicit 2K profile: no fallback to 1K and no texture resampling.
   const selected=rec(data?.gltf?.['2k']?.gltf);
   if(!selected)throw new Error('Nguồn không có glTF 2K tương thích.');
   const toPart=(name:string,raw:unknown):Part=>{const p=rec(raw);if(!p||!size(p.size)||typeof p.url!=='string'||!md5Pattern.test(p.md5??''))throw new Error('Thiếu kiểm tra toàn vẹn của nguồn.');return {name,url:p.url,bytes:p.size,md5:p.md5};};
   const deps=rec(selected.include)??{};
   if(Object.keys(deps).length>19)throw new Error('Quá nhiều tệp phụ thuộc.');
   recipe={schema:1,provider:'Poly Haven',key,name,license:'CC0-1.0',reference:{title:name,sourceUrl:'https://polyhaven.com/a/'+key,credit:'Powered by Poly Haven · CC0 · Original 2K',fitHeight:1},format:'gltf',parts:[toPart('model.gltf',selected),...Object.keys(deps).sort().map(k=>toPart(k,deps[k]))]};
  }else if(candidate.provider==='Khronos'){
   const key=candidate.id.slice('khronos:'.length),filename=candidate.modelFile;
   if(!candidate.id.startsWith('khronos:')||!isProviderKey(key)||!filename||!safeProviderFilename(filename)||!filename.endsWith('.glb'))throw new Error('Không có file GLB phù hợp.');
   const data=jsonOf(await fetchBounded(khronosBase(key)+'metadata.json',MAX_METADATA,this.fetchImpl));
   if(!Array.isArray(data?.legal)||!data.legal.length||data.legal.length>20)throw new Error('Thiếu thông tin giấy phép.');
   const rights=new Set<string>(),credits:string[]=[];
   for(const entry of data.legal){
    const license=entry.spdx??entry.license;
    if(!['CC0-1.0','CC-BY-4.0'].includes(license)||entry.license!==license)throw new Error('Giấy phép mô hình chưa được hỗ trợ tự động.');
    const holder=clean(entry.owner,100),artist=clean(entry.artist,100);if(!holder||!artist)throw new Error('Thiếu thông tin tác giả.');
    rights.add(license);credits.push(holder+' / '+artist+' ('+license+')');
   }
   const license=[...rights].sort().join(' + ');
   recipe={schema:1,provider:'Khronos',key,name,license,reference:{title:name,sourceUrl:'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/'+KHRONOS_SCENE_REVISION+'/Models/'+key,credit:('Khronos · '+credits.join('; ')).slice(0,500),fitHeight:1},format:'glb',parts:[{name:'model.glb',url:khronosBase(key)+'glTF-Binary/'+encodeURIComponent(filename),bytes:null}]};
  }else{
   const key=candidate.id.slice('nasa:'.length);
   // Repository declares its assets free; informational reference only. Exclude
   // potentially identifiable people and explicit third-party copyright below.
   if(!candidate.id.startsWith('nasa:')||!validNasaKey(key)||!candidate.blobSha||!gitPattern.test(candidate.blobSha)||!size(candidate.bytes)||/\b(?:astronaut|portrait|people|person|human)\b/iu.test(key))throw new Error('Mô hình NASA cần kiểm tra quyền sử dụng hoặc dung lượng.');
   recipe={schema:1,provider:'NASA',key,name,license:'NASA media guidelines — informational reference; no endorsement',reference:{title:name,sourceUrl:'https://github.com/nasa/NASA-3D-Resources/blob/'+NASA_SCENE_REVISION+'/'+key.split('/').map(encodeURIComponent).join('/'),credit:'NASA 3D Resources · Informational reference; no endorsement',fitHeight:1},format:'glb',parts:[{name:'model.glb',url:nasaFile(key),bytes:candidate.bytes,gitSha:candidate.blobSha}]};
  }
  if(!validateRecipe(recipe))throw new Error('Mô hình vượt giới hạn hoặc thiếu thông tin xác thực.');
  const id=recipeId(recipe);await this.save(id,'.json',recipe);return {id,reference:recipe.reference,license:recipe.license};
 }
 async resolve(id:string,cache:SceneAssetCache,progress:Progress=()=>{},signal?:AbortSignal):Promise<Resolved>{
   signal?.throwIfAborted();
  const recipe=await this.recipe(id);if(!recipe)throw new Error('Mô hình chưa được đăng ký hoặc thông tin đã mất.');
  const cacheParams={pack:DYNAMIC_SCENE_PACK,version:DYNAMIC_SCENE_VERSION,assetId:id,lodLevel:0};
  let pin:string|undefined;
  try{const data=jsonOf(await readFile(this.file(id,'.sha256')));if(typeof data==='string'&&/^[a-f0-9]{64}$/u.test(data))pin=data;}catch{}
  signal?.throwIfAborted();
   const total=recipe.parts.every(p=>p.bytes!==null)?recipe.parts.reduce((sum,p)=>sum+(p.bytes??0),0):null;
  let map=this.pending.get(cache);if(!map){map=new Map();this.pending.set(cache,map);}
  const existing=map.get(id);if(existing&&!existing.controller.signal.aborted){const listener:Progress=(...args)=>progress(...args);existing.listeners.add(listener);progress(id,existing.loaded,existing.total,existing.phase);try{return await joinSceneTransfer(existing,signal);}finally{existing.listeners.delete(listener);}}
  const state:Pending={controller:new AbortController(),consumers:0,promise:null as unknown as Promise<Resolved>,loaded:0,total,phase:'download',listeners:new Set([progress])};map.set(id,state);
  const notify=(phase:Pending['phase'])=>{state.phase=phase;for(const cb of state.listeners)cb(id,state.loaded,state.total,phase);};
  state.promise=(async()=>{
   if(pin){const cached=await cache.get({...cacheParams,expectedSha256:pin});if(cached){state.controller.signal.throwIfAborted();state.loaded=total??cached.bytes;state.total=total??cached.bytes;notify('ready');return {...cached,id,reference:recipe.reference};}}
   if(process.env.TOMNI_SCENE_OFFLINE==='1')throw new Error('Không có mạng để tải mô hình.');
   const parts=new Map<string,Buffer>();notify('download');
   const controller=state.controller;controller.signal.throwIfAborted();const deadline=setTimeout(()=>controller.abort(),60000);
   try{for(const part of recipe.parts){
    controller.signal.throwIfAborted();
     const limit=Math.min(part.bytes??MAX_DYNAMIC_SCENE_BYTES,MAX_DYNAMIC_SCENE_BYTES-state.loaded);
    if(limit<=0)throw new Error('Mô hình vượt dung lượng tối đa.');
    const raw=await fetchBounded(part.url,limit,this.fetchImpl,n=>{state.loaded+=n;notify('download');},controller.signal);
    if(part.bytes!==null&&raw.length!==part.bytes)throw new Error('Dung lượng nguồn đã thay đổi.');
    if(part.md5&&createHash('md5').update(raw).digest('hex')!==part.md5)throw new Error('Nội dung nguồn đã thay đổi.');
    if(part.gitSha&&createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex')!==part.gitSha)throw new Error('Phiên bản NASA đã thay đổi.');
    parts.set(part.name,raw);
   }}finally{clearTimeout(deadline);}
   controller.signal.throwIfAborted();state.total=state.loaded;notify('verify');
   const model=normalizeSceneTextureFallback(await expandSceneCompression(recipe.format==='gltf'?packGltf(parts):parts.get('model.glb')!,controller.signal));
    controller.signal.throwIfAborted();
   const triangles=validateDynamicGeometry(model,recipe.provider);const digest=sha256(model);
   if(pin&&pin!==digest)throw new Error('Phiên bản mô hình không còn trùng với cảnh đã lưu.');
   await this.save(id,'.sha256',digest);
    controller.signal.throwIfAborted();
   const hit=await cache.put({...cacheParams,bytes:model,sha256:digest,triangles,signal:controller.signal});
   notify('ready');return {...hit,id,reference:recipe.reference};
  })().finally(()=>{if(map.get(id)===state)map.delete(id);});
 try{return await joinSceneTransfer(state,signal);}finally{state.listeners.delete(progress);}
 }
}
let singleton:DynamicSceneModels|undefined;
export const getDynamicSceneModels=()=>singleton??=new DynamicSceneModels(path.join(getPlatformServices().paths.getDataDir(),'scene-model-recipes'));