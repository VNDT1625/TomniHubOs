import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {Worker} from 'node:worker_threads';
import {MAX_DYNAMIC_SCENE_BYTES} from '@/common/scene3d/dynamicSources';
import {MAX_GLB_NODES,MAX_GLB_MESHES,MAX_GLB_PRIMITIVES} from './glbSafety';

const DRACO='KHR_draco_mesh_compression';
const MESHOPT='EXT_meshopt_compression';
const MESHOPT_KHR='KHR_meshopt_compression';
const supported=new Set([DRACO,MESHOPT,MESHOPT_KHR]);
const byteWidths:Record<number,number>={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
const arities:Record<string,number>={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
const MAX_JOBS=256;
const MAX_POINTS=900000;
const MAX_FACES=300000;
const MAX_WORKERS=2;
const MAX_WAITERS=12;
type Attribute={accessor:number;uniqueId:number;count:number;components:number;componentType:number;stride:number;byteLength:number};
type DracoJob={kind:'draco';offset:number;length:number;points:number;faces:number;attributes:Attribute[];index:Attribute};
type MeshoptJob={kind:'meshopt';offset:number;length:number;view:number;count:number;stride:number;mode:string;filter:string;byteLength:number};
type Job=DracoJob|MeshoptJob;
type Output={accessor?:number;view?:number;stride?:number;bytes:Uint8Array};
const req=createRequire(typeof __filename==='string'?__filename:import.meta.url);
const decoderFiles={
 draco:'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js',
 wasm:'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm',
 meshopt:'three/examples/jsm/libs/meshopt_decoder.module.js',
};
function fail(reason:string):never {throw new Error('Mô hình nén không hợp lệ: '+reason);}
const int=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const plain=(v:unknown)=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const align4=(n:number)=>Math.ceil(n/4)*4;
function readGlb(raw:Buffer){
 if(raw.length<28||raw.length>MAX_DYNAMIC_SCENE_BYTES||raw.readUInt32LE(0)!==0x46546c67||raw.readUInt32LE(4)!==2||raw.readUInt32LE(8)!==raw.length||raw.readUInt32LE(16)!==0x4e4f534a)fail('GLB header');
 const jsonLength=raw.readUInt32LE(12),end=20+jsonLength;
 if(!jsonLength||jsonLength%4||end+8>raw.length||raw.readUInt32LE(end+4)!==0x004e4942)fail('GLB chunks');
 const binLength=raw.readUInt32LE(end);
 if(binLength%4||end+8+binLength!==raw.length)fail('GLB binary chunk');
 const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(20,end)));
 if(!plain(doc))fail('JSON');
 return {doc,bin:raw.subarray(end+8)};
}
function makeGlb(doc:any,bin:Buffer){
 const encoded=Buffer.from(JSON.stringify(doc),'utf8');
 const json=Buffer.alloc(align4(encoded.length),32);encoded.copy(json);
 const paddedBin=Buffer.alloc(align4(bin.length));bin.copy(paddedBin);
 const total=28+json.length+paddedBin.length;
 if(total>MAX_DYNAMIC_SCENE_BYTES)fail('dung lượng sau giải nén vượt giới hạn');
 const header=Buffer.alloc(20);header.writeUInt32LE(0x46546c67,0);header.writeUInt32LE(2,4);header.writeUInt32LE(total,8);header.writeUInt32LE(json.length,12);header.writeUInt32LE(0x4e4f534a,16);
 const bh=Buffer.alloc(8);bh.writeUInt32LE(paddedBin.length,0);bh.writeUInt32LE(0x004e4942,4);
 return Buffer.concat([header,json,bh,paddedBin]);
}
// Only static application code and the installed, version-locked Three.js
// decoder are executed here. Downloaded bytes are data, never script/URLs.
// The worker is terminated on timeout; actual counts must match preflight.
const WORKER_CODE=String.raw`
const {parentPort,workerData}=require('node:worker_threads');
const {Buffer}=require('node:buffer');
const vm=require('node:vm');
const {bin,jobs,dracoSource,wasm,meshoptSource}=workerData;
const output=[];
const check=(ok,message)=>{if(!ok)throw new Error(message);};
const types={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array};
async function run(){
 let draco,meshopt;
 if(dracoSource){
  const m={exports:{}};
  vm.compileFunction(dracoSource,['module','exports','require','__filename','__dirname'])(m,m.exports,require,'draco_wasm_wrapper.js','.');
  draco=await m.exports({wasmBinary:new Uint8Array(wasm)});
 }
 if(meshoptSource){
  const imported=await import('data:text/javascript;base64,'+Buffer.from(meshoptSource,'utf8').toString('base64'));
  meshopt=imported.MeshoptDecoder;await meshopt.ready;check(meshopt.supported,'Meshopt unsupported');
 }
 for(const job of jobs){
  const src=new Uint8Array(bin.buffer,bin.byteOffset+job.offset,job.length);
  if(job.kind==='meshopt'){
   const out=new Uint8Array(job.byteLength);
   meshopt.decodeGltfBuffer(out,job.count,job.stride,src,job.mode,job.filter);
   output.push({view:job.view,bytes:out});continue;
  }
  const d=new draco.Decoder();const mesh=new draco.Mesh();
  try{
   const input=new Int8Array(src.buffer,src.byteOffset,src.byteLength);
   check(d.GetEncodedGeometryType(input)===draco.TRIANGULAR_MESH,'Not a Draco triangle mesh');
   const status=d.DecodeArrayToMesh(input,input.length,mesh);
   check(status.ok()&&mesh.ptr!==0,'Draco decode failed');
   check(mesh.num_points()===job.points&&mesh.num_faces()===job.faces,'Draco declared counts mismatch');
   const enums={5120:draco.DT_INT8,5121:draco.DT_UINT8,5122:draco.DT_INT16,5123:draco.DT_UINT16,5125:draco.DT_UINT32,5126:draco.DT_FLOAT32};
   for(const a of job.attributes){
    const attr=d.GetAttributeByUniqueId(mesh,a.uniqueId);
    check(attr&&attr.ptr&&attr.num_components()===a.components,'Draco attribute mismatch');
    const Type=types[a.componentType],width=Type.BYTES_PER_ELEMENT*a.components;
    const length=a.count*width,ptr=draco._malloc(length);check(ptr!==0,'Draco allocation failed');
    try{
     check(d.GetAttributeDataArrayForAllPoints(mesh,attr,enums[a.componentType],length,ptr),'Draco attribute decode failed');
     const packed=new Uint8Array(draco.HEAPU8.buffer,ptr,length);
     const values=new Type(packed.buffer,packed.byteOffset,a.count*a.components);
     if(a.componentType===5126)for(const value of values)check(Number.isFinite(value),'Nonfinite geometry');
     const out=new Uint8Array(a.byteLength);
     for(let i=0;i<a.count;i++)out.set(packed.subarray(i*width,(i+1)*width),i*a.stride);
     output.push({accessor:a.accessor,stride:a.stride,bytes:out});
    }finally{draco._free(ptr);}
   }
   const a=job.index,length=a.count*4,ptr=draco._malloc(length);check(ptr!==0,'Draco index allocation failed');
   try{
    check(d.GetTrianglesUInt32Array(mesh,length,ptr),'Draco index decode failed');
    const source=new Uint32Array(draco.HEAPU8.buffer,ptr,a.count),Type=types[a.componentType],indices=new Type(a.count);
    const max=a.componentType===5121?255:a.componentType===5123?65535:4294967295;
    for(let i=0;i<a.count;i++){check(source[i]<job.points&&source[i]<=max,'Draco index out of range');indices[i]=source[i];}
    output.push({accessor:a.accessor,bytes:new Uint8Array(indices.buffer)});
   }finally{draco._free(ptr);}
  }finally{draco.destroy(mesh);draco.destroy(d);}
 }
 parentPort.postMessage({ok:true,output},output.map(x=>x.bytes.buffer));
}
run().catch(()=>parentPort.postMessage({ok:false}));
`;
let active=0;
const queue:Array<()=>void>=[];
async function slot<T>(fn:()=>Promise<T>,signal?:AbortSignal):Promise<T>{
 signal?.throwIfAborted();
 if(active>=MAX_WORKERS){
  if(queue.length>=MAX_WAITERS)fail('bộ giải nén đang bận');
  await new Promise<void>((resolve,reject)=>{
   const ready=()=>{signal?.removeEventListener('abort',abort);resolve();};
   const abort=()=>{const i=queue.indexOf(ready);if(i>=0){queue.splice(i,1);reject(signal?.reason??new Error('Aborted'));}};
   queue.push(ready);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  });
 }else active++;
 try{signal?.throwIfAborted();return await fn();}
 finally{const next=queue.shift();if(next)next();else active--;}
}
async function decodeJobs(bin:Buffer,jobs:Job[],signal?:AbortSignal):Promise<Output[]>{
 return slot(async()=>{
  const needsDraco=jobs.some(job=>job.kind==='draco');
  const needsMeshopt=jobs.some(job=>job.kind==='meshopt');
  const [dracoSource,wasm,meshoptSource]=await Promise.all([
   needsDraco?readFile(req.resolve(decoderFiles.draco),'utf8'):undefined,
   needsDraco?readFile(req.resolve(decoderFiles.wasm)):undefined,
   needsMeshopt?readFile(req.resolve(decoderFiles.meshopt),'utf8'):undefined,
  ]);
  signal?.throwIfAborted();
  return new Promise<Output[]>((resolve,reject)=>{
   const worker=new Worker(WORKER_CODE,{eval:true,workerData:{bin,jobs,dracoSource,wasm,meshoptSource},resourceLimits:{maxOldGenerationSizeMb:96,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
   let settled=false;
   const finish=(error?:Error,output?:Output[])=>{
    if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
    void worker.terminate().catch(()=>{}).then(()=>{if(error)reject(error);else resolve(output!);});
   };
   const abort=()=>finish(new Error('Scene resource released'));
   const timer=setTimeout(()=>finish(new Error('Mô hình nén vượt thời gian giải nén.')),12000);
   worker.once('message',value=>{if(value?.ok===true&&Array.isArray(value.output))finish(undefined,value.output);else finish(new Error('Mô hình nén không giải nén được.'));});
   worker.once('error',()=>finish(new Error('Mô hình nén không giải nén được.')));
   worker.once('exit',()=>finish(new Error('Bộ giải nén kết thúc bất thường.')));
   signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  });
 },signal);
}
/** Convert the optional WebP extension to its embedded standard image fallback.
 * No arbitrary extension stripping, no external resources, no texture resampling. */
export function normalizeSceneTextureFallback(raw:Buffer):Buffer{
 const {doc,bin}=readGlb(raw);
 const ext='EXT_texture_webp';
 if(doc.extensionsRequired?.includes(ext))throw new Error('Mô hình cần WebP bắt buộc chưa hỗ trợ.');
 if(!doc.extensionsUsed?.includes(ext))return raw;
 let count=0;
 for(const texture of doc.textures??[]){
  if(!texture?.extensions?.[ext])continue;
  const fallback=doc.images?.[texture.source],webp=doc.images?.[texture.extensions[ext].source];
  if(!fallback||fallback.uri!==undefined||!Number.isSafeInteger(fallback.bufferView)||!['image/png','image/jpeg'].includes(fallback.mimeType)||!webp||webp.mimeType!=='image/webp'||webp.uri!==undefined||!Number.isSafeInteger(webp.bufferView))throw new Error('Mô hình không có texture PNG/JPEG dự phòng hợp lệ.');
  delete texture.extensions[ext];if(!Object.keys(texture.extensions).length)delete texture.extensions;count++;
 }
 if(!count)throw new Error('Mô hình khai báo WebP không hợp lệ.');
 const pending=[doc];let visited=0;
 while(pending.length){const value=pending.pop();if(!value||typeof value!=='object')continue;if(++visited>100000)fail('metadata complexity');for(const [key,child] of Object.entries(value)){if(key===ext)fail('unprocessed WebP extension');if(child&&typeof child==='object')pending.push(child);}}
 doc.extensionsUsed=doc.extensionsUsed.filter((name:string)=>name!==ext);if(!doc.extensionsUsed.length)delete doc.extensionsUsed;
 return makeGlb(doc,bin);
}
export async function expandSceneCompression(raw:Buffer,signal?:AbortSignal):Promise<Buffer>{
 signal?.throwIfAborted();
 const {doc,bin}=readGlb(raw);
 const declared=[...(Array.isArray(doc.extensionsUsed)?doc.extensionsUsed:[]),...(Array.isArray(doc.extensionsRequired)?doc.extensionsRequired:[])];
 if(!declared.some(ext=>supported.has(ext)))return raw;
 if(doc.asset?.version!=='2.0'||!Array.isArray(doc.nodes)||doc.nodes.length>MAX_GLB_NODES||!Array.isArray(doc.meshes)||doc.meshes.length>MAX_GLB_MESHES||!Array.isArray(doc.accessors)||doc.accessors.length>1024||!Array.isArray(doc.bufferViews)||doc.bufferViews.length>1024||!Array.isArray(doc.buffers)||doc.buffers.length<1||doc.buffers.length>2||doc.buffers.some((buffer:any)=>!plain(buffer)||buffer.uri!==undefined)||doc.skins?.length)fail('cấu trúc');
 const baseLength=doc.buffers[0].byteLength;
 if(!int(baseLength)||baseLength>bin.length||bin.length-baseLength>3)fail('buffer length');
 const jobs:Job[]=[];const rewritten=new Set<number>();let budget=baseLength,primitiveCount=0,faces=0;
 const reserve=(n:number)=>{if(!int(n)||n<1||(budget+=align4(n))>MAX_DYNAMIC_SCENE_BYTES)fail('ngân sách giải nén');};
 const range=(offset:unknown,length:unknown)=>{if(!int(offset)||!int(length)||length<1||offset+length>baseLength)fail('compressed buffer range');return {offset:offset as number,length:length as number};};
 const remove=(holder:any,extension:string)=>{delete holder.extensions[extension];if(!Object.keys(holder.extensions).length)delete holder.extensions;};
 for(let i=0;i<doc.bufferViews.length;i++){
  const view=doc.bufferViews[i];if(!plain(view))fail('bufferView');
  const ext=view.extensions?.[MESHOPT]??view.extensions?.[MESHOPT_KHR];
  if(!ext)continue;
  if(view.extensions?.[MESHOPT]&&view.extensions?.[MESHOPT_KHR])fail('duplicate Meshopt');
  const {count,byteStride:stride,mode,filter='NONE'}=ext;
  if(ext.buffer!==0||!int(count)||count<1||count>MAX_POINTS||!int(stride)||stride<1||stride>256||!['ATTRIBUTES','TRIANGLES','INDICES'].includes(mode)||!['NONE','OCTAHEDRAL','QUATERNION','EXPONENTIAL','COLOR'].includes(filter)||view.byteLength!==count*stride||(view.byteStride!==undefined&&view.byteStride!==stride))fail('Meshopt metadata');
  if(mode==='ATTRIBUTES'&&stride%4!==0||mode!=='ATTRIBUTES'&&(![2,4].includes(stride)||filter!=='NONE')||mode==='TRIANGLES'&&count%3!==0)fail('Meshopt mode');
  if(filter==='OCTAHEDRAL'&&![4,8].includes(stride)||filter==='QUATERNION'&&stride!==8||filter==='EXPONENTIAL'&&stride%4!==0||filter==='COLOR'&&![4,8].includes(stride))fail('Meshopt filter');
  reserve(count*stride);
  jobs.push({kind:'meshopt',...range(ext.byteOffset??0,ext.byteLength),view:i,count,stride,mode,filter,byteLength:count*stride});
 }
 const attr=(accessor:unknown,uniqueId:number,index=false):Attribute=>{
  if(!int(accessor)||!doc.accessors[accessor]||rewritten.has(accessor))fail('accessor identity');
  const a=doc.accessors[accessor],components=arities[a.type],width=byteWidths[a.componentType];
  if(!components||!width||!int(a.count)||a.count<1||a.count>MAX_POINTS||a.sparse||index&&(a.type!=='SCALAR'||![5121,5123,5125].includes(a.componentType)))fail('Draco accessor');
  const stride=index?width:align4(components*width),byteLength=a.count*stride;
  reserve(byteLength);rewritten.add(accessor);
  return {accessor,uniqueId,count:a.count,components,componentType:a.componentType,stride,byteLength};
 };
 for(const mesh of doc.meshes){
  if(!Array.isArray(mesh?.primitives))fail('mesh primitives');
  for(const p of mesh.primitives){
   if(++primitiveCount>MAX_GLB_PRIMITIVES)fail('primitive limit');
   const ext=p?.extensions?.[DRACO];if(!ext)continue;
   if((p.mode??4)!==4||p.targets?.length||!plain(ext.attributes)||!plain(p.attributes)||Object.keys(ext.attributes).length<1||Object.keys(ext.attributes).length>12)fail('Draco primitive');
   const view=doc.bufferViews[ext.bufferView];if(!view||view.buffer!==0||view.extensions?.[MESHOPT]||view.extensions?.[MESHOPT_KHR])fail('Draco buffer view');
   const attributes=Object.entries(ext.attributes).map(([semantic,uniqueId])=>{if(!/^(?:POSITION|NORMAL|TANGENT|TEXCOORD_[0-9]|COLOR_[0-9])$/u.test(semantic)||!int(uniqueId)||uniqueId>65535)fail('Draco attribute ID');return attr(p.attributes[semantic],uniqueId as number);});
   const points=attributes[0].count;
   if(!Object.hasOwn(ext.attributes,'POSITION')||attributes.some(a=>a.count!==points))fail('Draco vertex count');
   const index=attr(p.indices,0,true);if(index.count%3)fail('Draco index count');
   faces+=index.count/3;if(faces>MAX_FACES)fail('Draco triangle limit');
   jobs.push({kind:'draco',...range(view.byteOffset??0,view.byteLength),points,faces:index.count/3,attributes,index});
   remove(p,DRACO);
  }
 }
 if(!jobs.length||jobs.length>MAX_JOBS)fail('unsupported compression layout');
 // Preflight every output allocation, before running the decoder.
 const expected=jobs.flatMap<{accessor?:number;view?:number;bytes:number;stride?:number}>(job=>job.kind==='draco'?[...job.attributes.map(a=>({accessor:a.accessor,bytes:a.byteLength,stride:a.stride})),{accessor:job.index.accessor,bytes:job.index.byteLength}]:[{view:job.view,bytes:job.byteLength}]);
 const output=await decodeJobs(bin,jobs,signal);
 signal?.throwIfAborted();
 if(output.length!==expected.length)fail('decoder output count');
 const chunks:Buffer[]=[bin.subarray(0,baseLength)];let length=baseLength;
 for(let i=0;i<output.length;i++){
  const item=output[i],target=expected[i];
  if(!(item.bytes instanceof Uint8Array)||item.bytes.byteLength!==target.bytes||item.accessor!==target.accessor||item.view!==target.view)fail('decoder output mismatch');
  const pad=align4(length)-length;if(pad){chunks.push(Buffer.alloc(pad));length+=pad;}
  const view={buffer:0,byteOffset:length,byteLength:item.bytes.byteLength};
  if(item.accessor!==undefined){
   const a=doc.accessors[item.accessor];const width=byteWidths[a.componentType]*arities[a.type];
   a.bufferView=doc.bufferViews.length;a.byteOffset=0;
   doc.bufferViews.push({...view,...(target.stride&&target.stride!==width?{byteStride:target.stride}:{})});
  }else{
   const original=doc.bufferViews[item.view!];
   Object.assign(original,view);
   if(original.extensions?.[MESHOPT])remove(original,MESHOPT);
   if(original.extensions?.[MESHOPT_KHR])remove(original,MESHOPT_KHR);
  }
  chunks.push(Buffer.from(item.bytes.buffer,item.bytes.byteOffset,item.bytes.byteLength));length+=item.bytes.byteLength;
 }
 if(doc.bufferViews.some((v:any)=>v.buffer!==0))fail('unresolved fallback buffer');
 if(doc.bufferViews.length>1024)fail('decoded bufferView limit');
 doc.buffers=[{byteLength:length}];
 // Compression metadata must not survive anywhere except the declarations
 // removed below. Do not silently drop an unprocessed extension occurrence.
 const pending:unknown[]=[doc];let visited=0;
 while(pending.length){
  const value=pending.pop();
  if(!value||typeof value!=='object')continue;
  if(++visited>100000)fail('metadata complexity');
  for(const [key,child] of Object.entries(value)){if(supported.has(key))fail('unprocessed compression extension');if(child&&typeof child==='object')pending.push(child);}
 }
 for(const name of ['extensionsUsed','extensionsRequired'])if(Array.isArray(doc[name])){doc[name]=doc[name].filter((ext:string)=>!supported.has(ext));if(!doc[name].length)delete doc[name];}
 // Do not strip arbitrary nested extensions or downgrade unsupported data.
 const result=makeGlb(doc,Buffer.concat(chunks,length));
 return result;
}