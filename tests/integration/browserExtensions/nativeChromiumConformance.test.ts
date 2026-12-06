import {access,mkdtemp,mkdir,rm,statfs,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
import {chromium,type BrowserContext} from 'playwright';
import {describe,it,expect} from 'vitest';

const enabled=process.env.TOMNY_NATIVE_CHROMIUM_CONFORMANCE==='1';
const MIN_FREE_BYTES=3*1024**3;
const fixtureManifest={
  manifest_version:3,name:'Tomny native API reference',version:'1.0.0',
  permissions:['storage','tabs','contextMenus','history','bookmarks','scripting','offscreen','declarativeNetRequest'],
  host_permissions:['http://127.0.0.1/*'],
  background:{service_worker:'worker.js'},action:{default_popup:'popup.html'},
  content_scripts:[{matches:['http://127.0.0.1/*'],js:['content.js']}],
};
const fixtureFiles:Record<string,string>={
  'manifest.json':JSON.stringify(fixtureManifest),
  'worker.js':"chrome.runtime.onInstalled.addListener(()=>{});",
  'popup.html':'<!doctype html><title>Reference extension</title>',
  'content.js':"chrome.runtime.onMessage.addListener((m,s,r)=>{if(m==='fixture-ping')r({title:document.title});});",
  'offscreen.html':'<!doctype html><title>Offscreen</title><script src="offscreen.js"></script>',
  'offscreen.js':"chrome.runtime.onMessage.addListener((m,s,r)=>{if(m==='fixture-offscreen')r(new DOMParser().parseFromString('<p>native</p>','text/html').body.textContent);});",
};
type Probe={name:string;run:string;expected:unknown};
// Behavior assertions, not namespace-presence checks. These can become shared
// fixtures for the Electron harness; native Chromium is the reference, not a Tomny backend yet.
const probes=(url:string,blockedUrl:string):Probe[]=>[
  {name:'storage.local/sync/session and global events',run:`(async()=>{
    const changes=[];
    const listener=(change,area)=>{if(change.fixture)changes.push(area);};
    chrome.storage.onChanged.addListener(listener);
    try{
      await chrome.storage.local.set({fixture:'local'});
      await chrome.storage.sync.set({fixture:'sync'});
      await chrome.storage.session.set({fixture:'session'});
      for(let i=0;i<50&&new Set(changes).size<3;i++)await new Promise(r=>setTimeout(r,20));
      return {local:(await chrome.storage.local.get('fixture')).fixture,sync:(await chrome.storage.sync.get('fixture')).fixture,session:(await chrome.storage.session.get('fixture')).fixture,areas:[...new Set(changes)].sort()};
    }finally{chrome.storage.onChanged.removeListener(listener);}
  })()`,expected:{local:'local',sync:'sync',session:'session',areas:['local','session','sync']}},
  {name:'contextMenus synchronous ID and callbacks',run:`(async()=>{
    const parent=await new Promise((resolve,reject)=>{
      const id=chrome.contextMenus.create({id:'parent',title:'Fixture parent'},()=>chrome.runtime.lastError?reject(new Error(chrome.runtime.lastError.message)):resolve(id));
    });
    await new Promise((resolve,reject)=>chrome.contextMenus.create({id:'child',parentId:parent,title:'Fixture child'},()=>chrome.runtime.lastError?reject(new Error(chrome.runtime.lastError.message)):resolve()));
    await chrome.contextMenus.removeAll();
    return parent;
  })()`,expected:'parent'},
  {name:'tabs, scripting and content-script messaging',run:`(async()=>{
    const tab=(await chrome.tabs.query({})).find(row=>row.url===${JSON.stringify(url)});
    const result=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>document.title});
    const reply=await chrome.tabs.sendMessage(tab.id,'fixture-ping');
    await chrome.scripting.insertCSS({target:{tabId:tab.id},css:'body{--native-reference:ok}'});
    const css=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>getComputedStyle(document.body).getPropertyValue('--native-reference').trim()});
    return {title:result[0].result,message:reply.title,css:css[0].result};
  })()`,expected:{title:'Native fixture',message:'Native fixture',css:'ok'}},
  {name:'history search',run:`(async()=>{
        for(let i=0;i<50;i++){
      const history=await chrome.history.search({text:'',maxResults:100});
      if(history.some(row=>row.url===${JSON.stringify(url)}))return true;
      await new Promise(r=>setTimeout(r,50));
    }
    return false;
  })()`,expected:true},
  {name:'bookmarks CRUD',run:`(async()=>{
    const folder=await chrome.bookmarks.create({title:'Reference folder'});
    try{
      const item=await chrome.bookmarks.create({parentId:folder.id,title:'Fixture',url:${JSON.stringify(url)}});
      await chrome.bookmarks.update(item.id,{title:'Renamed'});
      const found=await chrome.bookmarks.get(item.id);
      return found[0].title;
    }finally{await chrome.bookmarks.removeTree(folder.id);}
  })()`,expected:'Renamed'},
  {name:'offscreen DOM and runtime messaging',run:`(async()=>{
    await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['DOM_PARSER'],justification:'Native API reference'});
    try{return await chrome.runtime.sendMessage('fixture-offscreen');}
    finally{await chrome.offscreen.closeDocument();}
  })()`,expected:'native'},
  {name:'DNR dynamic rules',run:`(async()=>{
    await chrome.declarativeNetRequest.updateDynamicRules({addRules:[{id:1,priority:1,action:{type:'block'},condition:{urlFilter:'|'+${JSON.stringify(blockedUrl)}+'|',resourceTypes:['xmlhttprequest']}}]});
    try{
      const tab=(await chrome.tabs.query({})).find(row=>row.url===${JSON.stringify(url)});
      const result=await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:async(u)=>{try{await fetch(u);return false;}catch{return true;}},args:[${JSON.stringify(blockedUrl)}]});
      return result[0].result;
    }finally{await chrome.declarativeNetRequest.updateDynamicRules({removeRuleIds:[1]});}
  })()`,expected:true},
];

describe('native Chromium conformance definition',()=>{
  it('defines independent native behavior checks with unique names',()=>{
    const cases=probes('http://127.0.0.1:1234/','http://127.0.0.1:1234/blocked');
    expect(cases.length).toBe(7);
    expect(new Set(cases.map(test=>test.name)).size).toBe(cases.length);
    expect(fixtureManifest.manifest_version).toBe(3);
  });
});
describe.skipIf(!enabled)('native Chromium reference (opt-in)',()=>{
  it('executes the API reference against Playwright-managed Chromium, never personal Chrome',async()=>{
    const space=await statfs(tmpdir());
    if(space.bavail*space.bsize<MIN_FREE_BYTES)throw new Error('NATIVE_CHROMIUM_BLOCKED_DISK: require 3 GiB free before creating a test profile');
    try{await access(chromium.executablePath());}catch{throw new Error('NATIVE_CHROMIUM_NOT_INSTALLED: install the pinned Playwright Chromium runtime explicitly');}
    const root=await mkdtemp(path.join(tmpdir(),'tomny-native-conformance-'));
    let context:BrowserContext|undefined;
    const server=createServer((req,res)=>{
      if(req.url==='/blocked'){res.end('not blocked');return;}
      res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Native fixture</title><body>Local page</body>');
    });
    try{
      const extension=path.join(root,'extension');
      await mkdir(extension);
      await Promise.all(Object.entries(fixtureFiles).map(([name,content])=>writeFile(path.join(extension,name),content)));
      await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
      const address=server.address();
      if(!address||typeof address==='string')throw new Error('Fixture HTTP server unavailable');
      const url='http://127.0.0.1:'+address.port+'/';
      context=await chromium.launchPersistentContext(path.join(root,'profile'),{
        channel:'chromium',headless:true,chromiumSandbox:true,timeout:20000,
        args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
      });
      context.setDefaultTimeout(10000);
      const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker',{timeout:10000});
      const id=new URL(worker.url()).hostname;
      expect(id).toMatch(/^[a-p]{32}$/u);
      const tab=await context.newPage();
      await tab.goto(url);
      const popup=await context.newPage();
      await popup.goto('chrome-extension://'+id+'/popup.html');
      const results:{name:string;ok:boolean}[]=[];
      for(const probe of probes(url,url+'blocked')){
        try{expect(await popup.evaluate(probe.run)).toEqual(probe.expected);results.push({name:probe.name,ok:true});}
        catch(error){results.push({name:probe.name,ok:false});console.error('NATIVE_PROBE_FAILED',probe.name,String(error));}
      }
      console.log('NATIVE_CHROMIUM_CONFORMANCE',JSON.stringify(results));
      expect(results.filter(result=>!result.ok)).toEqual([]);
    }finally{
      try{await context?.close();}
      finally{
        server.closeAllConnections();
        await new Promise<void>(resolve=>server.close(()=>resolve()));
        await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:250});
      }
    }
  },90000);
});
