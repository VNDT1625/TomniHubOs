import {KHRONOS_SCENE_REVISION,NASA_SCENE_REVISION} from './discoverySources';
export const DYNAMIC_SCENE_PACK='remote.catalog';
export const DYNAMIC_SCENE_VERSION='1.0.0';
export const MAX_DYNAMIC_SCENE_BYTES=16*1024*1024;
export const isDynamicSceneAssetId=(id:string)=>/^remote\.a[a-f0-9]{48}$/u.test(id);
export const isProviderKey=(key:string)=>/^[a-zA-Z0-9_-]{1,120}$/u.test(key);
export const safeProviderFilename=(file:string)=>/^[\p{L}\p{N}_() .-]{1,180}$/u.test(file)&&file!=='.'&&file!=='..'&&!file.startsWith('.');
export function isDynamicProviderUrl(value:string):boolean{
 try{
  const url=new URL(value);
  if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash)return false;
  const parts=url.pathname.split('/').slice(1).map(decodeURIComponent);
  if(parts.some(part=>!safeProviderFilename(part)))return false;
  if(url.hostname==='api.polyhaven.com')return parts.length===2&&parts[0]==='files'&&isProviderKey(parts[1]);
  if(url.hostname==='dl.polyhaven.org')return parts.length===7&&parts.slice(0,3).join('/')==='file/ph-assets/Models'&&['gltf','jpg','png'].includes(parts[3])&&(['2k','4k'].includes(parts[4])||(['8k','16k'].includes(parts[4])&&parts[3]==='gltf'&&parts[6].endsWith('.bin')))&&isProviderKey(parts[5])&&/\.(?:gltf|bin|jpg|jpeg|png)$/iu.test(parts[6]);
  if(url.hostname!=='raw.githubusercontent.com')return false;
  if(parts.slice(0,4).join('/')==='KhronosGroup/glTF-Sample-Assets/'+KHRONOS_SCENE_REVISION+'/Models')
   return isProviderKey(parts[4]??'')&&((parts.length===6&&parts[5]==='metadata.json')||(parts.length===7&&parts[5]==='glTF-Binary'&&/\.glb$/iu.test(parts[6])));
    return parts.length===6&&parts.slice(0,4).join('/')==='nasa/NASA-3D-Resources/'+NASA_SCENE_REVISION+'/3D Models'&&/\.glb$/iu.test(parts[5]);
 }catch{return false;}
}
