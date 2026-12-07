// Build a separate Pages artifact. No deploy, DNS or tunnel operation.
import {mkdtemp,cp,writeFile,readFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {webChatPaths} from '../web/screen-assets.mjs';

export function chatRedirects(cloudOrigin,publicOrigin='https://omni-mcp.xyz'){
 const cloud=new URL(cloudOrigin),site=new URL(publicOrigin);
 if(cloud.protocol!=='https:'||cloud.username||cloud.password||cloud.pathname!=='/'||cloud.search||cloud.hash||cloud.origin===site.origin)throw Error('An explicitly approved, distinct HTTPS Cloud origin is required');
 return webChatPaths.flatMap(path=>[path,path+'/'].map(route=>route+' '+cloud.origin+path+' 302')).join('\n')+'\n';
}
// Fail closed before generating an artifact for a real origin. Never follow an
// upstream redirect, never send a credential, and never print config contents.
export async function verifyCloudOrigin(cloudOrigin,request=fetch){
 chatRedirects(cloudOrigin);
 const origin=new URL(cloudOrigin).origin;
 const get=async(path,expected)=>{
  let r;try{r=await request(origin+path,{method:'GET',redirect:'manual',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)});}catch{throw Error('Cloud origin '+path+' network unavailable');}
  if(r.status!==expected)throw Error('Cloud origin '+path+' HTTP '+r.status+' (expected '+expected+')');
  return r;
 };
 for(const path of webChatPaths){
  const r=await get(path,200),html=await r.text(),csp=r.headers.get('content-security-policy')??'';
  if(!/text\/html/i.test(r.headers.get('content-type')??'')||!html.includes('id="login-form"')||!html.includes('src="/hub.js"')||!csp.includes("script-src 'self'"))throw Error('Cloud origin '+path+' is not the authenticated Tomny Web shell');
 }
 for(const path of ['/hub.js','/chat-app.js','/chat-workspace.js','/hub.css']){
  const r=await get(path,200);
  if(!new RegExp(path.endsWith('.css')?'text/css':'javascript','i').test(r.headers.get('content-type')??''))throw Error('Cloud origin '+path+' invalid asset content type');
 }
 const configResponse=await get('/v1/client-config',200);
 let cfg;try{cfg=await configResponse.json();const auth=new URL(cfg.supabase);if(auth.protocol!=='https:'||auth.username||auth.password||auth.pathname!=='/'||auth.search||auth.hash||typeof cfg.anonKey!=='string'||!cfg.anonKey)throw Error();}catch{throw Error('Cloud client config unavailable or invalid');}
 const protectedResponse=await get('/v1/workspace/records',401);
 if(!/application\/json/i.test(protectedResponse.headers.get('content-type')??''))throw Error('Cloud API authentication boundary invalid');
 return {origin,ready:true};
}
export async function buildPagesChatEntry({cloudOrigin,siteDir=fileURLToPath(new URL('../site/',import.meta.url)),outputParent=tmpdir()}){
 const redirects=chatRedirects(cloudOrigin);
 // Do not replace existing redirect rules or legal pages.
 try{await access(join(siteDir,'_redirects'));throw Error('Existing redirect rules require explicit review');}catch(e){if(e.code!=='ENOENT')throw e;}
 const out=await mkdtemp(join(outputParent,'tomny-pages-chat-'));
 await cp(siteDir,out,{recursive:true});
 await writeFile(join(out,'_redirects'),redirects,{flag:'wx'});
 // Existing static pages remain byte-for-byte unchanged.
 for(const file of ['index.html','privacy/index.html','terms/index.html','google/index.html','_headers','404.html']){
  const before=await readFile(join(siteDir,file)),after=await readFile(join(out,file));
  if(!before.equals(after))throw Error('Static file changed: '+file);
 }
 return out;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [mode,origin,...rest]=process.argv.slice(2);
 if(!['--cloud-origin','--verify-origin'].includes(mode)||!origin||rest.length)throw Error('Usage: node cloud/tools/build-web-entrypoints.mjs --cloud-origin|--verify-origin <approved HTTPS Cloud origin>');
  try{
 await verifyCloudOrigin(origin);
 console.log('PASS Cloud login shell, assets, public config and protected API; no login attempted.');
 if(mode==='--cloud-origin'){
 const out=await buildPagesChatEntry({cloudOrigin:origin});
 console.log('LOCAL BUILD ONLY: '+out);
  console.log('Prepared six exact redirect rules; no network deployment.');
 }
 }catch(e){console.error('BLOCKED: '+e.message);process.exitCode=1;}
}
