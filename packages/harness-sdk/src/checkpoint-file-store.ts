/** Local development host store. Trusted private directory; no credentials/content in checkpoints.
 * One immutable file per revision. Atomic exclusive hard link implements CAS
 * without a stale lock file when the host crashes. Never auto-repair corruption.
 * NTFS/POSIX local disks only; not network FS. Production Main/cloud need an
 * authenticated, owner-scoped broker store with execution fencing.
 */
import {mkdir,readdir,readFile,open,link,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {validateCheckpoint,type Checkpoint,type CheckpointStore} from './checkpoint';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function errno(e:unknown,code:string){return !!e&&typeof e==='object'&&'code' in e&&e.code===code;}
export class FileCheckpointStore implements CheckpointStore{
 private readonly root:string;
 constructor(directory:string){this.root=resolve(directory);}
 private directory(id:string){if(!uuid.test(id))throw Error('CHECKPOINT_ID_INVALID');return join(this.root,id);}
 async load(id:string):Promise<Checkpoint|null>{
  const dir=this.directory(id);let names:string[];
  try{names=await readdir(dir);}catch(e){if(errno(e,'ENOENT'))return null;throw e;}
  const revisions=names.filter(n=>/^\d{4}\.json$/.test(n)).sort();
  if(!revisions.length)return null;
  if(revisions.length>513||revisions.some((n,i)=>n!==String(i).padStart(4,'0')+'.json'))throw Error('CHECKPOINT_JOURNAL_CORRUPT');
  const raw=await readFile(join(dir,revisions.at(-1)!),'utf8');
  if(Buffer.byteLength(raw)>128*1024)throw Error('CHECKPOINT_JOURNAL_CORRUPT');
  const v=JSON.parse(raw) as Checkpoint;validateCheckpoint(v);
  if(v.identity.runId!==id||v.revision!==revisions.length-1)throw Error('CHECKPOINT_JOURNAL_CORRUPT');
  return v;
 }
 async compareAndSwap(id:string,expected:number|null,next:Checkpoint):Promise<boolean>{
  validateCheckpoint(next);
  if(next.identity.runId!==id||next.revision!==(expected===null?0:expected+1))throw Error('CHECKPOINT_CAS_INVALID');
  const dir=this.directory(id);await mkdir(dir,{recursive:true,mode:0o700});
  const prior=await this.load(id);if((prior?.revision??null)!==expected)return false;
  const file=join(dir,String(next.revision).padStart(4,'0')+'.json'),tmp=join(dir,'.pending-'+randomUUID());
  const raw=JSON.stringify(next);if(Buffer.byteLength(raw)>128*1024)throw Error('CHECKPOINT_TOO_LARGE');
  const h=await open(tmp,'wx',0o600);try{await h.writeFile(raw,'utf8');await h.sync();}finally{await h.close();}
  try{
   try{await link(tmp,file);}catch(e){if(errno(e,'EEXIST'))return false;throw e;}
   // On POSIX flush directory metadata before reporting committed.
   // Windows Node cannot open directory handles for fsync; file content is
   // flushed, and process-exit recovery is tested, not power-loss guarantees.
   if(process.platform!=='win32'){const d=await open(dir,'r');try{await d.sync();}finally{await d.close();}}
   return true;
  }finally{await unlink(tmp).catch(()=>{});}
 }
}
