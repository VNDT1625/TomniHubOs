import {createHash} from 'node:crypto';
import {getHdriFile,type HdriFile,type HdriStatus,type HdriResult} from '@/common/scene3d/hdriCatalog';
import {systemEgressAuthority} from '@/process/services/security/systemEgressAuthority';
import {publishSceneEnvironment,revokeSceneAssets,startSceneAssetServer} from './sceneAssetServer';

const MAX_ACTIVE_BYTES=48*1024*1024;
const MAX_REQUESTS=32;
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9_-]{16,80}$/u.test(id);
type Shared={file:HdriFile;refs:number;loaded:number;controller:AbortController;promise:Promise<Buffer>;phase:HdriStatus['phase']};
type Lease={shared:Shared;urls:Record<string,string>};
/** Header and digest are checked before any decoded texture reaches WebGL. */
export function validateHdri(bytes:Buffer,file:HdriFile):boolean{
 if(bytes.length!==file.bytes||createHash('sha256').update(bytes).digest('hex')!==file.sha256)return false;
 const header=bytes.subarray(0,1024).toString('ascii');
 return /^#\?RADIANCE\r?\n/u.test(header)&&header.includes('FORMAT=32-bit_rle_rgbe')&&header.includes('-Y '+file.height+' +X '+file.width+'\n');
}
export class HdriService{
 private readonly requests=new Map<string,Lease>();
 private readonly shared=new Map<string,Shared>();
 constructor(private readonly fetchImpl:typeof fetch=fetch){}
 private async download(state:Shared):Promise<Buffer>{
  const {file,controller}=state;
  if(process.env.TOMNI_SCENE_OFFLINE==='1')throw new Error('Offline');
  if(systemEgressAuthority.authorize({egressClass:'reviewed-scene-hdri',destination:file.url}).decision!=='allow')throw new Error('HDRI denied');
  const timer=setTimeout(()=>controller.abort(),30000);
  try{
   const response=await this.fetchImpl(file.url,{signal:controller.signal,redirect:'error',headers:{'User-Agent':'Tomny-SceneAssets/1.0',Accept:'application/octet-stream'}});
   if(!response.ok||!response.body)throw new Error('HDRI unavailable');
   const reader=response.body.getReader(),out=Buffer.alloc(file.bytes);
   try{
    while(true){const {done,value}=await reader.read();if(done)break;if(controller.signal.aborted||state.loaded+value.byteLength>file.bytes)throw new Error('HDRI size mismatch');out.set(value,state.loaded);state.loaded+=value.byteLength;}
   }finally{await reader.cancel().catch(()=>{});}
   if(!validateHdri(out,file))throw new Error('HDRI integrity mismatch');
   state.phase='ready';return out;
  }finally{clearTimeout(timer);}
 }
 async resolve(requestId:unknown,profile:unknown,resolution:unknown):Promise<HdriResult>{
  const file=getHdriFile(profile,resolution);
  if(!validId(requestId)||!file||this.requests.has(requestId)||this.requests.size>=MAX_REQUESTS)return null;
  let state=this.shared.get(file.id);
  if(!state){
   if([...this.shared.values()].reduce((sum,s)=>sum+s.file.bytes,0)+file.bytes>MAX_ACTIVE_BYTES)return null;
   const next:Shared={file,refs:0,loaded:0,controller:new AbortController(),promise:null!,phase:'loading'};
   next.promise=this.download(next).catch(error=>{next.phase='error';throw error;});
   this.shared.set(file.id,next);state=next;
  }
  state.refs++;
  const lease:Lease={shared:state,urls:{}};this.requests.set(requestId,lease);
  try{
   const bytes=await state.promise;
   if(this.requests.get(requestId)!==lease)return null;
   await startSceneAssetServer();
   if(this.requests.get(requestId)!==lease)return null;
   const url=publishSceneEnvironment(file.id,bytes);
   if(!url)throw new Error('Publication failed');
   lease.urls={[file.id]:url};
   return {url,bytes:file.bytes,title:file.title,credit:file.credit,sourceUrl:file.sourceUrl};
  }catch{if(this.requests.get(requestId)===lease)this.release(requestId);return null;}
 }
 progress(requestId:unknown):HdriStatus|null{
  if(!validId(requestId))return null;const state=this.requests.get(requestId)?.shared;
  return state?{phase:state.phase,loaded:state.loaded,total:state.file.bytes}:null;
 }
 release(requestId:unknown):void{
  if(!validId(requestId))return;const lease=this.requests.get(requestId);if(!lease)return;
  this.requests.delete(requestId);revokeSceneAssets(lease.urls);
  if(--lease.shared.refs===0){lease.shared.controller.abort();if(this.shared.get(lease.shared.file.id)===lease.shared)this.shared.delete(lease.shared.file.id);}
 }
 stats(){return {requests:this.requests.size,files:this.shared.size,bytes:[...this.shared.values()].reduce((sum,s)=>sum+s.loaded,0)};}
}
export const sceneHdriService=new HdriService();
