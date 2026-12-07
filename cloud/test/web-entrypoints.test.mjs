import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {webChatPaths,screenAssets} from '../web/screen-assets.mjs';
import {chatRedirects,buildPagesChatEntry} from '../tools/build-web-entrypoints.mjs';
test('Cloud serves explicit app/chat/login aliases with trailing slash and no API catchall',async()=>{
 const assets=new Map(screenAssets);
 for(const path of webChatPaths)for(const route of [path,path+'/'])assert.deepEqual(assets.get(route),['index.html','text/html; charset=utf-8']);
 for(const route of ['/v1/cloud-jobs','/unknown','/app/unknown','/privacy/','/terms/','/google/'])assert(!assets.has(route));
 const html=await readFile(new URL('../web/index.html',import.meta.url),'utf8');
 assert.match(html,/id="login-form"/);assert.match(html,/src="\/hub.js"/);
});
test('Pages redirects only approved exact paths to distinct HTTPS Cloud origin',()=>{
 const expected=['/app','/chat','/login'].flatMap(p=>[p,p+'/'].map(r=>r+' https://cloud.example.test'+p+' 302')).join('\n')+'\n';
 assert.equal(chatRedirects('https://cloud.example.test'),expected);
 for(const origin of ['https://omni-mcp.xyz','http://cloud.example.test','https://cloud.example.test/path','https://cloud.example.test/?x=1','https://cloud.example.test/#x','https://user@cloud.example.test'])assert.throws(()=>chatRedirects(origin));
});
test('local Pages artifact preserves public files and never copies authenticated JS',async()=>{
 const parent=await mkdtemp(join(tmpdir(),'tomny-entry-unit-'));
 try{
  const dir=await buildPagesChatEntry({cloudOrigin:'https://cloud.example.test',outputParent:parent});
  assert.equal(await readFile(join(dir,'_redirects'),'utf8'),chatRedirects('https://cloud.example.test'));
  for(const f of ['index.html','privacy/index.html','terms/index.html','google/index.html','_headers','404.html'])assert.deepEqual(await readFile(join(dir,f)),await readFile(new URL('../site/'+f,import.meta.url)));
  await assert.rejects(readFile(join(dir,'hub.js')),{code:'ENOENT'});
 }finally{await rm(parent,{recursive:true,force:true});}
});
