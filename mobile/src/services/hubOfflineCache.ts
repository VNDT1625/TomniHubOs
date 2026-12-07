import {readSecureRecord,writeSecureRecord} from './hubSecureRecord';

export const OFFLINE_SECTIONS=['devices','services','jobs','notices','models','headless','workflows','workflowEnabled','schedules','assignments','objects','catalog','releases','notes','memory','knowledge','headlessConversation'] as const;
export type OfflineSection=typeof OFFLINE_SECTIONS[number];
const allowed=new Set<string>(OFFLINE_SECTIONS);
function key(scope:string,section:OfflineSection){
  if(!scope||!allowed.has(section))throw Error('Invalid offline cache scope');
  return scope+'_cached_'+section;
}
// Cache only UI data explicitly projected by the caller, never credentials.
const writes=new Map<string,Promise<void>>();
const lastSaved=new Map<string,string>();
export async function saveOfflineSection(scope:string,section:OfflineSection,value:unknown){
  const k=key(scope,section);
  let data=value;
  if(Array.isArray(data)){
    data=data.slice(0,100);
    while(JSON.stringify(data).length>18000&&(data as unknown[]).length>0)data=(data as unknown[]).slice(0,-1);
  }
    const serialized=JSON.stringify(data);
  if(serialized===undefined)return;
  const raw=JSON.stringify({data,at:Date.now()});
  if(raw.length>19000)return;
    const next=(writes.get(k)??Promise.resolve()).catch(()=>{}).then(async()=>{if(lastSaved.get(k)===serialized&&await readSecureRecord(k)!==null)return;await writeSecureRecord(k,raw);lastSaved.set(k,serialized);if(lastSaved.size>128)lastSaved.delete(lastSaved.keys().next().value!);});
  writes.set(k,next);
  try{await next;}finally{if(writes.get(k)===next)writes.delete(k);}
}
export async function readOfflineSection(scope:string,section:OfflineSection):Promise<unknown>{
  const k=key(scope,section);
  await writes.get(k)?.catch(()=>{});
  const raw=await readSecureRecord(k);
  if(raw===null)return undefined;
  const saved=JSON.parse(raw);
  if(!saved||typeof saved.at!=='number'||!Object.prototype.hasOwnProperty.call(saved,'data'))throw Error('Invalid cached section');
  return saved.data;
}
export async function readOfflineSnapshot(scope:string){
  const entries=await Promise.all(OFFLINE_SECTIONS.map(async section=>[section,await readOfflineSection(scope,section).catch(()=>undefined)] as const));
  return Object.fromEntries(entries) as Partial<Record<OfflineSection,unknown>>;
}
