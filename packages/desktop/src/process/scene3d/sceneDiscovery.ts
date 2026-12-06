import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {getPlatformServices} from '@/common/platform';
import {DEV_SCENE_CATALOG,findSceneAsset} from '@/common/scene3d/catalog';
import {findSceneRemoteSource} from '@/common/scene3d/remoteSources';
import {SCENE_DISCOVERY_SOURCES,SCENE_DISCOVERY_CREDIT,NASA_SCENE_REVISION,KHRONOS_SCENE_REVISION,type SceneDiscoveryProvider} from '@/common/scene3d/discoverySources';
import {systemEgressAuthority} from '@/process/services/security/systemEgressAuthority';
import {parseScene3DSpec} from '@/common/scene3d/sceneSpec';
import {getDynamicSceneModels,type DynamicSceneModels} from './dynamicSceneModels';

const MAX_METADATA=16*1024*1024;
const TTL=24*60*60*1000;
const providers=Object.keys(SCENE_DISCOVERY_SOURCES) as SceneDiscoveryProvider[];
type ModelRecord={id:string;name:string;provider:SceneDiscoveryProvider;tags:string[];description?:string;license:string;sourceUrl:string;bytes?:number;assetId?:string;modelFile?:string;blobSha?:string;availability:'ready'|'review-required'|'check-on-load'};
type Snapshot={at:number;rows:ModelRecord[]};
type SourceState={provider:SceneDiscoveryProvider;count:number;state:'fresh'|'cached'|'stale'|'unavailable'};
const clean=(value:unknown,max:number):string=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/gu,' ').trim().slice(0,max):'';
const record=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
const labels=(value:unknown):string[]=>Array.isArray(value)?value.slice(0,24).map(item=>clean(item,70)).filter(Boolean):[];
const number=(v:unknown):number|undefined=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0?v:undefined;
const titleCase=(value:string)=>value.replace(/([a-z0-9])([A-Z])/gu,'$1 $2').replace(/_/gu,' ');
const readyRows=():ModelRecord[]=>DEV_SCENE_CATALOG.assets.flatMap(entry=>{
 const source=findSceneRemoteSource(entry.id,entry.version);
 if(!source||!entry.reference)return [];
 return [{id:'tomny:'+entry.id,name:entry.reference.title,provider:source.provider as SceneDiscoveryProvider,tags:[...(entry.tags??[])],license:entry.license??'Review required',sourceUrl:entry.reference.sourceUrl,bytes:source.bytes,assetId:entry.id,availability:'ready'}];
});
export function parseSceneDiscovery(provider:SceneDiscoveryProvider,raw:unknown):ModelRecord[]{
 const rows:ModelRecord[]=[];
 if(provider==='NASA'){
  const tree=record(raw);
  if(!tree||tree.truncated===true||tree.sha!==NASA_SCENE_REVISION||!Array.isArray(tree.tree))throw new Error('Invalid or incomplete NASA index');
  for(const value of tree.tree.slice(0,50000)){
   const item=record(value);const file=clean(item?.path,450);
   if(item?.type!=='blob'||!file.startsWith('3D Models/')||!file.toLowerCase().endsWith('.glb')||file.split('/').some(seg=>seg==='..'||seg==='.')||!number(item.size))continue;
   const name=titleCase(file.split('/').at(-1)!.slice(0,-4));
   rows.push({id:'nasa:'+file,name,provider,tags:['space','NASA'],license:'NASA media usage; informational reference, check on load',sourceUrl:'https://github.com/nasa/NASA-3D-Resources/blob/'+NASA_SCENE_REVISION+'/'+file.split('/').map(encodeURIComponent).join('/'),bytes:number(item.size),blobSha:clean(item.sha,40),availability:'check-on-load'});
  }
 }else if(provider==='Khronos'){
  if(!Array.isArray(raw))throw new Error('Invalid Khronos index');
  for(const value of raw.slice(0,5000)){
   const item=record(value);const key=clean(item?.name,120);const name=clean(item?.label,160)||titleCase(key);
   if(!key||!/^[-\p{L}\p{N}_❤♻]+$/u.test(key)||!record(item?.variants)||!Object.hasOwn(record(item?.variants)!,'glTF-Binary'))continue;
   rows.push({id:'khronos:'+key,name,provider,tags:labels(item?.tags),license:'Per-model license checked automatically on selection',sourceUrl:'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/'+KHRONOS_SCENE_REVISION+'/Models/'+encodeURIComponent(key),modelFile:clean(record(item.variants)?.['glTF-Binary'],180),availability:'check-on-load'});
  }
 }else{
  const list=record(raw);if(!list)throw new Error('Invalid Poly Haven index');
  for(const [key,value] of Object.entries(list).slice(0,10000)){
   const item=record(value);const name=clean(item?.name,160);
   if(!/^[a-zA-Z0-9_-]{1,120}$/u.test(key)||!name||item?.type!==2)continue;
   rows.push({id:'polyhaven:'+key,name,provider,tags:[...labels(item.categories),...labels(item.tags)].slice(0,24),description:clean(item.description,320),license:'CC0; glTF 2K compatibility checked on load',sourceUrl:'https://polyhaven.com/a/'+encodeURIComponent(key),availability:'check-on-load'});
  }
 }
 if(!rows.length)throw new Error('Empty source index');
 return [...new Map(rows.map(row=>[row.id,row])).values()];
}
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/gu,'d').replace(/[^a-z0-9]+/gu,' ').trim();
const aliases:Record<string,string>={
 'ten lua':'rocket saturn','ve tinh':'satellite','tau vu tru':'spacecraft shuttle','kinh vien vong':'telescope hubble','qua bo':'avocado','trai bo':'avocado','ghe':'chair','ban':'table','xe hoi':'car','o to':'car','dong vat':'animal','ca':'fish','den':'lamp lantern','binh nuoc':'water bottle','may bay':'airplane aircraft','tau':'ship','khung long':'dinosaur','trai dat':'earth','mat trang':'moon'
};
function terms(query:string):string[]{
 const normalized=fold(query);const expanded=Object.entries(aliases).filter(([phrase])=>(' '+normalized+' ').includes(' '+phrase+' ')).map(([,value])=>value);
 return [...new Set([...normalized.split(' '),...expanded.flatMap(s=>s.split(' '))].filter(s=>s.length>1))].slice(0,30);
}
export function rankSceneModels(rows:readonly ModelRecord[],query:string,limit=10,readyOnly=false,provider?:SceneDiscoveryProvider):ModelRecord[]{
 const tokens=terms(query);if(!tokens.length)return [];
 const phrase=fold(query);
 return rows.filter(row=>(!readyOnly||row.availability==='ready')&&(!provider||row.provider===provider)).map(row=>{
  const name=fold(row.name), tags=fold(row.tags.join(' ')), desc=fold(row.description??'');
  let score=name===phrase?30:name.includes(phrase)?12:0;
  for(const token of tokens)score+=name.split(' ').includes(token)?8:name.includes(token)?4:tags.split(' ').includes(token)?3:desc.split(' ').includes(token)?1:0;
  return {row,score};
 }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||Number(b.row.availability==='ready')-Number(a.row.availability==='ready')||a.row.name.localeCompare(b.row.name)).slice(0,Math.max(1,Math.min(20,Math.floor(limit)))).map(x=>x.row);
}
async function fetchMetadata(provider:SceneDiscoveryProvider,fetchImpl:typeof fetch):Promise<unknown>{
 const url=SCENE_DISCOVERY_SOURCES[provider];
 if(systemEgressAuthority.authorize({egressClass:'scene-model-metadata',destination:url}).decision!=='allow')throw new Error('Metadata source denied');
 const abort=new AbortController();const timer=setTimeout(()=>abort.abort(),12000);
 try{
  const res=await fetchImpl(url,{redirect:'error',signal:abort.signal,headers:{'User-Agent':'Tomny-SceneAssets/1.0','Accept':'application/json'}});
  if(!res.ok||!res.body||Number(res.headers.get('content-length')??0)>MAX_METADATA)throw new Error('Metadata unavailable');
  const reader=res.body.getReader();const chunks:Uint8Array[]=[];let length=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>MAX_METADATA)throw new Error('Metadata too large');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});}
  return JSON.parse(Buffer.concat(chunks,length).toString('utf8'));
 }finally{clearTimeout(timer);}
}
export class SceneDiscoveryService{
 private snapshots=new Map<SceneDiscoveryProvider,Snapshot>();
 private retryAfter=new Map<SceneDiscoveryProvider,number>();
 private running:Promise<SourceState[]>|undefined;
 constructor(private readonly directory:string,private readonly fetchImpl:typeof fetch=fetch){}
 private file(provider:SceneDiscoveryProvider){return path.join(this.directory,provider==='NASA'?'nasa.json':provider==='Khronos'?'khronos.json':'polyhaven.json');}
 private async load(provider:SceneDiscoveryProvider):Promise<Snapshot|undefined>{
  if(this.snapshots.has(provider))return this.snapshots.get(provider);
  try{
   const raw=await readFile(this.file(provider));if(raw.byteLength>MAX_METADATA+1024)return undefined;
   const stored=JSON.parse(raw.toString('utf8'));
   if(!Number.isFinite(stored.at)||stored.at>Date.now()+60000)return undefined;
   const snapshot={at:stored.at,rows:parseSceneDiscovery(provider,stored.data)};this.snapshots.set(provider,snapshot);return snapshot;
  }catch{return undefined;}
 }
 async sync(force=false):Promise<SourceState[]>{
  if(this.running)return this.running;
  this.running=Promise.all(providers.map(async(provider):Promise<SourceState>=>{
   const previous=await this.load(provider);
   if(!force&&previous&&Date.now()-previous.at<TTL)return {provider,count:previous.rows.length,state:'cached'};
   if(!force&&(this.retryAfter.get(provider)??0)>Date.now())return {provider,count:previous?.rows.length??0,state:previous?'stale':'unavailable'};
   try{
    const data=await fetchMetadata(provider,this.fetchImpl);
    const rows=parseSceneDiscovery(provider,data);const at=Date.now();
    this.snapshots.set(provider,{at,rows});this.retryAfter.delete(provider);
    try{await mkdir(this.directory,{recursive:true});const file=this.file(provider);const tmp=file+'.tmp';await writeFile(tmp,JSON.stringify({at,data}),'utf8');await rename(tmp,file);}catch{/* metadata is still usable for this run */}
    return {provider,count:rows.length,state:'fresh'};
   }catch{this.retryAfter.set(provider,Date.now()+5*60*1000);return {provider,count:previous?.rows.length??0,state:previous?'stale':'unavailable'};}
  })).finally(()=>{this.running=undefined;});
  return this.running;
 }
 private all():ModelRecord[]{
  const ready=readyRows();
  const candidate=[...this.snapshots.values()].flatMap(s=>s.rows);
  // Verified catalog identities win over their matching discovery entries.
  const reviewed=new Set(ready.map(r=>r.provider+':'+fold(r.name)));
  return [...ready,...candidate.filter(r=>!reviewed.has(r.provider+':'+fold(r.name)))];
 }
 async search(query:string,options:{limit?:number;readyOnly?:boolean;provider?:SceneDiscoveryProvider}={}){
  const sources=await this.sync();
  const rows=this.all();
  const results=rankSceneModels(rows,query,options.limit??10,options.readyOnly??false,options.provider);
  return {results,sources,reviewedCount:readyRows().length,credit:SCENE_DISCOVERY_CREDIT,note:'Ready records have preverified asset IDs. For check-on-load records call load_3d_model with their exact discovery ID; host checks source metadata, licenses, and issues a scene ID. Geometry is verified when the renderer loads. Do not invent IDs or substitute objects.'};
 }
   /** One catalog synchronization for an entire composition, not one per object.
   * Auto-selection is deliberately limited to an unambiguous exact name.
   */
  async searchMany(queries:readonly string[],options:{limit?:number;readyOnly?:boolean;provider?:SceneDiscoveryProvider}={}){
   if(queries.length<1||queries.length>6||queries.some(q=>!q.trim()||q.length>200))throw new Error('Invalid scene model queries');
   const sources=await this.sync(),rows=this.all();
   const groups=queries.map(query=>{
    const exact=rows.filter(row=>fold(row.name)===fold(query)&&row.availability!=='review-required'&&(!options.readyOnly||row.availability==='ready')&&(!options.provider||row.provider===options.provider));
    return {query,results:rankSceneModels(rows,query,options.limit??5,options.readyOnly??false,options.provider),selection:exact.length===1?'exact':'choose',...(exact.length===1?{selectedId:exact[0].id}:{})};
   });
   const selectedIds=groups.map(group=>group.selectedId);
   return {groups,sources,...(selectedIds.every((id):id is string=>typeof id==='string')?{selectedIds:[...new Set(selectedIds)]}:{}),credit:SCENE_DISCOVERY_CREDIT,note:'selectedIds exists only if every query has a unique exact match. For choose, inspect candidates and choose exact IDs; never select by rank alone.'};
  }
  async info(id:string){
  await this.sync();
    return this.all().find(row=>row.id===id)??null;
 }
 async prepare(id:string,dynamic:DynamicSceneModels=getDynamicSceneModels()){
  const ready=prepareDiscoveredScene(id);
  if(ready.status==='prepared')return ready;
    if(!/^(?:nasa|khronos|polyhaven):/u.test(id))return {status:'unavailable',note:'Mã mô hình không có trong danh mục.'};
  const candidate=await this.info(id);
  if(!candidate||candidate.availability!=='check-on-load')return {status:'unavailable',note:'Không tìm thấy mô hình trong danh mục nguồn.'};
  try{
   const admitted=await dynamic.admit(candidate);
   const model={...candidate,assetId:admitted.id,license:admitted.license,availability:'check-on-load' as const};
   const scene=parseScene3DSpec({title:model.name,durationSec:6,environment:{preset:model.provider==='NASA'?'space':'lab',grid:false},assets:[{id:'object',asset:admitted.id,at:[0,0,0],rotation:[0,0,0],scale:[1,1,1],label:model.name.slice(0,70)}],camera:[{at:0,mode:'orbit',yawDeg:35,pitchDeg:20,distance:5}],fallbackText:model.name+' · '+admitted.reference.credit});
   if(!scene)return {status:'error',note:'Scene validation failed'};
   return {status:'prepared',note:'Metadata checked; emit the validated Rich UI block. Model bytes and safety are checked at scene load. No download or visual verification has happened yet.',model,block:{type:'scene3d',engine:'assets',...scene}};
  }catch(error){const message=error instanceof Error?error.message:'';return {status:'unavailable',note:/^(?:Thiếu|Không|Nguồn|Mô hình|Giấy phép|Mã |Quá nhiều)/u.test(message)?message:'Không thể xác thực mô hình từ nguồn. Không dùng mô hình thay thế.'};}
 }
}
let service:SceneDiscoveryService|undefined;
export const getSceneDiscovery=()=>service??=new SceneDiscoveryService(path.join(getPlatformServices().paths.getDataDir(),'scene-discovery'));
/** Prepare a scene for the normal renderer lifecycle. No duplicate download or global deletion by the agent. */
export function prepareDiscoveredScene(id:string){
 const model=readyRows().find(row=>row.id===id||row.assetId===id);
 if(!model?.assetId)return {status:'review-required',note:'No verified scene asset for this ID. Never substitute a generic primitive.'};
 const entry=findSceneAsset(DEV_SCENE_CATALOG,model.assetId)!;
 const scene=parseScene3DSpec({title:model.name,durationSec:6,environment:{preset:entry.pack.startsWith('space.')?'space':'lab',grid:false},assets:[{id:'object',asset:model.assetId,at:[0,0,0],rotation:[0,0,0],scale:[1,1,1],label:model.name}],camera:[{at:0,mode:'orbit',yawDeg:35,pitchDeg:20,distance:Math.max(5,Math.min(30,(entry.reference?.fitHeight??1)*2.5))}],fallbackText:model.name+' · '+entry.reference?.credit});
 if(!scene)return {status:'error',note:'Scene validation failed'};
 return {status:'prepared',note:'Emit the validated block in the normal Rich UI response. The scene itself downloads, displays progress, and releases files when closed. No model bytes have been downloaded by this tool.',model,block:{type:'scene3d',engine:'assets',...scene}};
}
