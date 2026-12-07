import axios from 'axios';
import type {HubObject} from './hubCloud';
import * as SecureStore from 'expo-secure-store';
import {protectUploadStaging} from './hubBackupPolicy';
import {resumeVerifiedDownload,type RangePort} from './hubRangeDownload';

const MAX_BYTES=16*1024*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type DownloadPort={
  get:(url:string,access:string)=>Promise<ArrayBuffer>;
  hash:(bytes:Uint8Array)=>Promise<string>;
    save:(name:string,bytes:Uint8Array)=>Promise<void>;
  range?:(scope:string,object:HubObject,access:string)=>Promise<RangePort>;
};
function downloadUrl(object:HubObject){
  const url=new URL(process.env.EXPO_PUBLIC_TOMNY_HUB_URL||'');
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('HTTPS origin required');
  if(!object||object.state!=='ready'||typeof object.id!=='string'||!UUID.test(object.id)||typeof object.name!=='string'||!object.name.trim()||object.name.length>160||!Number.isSafeInteger(object.size)||object.size<1||object.size>MAX_BYTES||typeof object.sha256!=='string'||!/^[a-f0-9]{64}$/.test(object.sha256))throw Error('Invalid file metadata');
  return url.origin+'/v1/workspace/objects/'+object.id;
}
export function safeDownloadName(value:string){
  const name=value.trim().replace(/[^a-zA-Z0-9._ -]/g,'_').replace(/^\.+/,'').slice(0,160);
  return name||'tomny-file.bin';
}
async function nativePort():Promise<DownloadPort>{
  const {File,Directory,Paths}=await import('expo-file-system');
  const Sharing=await import('expo-sharing');
  const Crypto=await import('expo-crypto');
    return {
    range:async(scope,object,access)=>{
      const file=await stagedFile('download:'+scope+':'+object.id+':'+object.sha256);
      return {
        read:async()=>file.exists&&file.size<=MAX_BYTES?file.bytes():null,
        clear:async()=>{if(file.exists)file.delete();},
        write:async bytes=>{
          const prior=file.exists&&file.size<=MAX_BYTES?await file.bytes():null;
          if(prior&&prior.length<=bytes.length&&prior.every((v,i)=>v===bytes[i])){
            if(prior.length<bytes.length)file.write(bytes.slice(prior.length),{append:true});
          }else{file.create({overwrite:true});file.write(bytes);}
          await protectUploadStaging();
        },
        get:async(start,end,etag)=>{
          const response=await axios.get<ArrayBuffer>(downloadUrl(object),{responseType:'arraybuffer',headers:{Authorization:'Bearer '+access,Range:'bytes='+start+'-'+end,'If-Range':etag},timeout:30000,maxContentLength:MAX_BYTES});
          if(!(response.data instanceof ArrayBuffer))throw Error('Invalid binary response');
          return {status:response.status,etag:response.headers['etag'],range:response.headers['content-range'],bytes:new Uint8Array(response.data)};
        },
        hash:async bytes=>Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,Uint8Array.from(bytes))),x=>x.toString(16).padStart(2,'0')).join('')
      };
    },
    get:async(url,access)=>{
      const response=await axios.get<ArrayBuffer>(url,{responseType:'arraybuffer',headers:{Authorization:'Bearer '+access},timeout:60000,maxContentLength:MAX_BYTES});
      return response.data;
    },
    hash:async(bytes)=>Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,Uint8Array.from(bytes))),x=>x.toString(16).padStart(2,'0')).join(''),
    save:async(name,bytes)=>{
      if(!await Sharing.isAvailableAsync())throw Error('File export unavailable');
      const dir=new Directory(Paths.cache,'tomny-download-'+Crypto.randomUUID());
      dir.create();
      try{
        const file=new File(dir,name);file.create();file.write(bytes);
        await Sharing.shareAsync(file.uri,{dialogTitle:'Save Cloud file'});
      }finally{if(dir.exists)dir.delete();}
    }
  };
}
export async function downloadHubFile(access:string,object:HubObject,port?:DownloadPort){
  const url=downloadUrl(object);
  const io=port??await nativePort();
  const raw=await io.get(url,access);
  if(!(raw instanceof ArrayBuffer)||raw.byteLength!==object.size)throw Error('File size mismatch');
  const bytes=new Uint8Array(raw);
  if(await io.hash(bytes)!==object.sha256)throw Error('File checksum mismatch');
    await io.save(safeDownloadName(object.name),bytes);
}

// Durable metadata and byte staging; older mock/legacy ports can still use a full GET.
function downloadKey(scope:string){if(!scope)throw Error('Sign in first');return scope+'_download_v1';}
export async function readPendingDownload(scope:string):Promise<HubObject|null>{
  const raw=await SecureStore.getItemAsync(downloadKey(scope),uploadOptions);
  if(raw===null)return null;
  const object=JSON.parse(raw);downloadUrl(object);return object;
}
const downloading=new Set<string>();
export async function downloadPersistentHubFile(scope:string,access:string,object:HubObject,port?:DownloadPort,onProgress?:(bytes:number)=>void){
  const key=downloadKey(scope);
  if(downloading.has(key))throw Error('Download already running');
  downloading.add(key);
  try{
    downloadUrl(object);
    const old=await readPendingDownload(scope);
    if(old&&(old.id!==object.id||old.sha256!==object.sha256||old.size!==object.size))throw Error('Resume the saved download first');
    const raw=JSON.stringify({id:object.id,name:object.name,size:object.size,sha256:object.sha256,state:object.state});
    if(!old){await SecureStore.setItemAsync(key,raw,uploadOptions);if(await SecureStore.getItemAsync(key,uploadOptions)!==raw)throw Error('Download state was not saved');}
        const io=port??await nativePort();
    const target=old??object;
    if(io.range){
      const part=await io.range(scope,target,access);
      const bytes=await resumeVerifiedDownload(target.size,target.sha256,part,onProgress);
      await io.save(safeDownloadName(target.name),bytes);
      await part.clear();
    }else await downloadHubFile(access,target,io);
    await SecureStore.deleteItemAsync(key,uploadOptions);
  }finally{downloading.delete(key);}
}
export async function discardPendingDownload(scope:string,clearPartial?:(scope:string,object:HubObject)=>Promise<void>){
  const key=downloadKey(scope);
  if(downloading.has(key))throw Error('Download already running');
    const old=await readPendingDownload(scope);
    if(old){
    if(clearPartial)await clearPartial(scope,old);
    else{
      // Cancellation removes staged bytes before clearing the only metadata pointer.
      const {Platform}=await import('react-native');
      if(Platform.OS==='ios'||Platform.OS==='android'){
        const file=await stagedFile('download:'+scope+':'+old.id+':'+old.sha256,false);
        if(file.exists)file.delete();
      }
    }
  }
  await SecureStore.deleteItemAsync(key,uploadOptions);
}
type UploadMeta={requestId:string;name:string;size:number;sha256:string};
export type PickedHubFile={name:string;bytes:Uint8Array};
export type UploadPort={
  hash:(bytes:Uint8Array)=>Promise<string>;
  id:()=>string;
  reserve:(metadata:UploadMeta)=>Promise<HubObject>;
    put:(id:string,bytes:Uint8Array)=>Promise<HubObject>;
  stage?:(scope:string,bytes:Uint8Array)=>Promise<void>;
  readStage?:(scope:string)=>Promise<Uint8Array|null>;
  removeStage?:(scope:string)=>Promise<void>;
};
const uploadOptions={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
function uploadKey(scope:string){if(!scope)throw Error('Sign in first');return scope+'_upload_v1';}
function validUploadMeta(m:UploadMeta){
  return !!m&&UUID.test(m.requestId)&&typeof m.name==='string'&&!!m.name.trim()&&m.name.length<=160&&!/[\\/\x00-\x1f\x7f]/.test(m.name)&&Number.isSafeInteger(m.size)&&m.size>0&&m.size<=MAX_BYTES&&/^[a-f0-9]{64}$/.test(m.sha256);
}
export async function readPendingUpload(scope:string):Promise<UploadMeta|null>{
  const raw=await SecureStore.getItemAsync(uploadKey(scope),uploadOptions);
  if(raw===null)return null;
  const m=JSON.parse(raw);if(!validUploadMeta(m))throw Error('Invalid saved upload');return m;
}
function sameUpload(a:UploadMeta,b:UploadMeta){return a.name===b.name&&a.size===b.size&&a.sha256===b.sha256;}
export async function pickHubFile():Promise<PickedHubFile|null>{
  const picker=await import('expo-document-picker');
    const {File,Paths}=await import('expo-file-system');
  const picked=await picker.getDocumentAsync({copyToCacheDirectory:true,multiple:false});
  if(picked.canceled)return null;
  const asset=picked.assets[0],file=new File(asset.uri);
  try{
    if(!file.exists||!file.size||file.size>MAX_BYTES)throw Error('File must be 1 byte to 16 MiB');
    return {name:asset.name,bytes:await file.bytes()};
    }finally{if(file.exists&&file.uri.startsWith(Paths.cache.uri.replace(/\/$/,'')+'/'))file.delete();}
}
// The app-private documents directory survives process death (unlike cache).
// The name is a hash of the authenticated owner/origin scope, never a user path.
async function stagedFile(scope:string,protect=true){
  const {File,Directory,Paths}=await import('expo-file-system');
  const Crypto=await import('expo-crypto');
  const name=await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,scope);
  const dir=new Directory(Paths.document,'tomny-upload-v1');
    dir.create({idempotent:true});
    if(protect)await protectUploadStaging();
  return new File(dir,name+'.bin');
}
export async function cleanupOrphanUpload(scope:string,remove?: (scope:string)=>Promise<void>){
  if(!scope||uploading.has(uploadKey(scope))||await readPendingUpload(scope))return;
  if(remove){await remove(scope);return;}
  const file=await stagedFile(scope);
  if(file.exists)file.delete();
}
export async function readStagedUpload(scope:string):Promise<PickedHubFile|null>{
  const meta=await readPendingUpload(scope);
  if(!meta)return null;
  const file=await stagedFile(scope);
  if(!file.exists||file.size!==meta.size)return null;
  return {name:meta.name,bytes:await file.bytes()};
}
async function uploadPort(access:string):Promise<UploadPort>{
  const Crypto=await import('expo-crypto');
  const u=new URL(process.env.EXPO_PUBLIC_TOMNY_HUB_URL||'');
  if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('HTTPS origin required');
  const url=u.origin+'/v1/workspace/objects';
  const headers={Authorization:'Bearer '+access};
  return {
    hash:async bytes=>Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256,Uint8Array.from(bytes))),x=>x.toString(16).padStart(2,'0')).join(''),
        id:()=>Crypto.randomUUID(),
    stage:async(scope,bytes)=>{const file=await stagedFile(scope);file.create({overwrite:true});file.write(bytes);await protectUploadStaging();},
    readStage:async scope=>{const file=await stagedFile(scope);return file.exists&&file.size>0&&file.size<=MAX_BYTES?file.bytes():null;},
    removeStage:async scope=>{const file=await stagedFile(scope);if(file.exists)file.delete();},
    reserve:async metadata=>(await axios.post(url,metadata,{headers,timeout:15000})).data,
    put:async(id,bytes)=>(await axios.put(url+'/'+id,Uint8Array.from(bytes).buffer,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(bytes.length)},timeout:60000})).data
  };
}
const uploading=new Set<string>();
export async function uploadHubFile(scope:string,access:string,file?:PickedHubFile,port?:UploadPort):Promise<HubObject>{
  const key=uploadKey(scope);
  if(uploading.has(key))throw Error('Upload already running');
  uploading.add(key);
  try{
        const io=port??await uploadPort(access);
    const old=await readPendingUpload(scope);
    let bytes=file?.bytes;
    if(!bytes&&old&&io.readStage)bytes=(await io.readStage(scope))??undefined;
    if(!bytes)throw Error('Saved file unavailable; select the original file');
    if(!bytes.length||bytes.length>MAX_BYTES)throw Error('File must be 1 byte to 16 MiB');
    const candidate={requestId:old?.requestId??io.id(),name:file?safeDownloadName(file.name):old!.name,size:bytes.length,sha256:await io.hash(bytes)};
    if(!validUploadMeta(candidate))throw Error('Invalid upload metadata');
    if(old&&!sameUpload(old,candidate))throw Error('Select the same file to resume the saved upload');
    const metadata=old??candidate;
    if(io.stage&&file){
      await io.stage(scope,bytes);
      const staged=await io.readStage?.(scope);
      if(!staged||staged.length!==metadata.size||await io.hash(staged)!==metadata.sha256)throw Error('Upload file was not saved');
      bytes=staged;
    }
    if(!old){
      const raw=JSON.stringify(metadata);
      await SecureStore.setItemAsync(key,raw,uploadOptions);
      if(await SecureStore.getItemAsync(key,uploadOptions)!==raw)throw Error('Upload metadata was not saved');
    }
    const reserved=await io.reserve(metadata);
    function verify(value:HubObject){
      if(!value||!UUID.test(value.id)||value.name!==metadata.name||value.size!==metadata.size||value.sha256!==metadata.sha256||!['pending','ready'].includes(value.state))throw Error('Invalid upload receipt');
    }
    verify(reserved);
    const result=reserved.state==='ready'?reserved:await io.put(reserved.id,bytes);
    verify(result);
    if(result.id!==reserved.id||result.state!=='ready')throw Error('Upload not confirmed');
            // Receipt is verified. Delete the manifest first so a crash never leaves a missing-file retry.
    await SecureStore.deleteItemAsync(key,uploadOptions);
    await io.removeStage?.(scope).catch(()=>{});
    return result;
  }finally{uploading.delete(key);}
}
