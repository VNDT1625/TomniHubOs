import { readFile } from 'node:fs/promises';
import { createPublicKey, verify } from 'node:crypto';

const kinds=new Set(['desktop','mobile','runtime','model','component']);
const channels=new Set(['stable','beta','alpha']);
const platforms=new Set(['windows','macos','linux','ios','android','any']);
const archs=new Set(['x64','arm64','universal','any']);
const versionPattern=/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
export function artifactUrl(value, origins){
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.hash||!origins.includes(u.origin))throw Error('Untrusted download origin');
  return u.href;
}
export function verifyManifest(raw, signature, key, origins){
  const publicKey=createPublicKey(key);
  if(publicKey.asymmetricKeyType!=='ed25519'||!verify(null,raw,publicKey,Buffer.from(signature.trim(),'base64')))throw Error('Invalid release signature');
  const manifest=JSON.parse(raw.toString('utf8'));
  if(!Number.isSafeInteger(manifest.revision)||manifest.revision<1||!Array.isArray(manifest.releases)||manifest.releases.length>2000)throw Error('Invalid manifest');
  const seen=new Set();
  const releases=manifest.releases.map(e=>{
    if(!/^[a-z0-9][a-z0-9.-]{0,79}$/.test(e.product)||!kinds.has(e.kind)||!channels.has(e.channel)||!platforms.has(e.platform)||!archs.has(e.arch)||!versionPattern.test(e.version)||typeof e.name!=='string'||!e.name.trim()||e.name.length>100||!['published','withdrawn'].includes(e.state))throw Error('Invalid release');
    const id=[e.product,e.channel,e.platform,e.arch,e.version].join('/');
    if(seen.has(id))throw Error('Duplicate release');
    seen.add(id);
    const store=e.kind==='mobile';
    if(store && !['ios','android'].includes(e.platform))throw Error('Invalid mobile release');
        if(store && !(e.platform==='ios'?['https://apps.apple.com','https://testflight.apple.com']:['https://play.google.com']).includes(new URL(e.url).origin))throw Error('Mobile releases require official store');
    if(!store && (!/^[a-f0-9]{64}$/.test(e.sha256)||!Number.isSafeInteger(e.bytes)||e.bytes<1))throw Error('Invalid artifact digest or size');
        if(e.channel==='stable'&&e.version.includes('-'))throw Error('Prerelease in stable channel');
    if(e.sha512!=null&&(typeof e.sha512!=='string'||Buffer.from(e.sha512,'base64').length!==64||Buffer.from(e.sha512,'base64').toString('base64')!==e.sha512))throw Error('Invalid updater digest');
    if(!Number.isFinite(Date.parse(e.publishedAt)))throw Error('Invalid published date');
    return {id,product:e.product,name:e.name,kind:e.kind,platform:e.platform,arch:e.arch,version:e.version,channel:e.channel,state:e.state,url:artifactUrl(e.url,origins),sha256:store?null:e.sha256,sha512:store?null:(e.sha512??null),bytes:store?null:e.bytes,publishedAt:e.publishedAt,notes:typeof e.notes==='string'?e.notes.slice(0,5000):''};
  });
  return {revision:manifest.revision,releases};
}
export function selectReleases(manifest, filters={}){
  return manifest.releases.filter(e=>e.state==='published'&&Object.entries(filters).every(([k,v])=>!v||e[k]===v)).sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt));
}
const feedTargets={
 'latest.yml':['windows','x64'],
 'latest-win-arm64.yml':['windows','arm64'],
 'latest-mac.yml':['macos','x64'],
 'latest-arm64-mac.yml':['macos','arm64'],
 'latest-linux.yml':['linux','x64'],
 'latest-linux-arm64.yml':['linux','arm64']
};
function compareVersions(a,b){
  const split=v=>{const i=v.indexOf('-');return i<0?[v,'']:[v.slice(0,i),v.slice(i+1)];};
  const [ac,ap]=split(a),[bc,bp]=split(b);
  const aa=ac.split('.').map(Number),bb=bc.split('.').map(Number);
  for(let i=0;i<3;i++)if(aa[i]!==bb[i])return aa[i]-bb[i];
  if(!ap||!bp)return Number(!ap)-Number(!bp);
  const x=ap.split('.'),y=bp.split('.');
  for(let i=0;i<Math.min(x.length,y.length);i++){
    if(x[i]===y[i])continue;
    const xn=/^\d+$/.test(x[i]),yn=/^\d+$/.test(y[i]);
    if(xn&&yn){const n=BigInt(x[i])-BigInt(y[i]);if(n!==0n)return n>0n?1:-1;continue;}
    if(xn!==yn)return xn?-1:1;
    return x[i]>y[i]?1:-1;
  }
  return x.length-y.length;
}
export function updaterFeed(manifest,channel,filename){
  const target=feedTargets[filename];
  if(!target||!channels.has(channel))return null;
  const [platform,arch]=target;
  const release=selectReleases(manifest,{product:'tomny-desktop',kind:'desktop',channel,platform,arch}).sort((a,b)=>compareVersions(b.version,a.version))[0];
  if(!release?.sha512)return null;
  return {version:release.version,files:[{url:release.url,sha512:release.sha512,size:release.bytes}],path:release.url,sha512:release.sha512,releaseDate:release.publishedAt,releaseNotes:release.notes};
}
export async function readDistribution(cfg){
  if(!cfg.releaseManifest||!cfg.releaseSignature||!cfg.releasePublicKey||!cfg.releaseOrigins.length)return null;
  const [raw,sig,key]=await Promise.all([readFile(cfg.releaseManifest),readFile(cfg.releaseSignature,'utf8'),readFile(cfg.releasePublicKey,'utf8')]);
  if(raw.length>2*1024*1024)throw Error('Manifest too large');
  return verifyManifest(raw,sig,key,cfg.releaseOrigins);
}
