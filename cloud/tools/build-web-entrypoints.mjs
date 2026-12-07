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
 if(mode!=='--cloud-origin'||!origin||rest.length)throw Error('Usage: node cloud/tools/build-web-entrypoints.mjs --cloud-origin <approved HTTPS Cloud origin>');
 const out=await buildPagesChatEntry({cloudOrigin:origin});
 console.log('LOCAL BUILD ONLY: '+out);
 console.log('Prepared six exact redirect rules; no network deployment.');
}
