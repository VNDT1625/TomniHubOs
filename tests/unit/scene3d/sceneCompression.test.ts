import {existsSync,readFileSync} from 'node:fs';
import {describe,it,expect} from 'vitest';
import {expandSceneCompression,normalizeSceneTextureFallback} from '@/process/scene3d/sceneCompression';
import {validateDynamicGeometry} from '@/process/scene3d/dynamicSceneModels';
import {validateGlbSafety} from '@/process/scene3d/glbSafety';

// CC0: Arseny Kapoulkine, Khronos MeshoptCubeTest (pinned model revision).
// https://github.com/KhronosGroup/glTF-Sample-Assets/tree/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/MeshoptCubeTest
// Exact compressed interleaved cube vertex and index slices and plain equivalents.
const vertex=Buffer.from('oAAAAAUAwDMz///////z8wAA////////AAAABQzMAMD/////DMwAAP///wAAAAUz88wM///////////AwAAA//8BAMDAAAT+BQAAwMD+BMAAAAD+BMDAAAD+BAAFAADAwP3+wMAAAP3+BQDAAAD+wMAAAP3+AQDAwMD+/f4AAAAAAAAAAAAAAAAAAAAAPwAAAL8AAAC/fwAAAP+AgP8=','base64');
const index=Buffer.from('0QAIAgIMAggIAgIMAggIAgIMAggIAgIMAggIAgIMAggIAgIMAgAAAAA=','base64');
const rawVertex=Buffer.from('AAAAPwAAAL8AAAC/fwAAAP+AgP8AAAA/AAAAvwAAAD9/AAAA/4CA/wAAAD8AAAA/AAAAP38AAAD/gID/AAAAPwAAAD8AAAC/fwAAAP+AgP8AAAC/AAAAvwAAAD+BAAAA/////wAAAL8AAAC/AAAAv4EAAAD/////AAAAvwAAAD8AAAC/gQAAAP////8AAAC/AAAAPwAAAD+BAAAA/////wAAAL8AAAA/AAAAvwB/AACA/4D/AAAAPwAAAD8AAAC/AH8AAID/gP8AAAA/AAAAPwAAAD8AfwAAgP+A/wAAAL8AAAA/AAAAPwB/AACA/4D/AAAAvwAAAL8AAAA/AIEAAP////8AAAA/AAAAvwAAAD8AgQAA/////wAAAD8AAAC/AAAAvwCBAAD/////AAAAvwAAAL8AAAC/AIEAAP////8AAAA/AAAAvwAAAD8AAH8AgID//wAAAL8AAAC/AAAAPwAAfwCAgP//AAAAvwAAAD8AAAA/AAB/AICA//8AAAA/AAAAPwAAAD8AAH8AgID//wAAAL8AAAC/AAAAvwAAgQD/////AAAAPwAAAL8AAAC/AACBAP////8AAAA/AAAAPwAAAL8AAIEA/////wAAAL8AAAA/AAAAvwAAgQD/////','base64');
const rawIndex=Buffer.from('AAACAAEAAAADAAIABAAGAAUABAAHAAYACAAKAAkACAALAAoADAAOAA0ADAAPAA4AEAASABEAEAATABIAFAAWABUAFAAXABYA','base64');
const glb=(doc:any,bin:Buffer)=>{
 const j=Buffer.from(JSON.stringify(doc));
 const json=Buffer.alloc(Math.ceil(j.length/4)*4,32);j.copy(json);
 const b=Buffer.alloc(Math.ceil(bin.length/4)*4);bin.copy(b);
 const head=Buffer.alloc(20);head.writeUInt32LE(0x46546c67);head.writeUInt32LE(2,4);head.writeUInt32LE(28+json.length+b.length,8);head.writeUInt32LE(json.length,12);head.writeUInt32LE(0x4e4f534a,16);
 const bh=Buffer.alloc(8);bh.writeUInt32LE(b.length);bh.writeUInt32LE(0x004e4942,4);return Buffer.concat([head,json,bh,b]);
};
const unpack=(bytes:Buffer)=>{const n=bytes.readUInt32LE(12);return {doc:JSON.parse(bytes.subarray(20,20+n).toString()),bin:bytes.subarray(28+n)};};
const fixture=(ext:string)=>{
 const offset=Math.ceil(vertex.length/4)*4;
 const bin=Buffer.concat([vertex,Buffer.alloc(offset-vertex.length),index]);
 const doc={asset:{version:'2.0'},extensionsUsed:[ext,'KHR_mesh_quantization'],extensionsRequired:[ext,'KHR_mesh_quantization'],buffers:[{byteLength:bin.length},{byteLength:552,extensions:{[ext]:{fallback:true}}}],bufferViews:[
  {buffer:1,byteOffset:0,byteLength:480,byteStride:20,target:34962,extensions:{[ext]:{buffer:0,byteOffset:0,byteLength:vertex.length,byteStride:20,count:24,mode:'ATTRIBUTES'}}},
  {buffer:1,byteOffset:480,byteLength:72,target:34963,extensions:{[ext]:{buffer:0,byteOffset:offset,byteLength:index.length,byteStride:2,count:36,mode:'INDICES'}}}],
 accessors:[{bufferView:0,componentType:5126,count:24,type:'VEC3',min:[-.5,-.5,-.5],max:[.5,.5,.5]},{bufferView:0,byteOffset:12,componentType:5120,normalized:true,count:24,type:'VEC3'},{bufferView:0,byteOffset:16,componentType:5121,normalized:true,count:24,type:'VEC4'},{bufferView:1,componentType:5123,count:36,type:'SCALAR'}],
 meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,COLOR_0:2},indices:3,mode:4}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};
 return {doc,bin};
};
describe('remote scene geometry compression',()=>{
 it('normalizes only optional embedded WebP with a standard fallback',()=>{
  const {doc,bin}=fixture('EXT_meshopt_compression');
  const input={...doc,extensionsUsed:['EXT_texture_webp'],extensionsRequired:[],images:[{mimeType:'image/jpeg',bufferView:0},{mimeType:'image/webp',bufferView:1}],textures:[{source:0,extensions:{EXT_texture_webp:{source:1}}}]};
  const output=normalizeSceneTextureFallback(glb(input,bin));
  expect(unpack(output).doc.textures).toEqual([{source:0}]);
  expect(unpack(output).bin).toEqual(unpack(glb(input,bin)).bin);
  expect(()=>normalizeSceneTextureFallback(glb({...input,extensionsRequired:['EXT_texture_webp']},bin))).toThrow();
  expect(()=>normalizeSceneTextureFallback(glb({...input,textures:[{extensions:{EXT_texture_webp:{source:1}}}]},bin))).toThrow();
  expect(()=>normalizeSceneTextureFallback(glb({...input,extras:{EXT_texture_webp:{source:1}}},bin))).toThrow();
 });
 for(const ext of ['KHR_meshopt_compression','EXT_meshopt_compression']){
  it('decodes '+ext+' with byte-identical attributes and indices',async()=>{
   const {doc,bin}=fixture(ext);
   const expanded=await expandSceneCompression(glb(doc,bin));
   const result=unpack(expanded);
   expect(result.doc.extensionsUsed).toEqual(['KHR_mesh_quantization']);
   expect(result.doc.buffers).toHaveLength(1);
   const [v,i]=result.doc.bufferViews;
   expect(result.bin.subarray(v.byteOffset,v.byteOffset+v.byteLength)).toEqual(rawVertex);
   expect(result.bin.subarray(i.byteOffset,i.byteOffset+i.byteLength)).toEqual(rawIndex);
   expect(validateDynamicGeometry(expanded,'Khronos')).toBe(12);
  });
 }
 it('rejects invalid compression ranges and declared expansion bombs before decoding',async()=>{
  const ext='EXT_meshopt_compression';
  const a=fixture(ext);
  a.doc.bufferViews[0].extensions[ext].byteOffset=99999;
  await expect(expandSceneCompression(glb(a.doc,a.bin))).rejects.toThrow();
  const b=fixture(ext);
  b.doc.bufferViews[0].extensions[ext].count=900000;
  b.doc.bufferViews[0].byteLength=18000000;
  await expect(expandSceneCompression(glb(b.doc,b.bin))).rejects.toThrow();
  const c=fixture(ext);
  c.bin.fill(0);
  await expect(expandSceneCompression(glb(c.doc,c.bin))).rejects.toThrow();
 });
 it.skipIf(!existsSync('.tmp/nasa-iss-a.glb'))('decodes the actual compressed NASA ISS deterministically, preserving every triangle',async()=>{
  const raw=readFileSync('.tmp/nasa-iss-a.glb');
  expect(validateGlbSafety(raw).ok).toBe(false);
  const expanded=await expandSceneCompression(raw);
  expect(validateDynamicGeometry(expanded,'NASA')).toBe(6642);
  expect(await expandSceneCompression(raw)).toEqual(expanded);
  expect(await expandSceneCompression(expanded)).toEqual(expanded);
  const original=unpack(raw);original.doc.accessors[0].count++;
  await expect(expandSceneCompression(glb(original.doc,original.bin))).rejects.toThrow();
 },20000);
});
