import * as SecureStore from 'expo-secure-store';

const options={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
const CHUNK=480,MAX_CHUNKS=40;
type Pointer={slot:'a'|'b';count:number};
function pointer(raw:string|null):Pointer|null{
  if(raw===null)return null;
  const p=JSON.parse(raw);
  if(!p||!['a','b'].includes(p.slot)||!Number.isInteger(p.count)||p.count<1||p.count>MAX_CHUNKS)throw Error('Invalid secure record manifest');
  return p;
}
function marker(key:string){return key+'_record_v2';}
function chunkKey(key:string,slot:string,i:number){return key+'_record_'+slot+'_'+i;}
// Caller serializes mutations by key. Previous committed record remains valid until pointer switches.
export async function readSecureRecord(key:string):Promise<string|null>{
  const p=pointer(await SecureStore.getItemAsync(marker(key),options));
  if(!p)return SecureStore.getItemAsync(key,options); // legacy raw record
  const parts=await Promise.all(Array.from({length:p.count},(_,i)=>SecureStore.getItemAsync(chunkKey(key,p.slot,i),options)));
  if(parts.some(x=>x===null||x.length>CHUNK))throw Error('Incomplete secure record');
  return parts.join('');
}
export async function writeSecureRecord(key:string,value:string){
  if(typeof value!=='string'||!value||value.length>CHUNK*MAX_CHUNKS-100)throw Error('Secure record too large');
  const previous=pointer(await SecureStore.getItemAsync(marker(key),options));
  const slot=previous?.slot==='a'?'b':'a';
  const chunks:string[]=[];let part='';
  for(const c of value){if(part.length+c.length>CHUNK){chunks.push(part);part='';}part+=c;}
  if(part)chunks.push(part);
  if(chunks.length>MAX_CHUNKS)throw Error('Secure record too large');
  for(let i=0;i<chunks.length;i++){
    const k=chunkKey(key,slot,i);
    await SecureStore.setItemAsync(k,chunks[i],options);
    if(await SecureStore.getItemAsync(k,options)!==chunks[i])throw Error('Secure record was not saved');
  }
  const raw=JSON.stringify({slot,count:chunks.length});
  await SecureStore.setItemAsync(marker(key),raw,options);
  if(await SecureStore.getItemAsync(marker(key),options)!==raw)throw Error('Secure record was not saved');
  await SecureStore.deleteItemAsync(key,options).catch(()=>{});
  if(previous)for(let i=0;i<previous.count;i++)await SecureStore.deleteItemAsync(chunkKey(key,previous.slot,i),options).catch(()=>{});
}
export async function deleteSecureRecord(key:string){
  // Never resurrect a legacy record when removing the pointer.
  await SecureStore.deleteItemAsync(key,options);
  await SecureStore.deleteItemAsync(marker(key),options);
  for(const slot of ['a','b'])for(let i=0;i<MAX_CHUNKS;i++)await SecureStore.deleteItemAsync(chunkKey(key,slot,i),options).catch(()=>{});
}
