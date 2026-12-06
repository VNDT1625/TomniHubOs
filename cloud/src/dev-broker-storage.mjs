// Local Windows Dev only: same OAuth routes, isolated SQLite transactions and DPAPI-protected keys.
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {mkdirSync,existsSync,readFileSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export function devBrokerDirectory(){
 if(process.platform!=='win32'||!process.env.LOCALAPPDATA)throw Error('Windows local broker required');
 return join(process.env.LOCALAPPDATA,'TomnyPublisher','broker-dev-v1');
}
const script=String.raw`
$ErrorActionPreference='Stop'
try{
 Add-Type -AssemblyName System.Security
 $p=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'TomnyPublisher\broker-dev-v1\keys.dpapi'
 if(!(Test-Path -LiteralPath $p)){
  $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
  $bytes=New-Object byte[] 64
  try{$rng.GetBytes($bytes)}finally{$rng.Dispose()}
  $encrypted=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  $tmp=$p+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
  try{[IO.File]::WriteAllBytes($tmp,$encrypted);[IO.File]::Move($tmp,$p)}
  finally{if(Test-Path -LiteralPath $tmp){[IO.File]::Delete($tmp)}}
 }
 $raw=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($p),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 if($raw.Length -ne 64){throw 'invalid'}
 [Console]::Write([Convert]::ToBase64String($raw))
}catch{exit 1}
`;
export function localBrokerKeys(dir){
 mkdirSync(dir,{recursive:true});
 const p=spawnSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:4096});
 if(p.status!==0||p.error)throw Error('DPAPI broker key unavailable');
 const raw=Buffer.from(p.stdout,'base64');
 if(raw.length!==64)throw Error('Invalid DPAPI broker key');
 return {grantKey:raw.subarray(0,32).toString('base64'),passphrase:raw.subarray(32).toString('base64')};
}
export function localBrokerTls(dir,passphrase){
 const key=join(dir,'tls-key.encrypted.pem'),cert=join(dir,'tls-cert.pem');
 if(existsSync(key)!==existsSync(cert))throw Error('Incomplete TLS pair; operator repair required');
 if(!existsSync(key)){
  const openssl=join(process.env.ProgramFiles??'C:\\Program Files','Git','usr','bin','openssl.exe');
  if(!existsSync(openssl))throw Error('Git OpenSSL not available');
  const suffix=randomUUID(),kt=key+'.'+suffix,ct=cert+'.'+suffix;
  try{
   const p=spawnSync(openssl,['req','-x509','-newkey','rsa:2048','-sha256','-days','365','-subj','/CN=Tomny Local Dev Broker','-addext','subjectAltName=IP:127.0.0.1','-addext','basicConstraints=critical,CA:FALSE','-passout','env:TOMNY_DEV_TLS_PASSPHRASE','-keyout',kt,'-out',ct],{env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TOMNY_DEV_TLS_PASSPHRASE:passphrase},windowsHide:true,timeout:30000,stdio:'ignore'});
   if(p.status!==0||p.error)throw Error('TLS generation failed');
   renameSync(kt,key);renameSync(ct,cert);
  }finally{rmSync(kt,{force:true});rmSync(ct,{force:true});}
 }
 return {key:readFileSync(key),cert:readFileSync(cert),passphrase};
}
export function createDevBrokerStorage(filename){
 const sql=new DatabaseSync(filename);
 sql.exec(`PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS hub_oauth_pending(state_hash TEXT PRIMARY KEY,owner_id TEXT NOT NULL,connector_id TEXT NOT NULL,verifier_box TEXT NOT NULL,expires_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS hub_oauth_connections(owner_id TEXT NOT NULL,connector_id TEXT NOT NULL,token_box TEXT NOT NULL,expires_at TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(owner_id,connector_id));`);
 let tail=Promise.resolve();
 const queue=fn=>{const job=tail.then(fn,fn);tail=job.then(()=>{},()=>{});return job;};
 // Translate only the fixed SQL used by oauth-mcp.mjs; no arbitrary queries or SQL interpolation.
 function query(q,a=[]){
  if(q==='SELECT pg_advisory_xact_lock(hashtext($1))')return {rowCount:1,rows:[]}; // whole transaction serialized locally
  if(q==='SELECT connector_id,expires_at FROM hub_oauth_connections WHERE owner_id=$1')return rows('SELECT connector_id,expires_at FROM hub_oauth_connections WHERE owner_id=?',a);
  if(q==='SELECT owner_id,connector_id FROM hub_oauth_pending WHERE state_hash=$1 AND expires_at>now()')return rows('SELECT owner_id,connector_id FROM hub_oauth_pending WHERE state_hash=? AND expires_at>?',[...a,Date.now()]);
  if(q==='DELETE FROM hub_oauth_pending WHERE state_hash=$1 AND expires_at>now() RETURNING *')return rows('DELETE FROM hub_oauth_pending WHERE state_hash=? AND expires_at>? RETURNING *',[...a,Date.now()]);
  if(q==='DELETE FROM hub_oauth_pending WHERE owner_id=$1 AND (connector_id=$2 OR expires_at<=now())')return exec('DELETE FROM hub_oauth_pending WHERE owner_id=? AND (connector_id=? OR expires_at<=?)',[...a,Date.now()]);
  if(q==='DELETE FROM hub_oauth_pending WHERE owner_id=$1 AND connector_id=$2')return exec('DELETE FROM hub_oauth_pending WHERE owner_id=? AND connector_id=?',a);
  if(q==='DELETE FROM hub_oauth_connections WHERE owner_id=$1 AND connector_id=$2')return exec('DELETE FROM hub_oauth_connections WHERE owner_id=? AND connector_id=?',a);
  if(q==="INSERT INTO hub_oauth_pending(state_hash,owner_id,connector_id,verifier_box,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes')")return exec('INSERT INTO hub_oauth_pending VALUES(?,?,?,?,?)',[...a,Date.now()+600000]);
  if(q.startsWith('INSERT INTO hub_oauth_connections(owner_id,connector_id,token_box,expires_at) VALUES($1,$2,$3,$4) ON CONFLICT'))return exec('INSERT INTO hub_oauth_connections VALUES(?,?,?,?,?) ON CONFLICT(owner_id,connector_id) DO UPDATE SET token_box=excluded.token_box,expires_at=excluded.expires_at,updated_at=excluded.updated_at',[...a,Date.now()]);
  if(q==='SELECT token_box FROM hub_oauth_connections WHERE owner_id=$1 AND connector_id=$2')return rows('SELECT token_box FROM hub_oauth_connections WHERE owner_id=? AND connector_id=?',a);
  if(q==='UPDATE hub_oauth_connections SET token_box=$3,expires_at=$4,updated_at=now() WHERE owner_id=$1 AND connector_id=$2')return exec('UPDATE hub_oauth_connections SET token_box=?,expires_at=?,updated_at=? WHERE owner_id=? AND connector_id=?',[a[2],a[3],Date.now(),a[0],a[1]]);
  throw Error('Unsupported local broker query');
 }
 function rows(q,a){const r=sql.prepare(q).all(...a);return {rows:r,rowCount:r.length};}
 function exec(q,a){const r=sql.prepare(q).run(...a);return {rows:[],rowCount:Number(r.changes)};}
 return {db:{query:(q,a)=>queue(()=>query(q,a))},transaction:fn=>queue(async()=>{sql.exec('BEGIN IMMEDIATE');try{const v=await fn({query});sql.exec('COMMIT');return v;}catch(e){sql.exec('ROLLBACK');throw e;}}),close:()=>sql.close()};
}
