/** Opt-in live smoke; never opens a user profile or external website. */
import { app, BrowserWindow, ipcMain, session } from 'electron';
import path from 'node:path';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import {createDebuggerPort} from '@process/integrations/browserExtensions/wiring/debuggerPort';
import {createWebRequestPort} from '@process/integrations/browserExtensions/wiring/webRequestPort';
import {createOffscreenPort} from '@process/integrations/browserExtensions/wiring/offscreenPort';
import type {ContextMenuHost} from '@process/integrations/browserExtensions/api/groups/browser/contextMenus';
import { createExtensionShim } from '@process/integrations/browserExtensions/api/shim';
import { installElectronShim, type ShimSessionPort, type ShimIpcMainPort } from '@process/integrations/browserExtensions/api/electronShim';
import { createExtensionHostManager } from '@process/integrations/browserExtensions/host';
import { createExtensionStore } from '@process/integrations/browserExtensions/store';
import { createConnectionRegistry, type ConnectionRegistry } from '@process/integrations/connections/core/registry';
import { createJsonConnectionStateStore } from '@process/integrations/connections/core/state';
import { createExtensionHost } from '@process/integrations/connections/hosts/exec/extensionHost';
import { ADAPTER_FILE, readAdapterDocument } from '@/common/packages/adapter';

const root=process.argv[2];
const sourceRoot=process.argv[3];
const expectedId=process.argv[4];
const [packageDirectory,packageId,packageVersion,connectionKey]=process.argv.slice(5);
if(!root||!sourceRoot)throw new Error('Missing isolated smoke paths');
app.setPath('userData',path.join(root,'profile'));
app.on('window-all-closed',()=>undefined);
app.commandLine.appendSwitch('host-resolver-rules','MAP fixture.test 127.0.0.1, MAP doubleclick.net 127.0.0.1');
const deadline=setTimeout(()=>{console.error('CHROME_LIVE_SMOKE_TIMEOUT');app.exit(1);},35000);
async function run():Promise<void>{
  await app.whenReady();
    const profile=session.fromPartition('persist:tomny-chrome-smoke');
  if(expectedId==='fdpohaocaechififmbbbbbknoalclacl'||expectedId==='bhlhnicpbhignbdhedgjhgdocnmhomnp'){
    profile.serviceWorkers.on('console-message',(_event,details)=>{
      if(details.level==='error'||details.level==='warning')console.log('LIVE_WORKER_DIAGNOSTIC',String(details.message).slice(0,600));
    });
  }
      let documentRequests=0;
  const server=createServer((req,res)=>{
            let target:URL;
    try {target=new URL(req.url??'/', 'http://fixture.test:'+port);}catch{res.writeHead(400);res.end();return;}
    if(target.protocol!=='http:'||target.port!==String(port)||!['fixture.test','doubleclick.net'].includes(target.hostname)){res.writeHead(403);res.end();return;}
    res.setHeader('Cache-Control','no-store');
    if(target.pathname==='/ad.js'){res.setHeader('Content-Type','application/javascript');res.end('globalThis.adLoaded=true;');return;}
    if(target.pathname==='/favicon.ico'){res.writeHead(204);res.end();return;}
        documentRequests++;
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end('<!doctype html><title>Compatibility fixture</title><style>body{background:rgb(255,255,255);color:rgb(0,0,0)}</style><body><p>Local fixture</p><script src="http://doubleclick.net:'+port+'/ad.js"></script></body>');
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const port=(server.address() as AddressInfo).port;
  const pageUrl='http://fixture.test:'+port+'/';
    // Deny all external traffic at a local proxy instead of webRequest, which can compete with DNR.
  server.on('connect',(_request,socket)=>socket.destroy());
  await profile.setProxy({mode:'fixed_servers',proxyRules:'127.0.0.1:'+port,proxyBypassRules:'<-loopback>'});
  let page:BrowserWindow|undefined;
  const data=new Map<string,Readonly<Record<string,unknown>>>();
          const offscreen=createOffscreenPort(profile,BrowserWindow);
    const webRequest=createWebRequestPort(profile);
  // The consent dialog alone is simulated; the debugger target is actual isolated Electron webContents.
  const debuggerPort=createDebuggerPort({listTabs:()=>page?[{id:'fixture',visible:true,background:false}]:[],getWebContents:()=>page?.webContents} as never,profile,()=>({isDestroyed:()=>false,isFocused:()=>true}) as never,{showMessageBox:async()=>({response:0})} as never);
  let contextMenuHost:ContextMenuHost|undefined;
  const shim=createExtensionShim({ports:{offscreen,webRequest,debugger:debuggerPort,contextMenus:{register:host=>{contextMenuHost=host;return ()=>{contextMenuHost=undefined;};}},syncStorage:{read:async id=>data.get(id),write:async(id,items)=>{data.set(id,items);}},tabs:{
    list:()=>page?[{id:page.webContents.id,windowId:1,index:0,url:page.webContents.getURL(),title:page.webContents.getTitle(),active:true,loading:page.webContents.isLoading(),audible:false,muted:false,width:800,height:600}]:[],
    create:async()=>{throw new Error('Additional tabs are not available in smoke');},
        navigate:async()=>{throw new Error('Navigation is not available in smoke');},
    reload:(tabId,url,bypass)=>{
      if(!page||page.webContents.id!==tabId||page.webContents.getURL()!==url)throw new Error('Reload target changed');
      if(bypass)page.webContents.reloadIgnoringCache();else page.webContents.reload();
    },
        activate:()=>undefined,setMuted:()=>undefined,remove:()=>undefined,subscribe:()=>()=>undefined,
    captureVisible:async(tabId,url,options)=>{
      if(!page||page.webContents.id!==tabId||page.webContents.getURL()!==url)throw new Error('Capture target changed');
      const image=await page.webContents.capturePage();
      if(image.isEmpty())throw new Error('Empty capture');
      return 'data:image/'+options.format+';base64,'+(options.format==='png'?image.toPNG():image.toJPEG(options.quality)).toString('base64');
    },
     }},log:(message)=>{if(expectedId==='fdpohaocaechififmbbbbbknoalclacl'||expectedId==='bhlhnicpbhignbdhedgjhgdocnmhomnp')console.log('LIVE_API_AUDIT',message);}});
    const observedShim={...shim,router:{...shim.router,handle:(source:Parameters<typeof shim.router.handle>[0],envelope:unknown)=>{
    if(expectedId==='bhlhnicpbhignbdhedgjhgdocnmhomnp'&&typeof envelope==='object'&&envelope!==null&&(envelope as {method?:string}).method==='tabs.captureVisibleTab')console.log('LIVE_CAPTURE_ARGS',JSON.stringify((envelope as {args?:unknown}).args).slice(0,300));
    return shim.router.handle(source,envelope);
  }}};
  const bridge=await installElectronShim({shim:observedShim,session:profile as unknown as ShimSessionPort,ipcMain:ipcMain as unknown as ShimIpcMainPort,preloadDirectory:root});
  const store=createExtensionStore(path.join(root,'extensions.json'));
  await store.initialize();
    const manager=createExtensionHostManager({store,workingRoot:path.join(root,'working'),shim:shim.port,siteAccessOf:()=>({mode:'all-sites',sites:[],sessionSites:[]}),loader:{
    load:async directory=>{
      const result=await profile.extensions.loadExtension(directory,{allowFileAccess:false});
      return {id:result.id,name:result.name,version:result.version};
    },
    unload:async id=>{profile.extensions.removeExtension(id);},
  },log:()=>undefined});
  let window:BrowserWindow|undefined;
  try{
        {
      page=new BrowserWindow({show:false,webPreferences:{session:profile,contextIsolation:true,sandbox:true,nodeIntegration:false}});
      await page.loadURL(pageUrl);
      if(!await page.webContents.executeJavaScript('globalThis.adLoaded===true'))throw new Error('Baseline ad fixture did not load');
    }
    const manifest=await readFile(path.join(sourceRoot,'manifest.json'),'utf8');
        const original=JSON.parse(manifest) as {action?:{default_popup?:string};browser_action?:{default_popup?:string};options_ui?:{page?:string};options_page?:string};
    const popupPath=original.action?.default_popup??original.browser_action?.default_popup;
    if(!expectedId&&!popupPath)throw new Error('Missing fixture popup');
        let registry:ConnectionRegistry|undefined;
    let id:string;
    if(packageDirectory&&packageId&&packageVersion&&connectionKey){
      const state=createJsonConnectionStateStore(path.join(root,'connections.json'));
      await state.initialize();
      const adapter=readAdapterDocument(JSON.parse(await readFile(path.join(packageDirectory,ADAPTER_FILE),'utf8')),{trust:'local-built'}).document;
      registry=createConnectionRegistry({store:state,hosts:[createExtensionHost({manager:async()=>manager})],loadPackage:async requested=>requested===packageId?{packageId,packageVersion,packageDirectory,adapter,trust:'local-built'}:undefined,listInstalledPackageIds:async()=>[packageId]});
      const views=await registry.syncPackage(packageId);
      if(views.find(row=>row.key===connectionKey)?.state.status!=='off'||manager.loadedIds().length)throw new Error('Unexpected automatic activation');
      const {approvalHash}=await registry.describe(packageId,connectionKey);
      let rejected=false;
      try{await registry.enable(packageId,connectionKey,'invalid-approval');}catch{rejected=true;}
      if(!rejected||manager.loadedIds().length)throw new Error('Invalid approval was accepted');
      const approved=await registry.enable(packageId,connectionKey,approvalHash);
      if(!approved.enabled||approved.status!=='on'||manager.loadedIds().length!==1)throw new Error('Approved activation failed');
      id=manager.loadedIds()[0]!;
      console.log('REGISTRY_APPROVAL_PASS');
    }else{
      id=(await manager.enable({packageId:'com.community.chrome-smoke',connectionId:'fixture',sourceRoot,surfaces:['browser'],siteAccess:[],optionalSiteAccess:[]})).extensionId;
    }
    if(expectedId&&id!==expectedId)throw new Error('Extension identity changed');
    if(!profile.extensions.getExtension(id))throw new Error('Extension was not loaded');
    if(session.defaultSession.extensions.getExtension(id))throw new Error('Extension escaped browser profile');
        if(expectedId&&!popupPath){
      const invoked=shim.invokeUserAction(id);
      if(!invoked||invoked.popup)throw new Error('Expected action without popup');
      console.log('ACTION_DISPATCH_PASS',id);
      await new Promise(resolve=>setTimeout(resolve,1200));
        }else{
    if(expectedId==='fdpohaocaechififmbbbbbknoalclacl'||expectedId==='bhlhnicpbhignbdhedgjhgdocnmhomnp'){
      const data=JSON.parse(manifest);
      console.log('LIVE_MANIFEST_API',JSON.stringify({permissions:data.permissions,optional_permissions:data.optional_permissions,host_permissions:data.host_permissions,optional_host_permissions:data.optional_host_permissions,background:data.background,action:data.action}));
      console.log('LIVE_ACTION_RESULT',JSON.stringify(shim.invokeUserAction(id)));
    }
    window=new BrowserWindow({show:false,webPreferences:{session:profile,contextIsolation:true,sandbox:true,nodeIntegration:false}});
        const errors:string[]=[];
    window.webContents.on('console-message',(_event,details)=>{if(details.level==='error')errors.push(details.message.slice(0,500));});
    await window.loadURL('chrome-extension://'+id+'/'+popupPath);
    if(expectedId){
      await new Promise(resolve=>setTimeout(resolve,1200));
      const popup=await window.webContents.executeJavaScript(`({ready:document.readyState,title:document.title,children:document.body?.childElementCount??0,runtimeId:chrome.runtime.id})`);
      console.log('POPUP_CHECK',JSON.stringify(popup),'ERRORS',JSON.stringify(errors));
            if(popup.runtimeId!==id||popup.ready!=='complete'||popup.children===0||errors.length)throw new Error('Third-party popup failed');
                    if(expectedId==='fdpohaocaechififmbbbbbknoalclacl'||expectedId==='bhlhnicpbhignbdhedgjhgdocnmhomnp'){
         if(expectedId==='fdpohaocaechififmbbbbbknoalclacl')await new Promise(resolve=>setTimeout(resolve,7000));
         const controls=await window.webContents.executeJavaScript(`({title:document.title,text:document.body.innerText.slice(0,1500),controls:Array.from(document.querySelectorAll('button,a,input,[role="button"],li')).slice(0,40).map(el=>({tag:el.tagName,id:el.id,role:el.getAttribute('role'),text:(el.innerText||el.getAttribute('title')||'').slice(0,100)}))})`);
         console.log('LIVE_POPUP_CONTROLS',expectedId,JSON.stringify(controls));
       }
       await page!.loadURL(pageUrl+'?extension=enabled');
      await new Promise(resolve=>setTimeout(resolve,1500));
      if(expectedId==='ddkjiahejlhfcafbddmgiahcphecmpfh'){
                console.log('DNR_STATUS',JSON.stringify(await window.webContents.executeJavaScript(`(async()=>({enabled:await chrome.declarativeNetRequest.getEnabledRulesets(),manifest:chrome.runtime.getManifest().declarative_net_request?.rule_resources?.filter(x=>x.enabled).map(x=>x.id)}))()`)));
                
        const blocked=await page!.webContents.executeJavaScript('globalThis.adLoaded!==true');
        console.log('AD_BLOCK_CHECK',blocked);
        if(!blocked)throw new Error('uBlock Origin Lite did not block the local ad fixture');
      }else if(expectedId==='eimadpbcbfnmbkopoojfekhnkhdbieeh'){
        const colors=await page!.webContents.executeJavaScript(`({background:getComputedStyle(document.body).backgroundColor,darkReader:!!document.querySelector('.darkreader'),mode:document.documentElement.getAttribute('data-darkreader-mode')})`);
        console.log('DARK_READER_CHECK',JSON.stringify(colors));
        if(colors.background==='rgb(255, 255, 255)'||(!colors.mode&&!colors.darkReader))throw new Error('Dark Reader did not modify the local fixture');
      }
    }else{
        console.log('SMOKE_API',await window.webContents.executeJavaScript(`({shim:typeof globalThis[Symbol.for('tomny.ext.dispatch')],syncSet:String(chrome.storage.sync.set).slice(0,160),listener:String(chrome.storage.sync.onChanged.addListener).slice(0,160)})`));
        // Storage events must reach the popup, not just the Main event bus.
    const result=await window.webContents.executeJavaScript(`(async()=>{
      const changed=new Promise((resolve,reject)=>{
                const timer=setTimeout(()=>reject(new Error('storage change event not delivered')),5000);
        chrome.storage.sync.onChanged.addListener(changes=>{clearTimeout(timer);resolve(changes);});
      });
      await chrome.storage.sync.set({smoke:42});
      const value=await chrome.storage.sync.get('smoke');
      return {value,changes:await changed};
    })()`) as {value:{smoke?:number};changes:{smoke?:{newValue?:number}}};
        console.log('SMOKE_STORAGE',data.size);
                if(result.value.smoke!==42||result.changes.smoke?.newValue!==42)throw new Error('Storage roundtrip failed');
            const screenshot=await window.webContents.executeJavaScript(`chrome.tabs.captureVisibleTab(1,{format:'png'})`) as string;
      if(!screenshot.startsWith('data:image/png;base64,iVBORw0KGgo'))throw new Error('Expected real PNG capture');
      console.log('LIVE_CAPTURE_PASS');
            const storageAreas=await window.webContents.executeJavaScript(`(async()=>{
        const seen=[];
        const wait=new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(new Error('Missing global storage events: '+seen.join(','))),5000);
          chrome.storage.onChanged.addListener((changes,area)=>{
            if(changes.areaSmoke||changes.localSmoke)seen.push(area);
            if(['local','sync','session'].every(a=>seen.includes(a))){clearTimeout(timer);resolve(seen);}
          });
        });
        await chrome.storage.session.set({areaSmoke:17});
        await chrome.storage.sync.set({areaSmoke:23});
        await chrome.storage.local.set({localSmoke:73});
        return {seen:await wait,session:await chrome.storage.session.get('areaSmoke'),sync:await chrome.storage.sync.get('areaSmoke')};
      })()`);
      if(storageAreas.session.areaSmoke!==17||storageAreas.sync.areaSmoke!==23)throw new Error('Storage area collision');
            console.log('LIVE_STORAGE_AREAS_PASS',JSON.stringify(storageAreas));
      const menuIds=await window.webContents.executeJavaScript(`(async()=>{
        const parent=chrome.contextMenus.create({title:'Smoke parent'});
        const child=chrome.contextMenus.create({title:'Smoke child',parentId:parent});
        await chrome.contextMenus.update(child,{title:'Updated child'});
        return {parent,child};
      })()`);
      const menuRequest={tabId:page!.webContents.id,pageUrl:pageUrl,editable:false,contexts:['page'] as const};
      const section=contextMenuHost?.sectionsFor(menuRequest).find(item=>item.extensionId===id);
      const parent=section?.items.find(item=>item.itemId===menuIds.parent);
      if(typeof menuIds.parent!=='string'||parent?.children[0]?.title!=='Updated child')throw new Error('Context menu create/update failed');
      const clicked=window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('Context menu click not delivered')),5000);
        chrome.contextMenus.onClicked.addListener(info=>{clearTimeout(timer);resolve(info.menuItemId);});
      })`);
      await new Promise(resolve=>setTimeout(resolve,100));
      contextMenuHost?.select(id,menuIds.child,menuRequest);
      if(await clicked!==menuIds.child)throw new Error('Context menu click wrong ID');
      await window.webContents.executeJavaScript('chrome.contextMenus.removeAll()');
      if(contextMenuHost?.sectionsFor(menuRequest).some(item=>item.extensionId===id))throw new Error('Context menu not cleared');
      console.log('LIVE_CONTEXT_MENU_PASS');
      const beforeReload=documentRequests;
      const loaded=new Promise<void>(resolve=>page!.webContents.once('did-finish-load',()=>resolve()));
      await window.webContents.executeJavaScript('chrome.tabs.reload({bypassCache:true})');
      await loaded;
      if(documentRequests<=beforeReload||page!.webContents.getURL()!==pageUrl)throw new Error('Reload failed');
      console.log('LIVE_TAB_RELOAD_PASS');
      const next=path.join(root,'updated-fixture');
      await cp(sourceRoot,next,{recursive:true});
      await writeFile(path.join(next,'manifest.json'),JSON.stringify({...JSON.parse(manifest),version:'1.2.1',permissions:['storage','activeTab'],host_permissions:[],content_scripts:[]}));
      window.destroy();window=undefined;
      await manager.disable('com.community.chrome-smoke','fixture');
      if(profile.extensions.getExtension(id))throw new Error('Old version remained loaded');
      const update=await manager.enable({packageId:'com.community.chrome-smoke',connectionId:'fixture',sourceRoot:next,surfaces:['browser'],siteAccess:[],optionalSiteAccess:[]});
      if(update.extensionId!==id)throw new Error('Update changed Chrome identity');
      window=new BrowserWindow({show:false,webPreferences:{session:profile,contextIsolation:true,sandbox:true,nodeIntegration:false}});
      await window.loadURL('chrome-extension://'+id+'/'+popupPath);
      const updated=await window.webContents.executeJavaScript(`(async()=>({version:chrome.runtime.getManifest().version,sync:await chrome.storage.sync.get('smoke'),local:await chrome.storage.local.get('localSmoke'),session:await chrome.storage.session.get('areaSmoke')}))()`);
            if(updated.version!=='1.2.1'||updated.sync.smoke!==42||updated.local.localSmoke!==73||Object.keys(updated.session).length!==0)throw new Error('Updated extension did not retain storage');
      const capture=()=>window!.webContents.executeJavaScript(`(async()=>{try{return await chrome.tabs.captureVisibleTab(1,{format:'png'});}catch(e){return 'denied:'+String(e);}})()`) as Promise<string>;
      if(!(await capture()).startsWith('denied:'))throw new Error('activeTab captured before gesture');
      const invoked=shim.invokeUserAction(id);
      if(invoked?.popup!=='chrome-extension://'+id+'/'+popupPath)throw new Error('User action failed');
      await new Promise(resolve=>setTimeout(resolve,600));
      if(!(await capture()).startsWith('data:image/png;base64,iVBORw0KGgo'))throw new Error('activeTab did not capture after gesture');
      await page!.loadURL(pageUrl+'?navigation=revokes');
      if(!(await capture()).startsWith('denied:'))throw new Error('activeTab survived navigation');
            console.log('LIVE_ACTIVE_TAB_PASS');
      // Probe the real Chromium content-script and messaging implementation,
      // only on the isolated local test page, with explicit host permission.
      const native=path.join(root,'native-fixture');
      await cp(sourceRoot,native,{recursive:true});
      await writeFile(path.join(native,'manifest.json'),JSON.stringify({...JSON.parse(manifest),version:'1.2.2',permissions:['storage','tabs','scripting','offscreen','webRequest','debugger'],host_permissions:['<all_urls>'],content_scripts:[{matches:['http://fixture.test/*'],js:['content.js']}]}));
             await writeFile(path.join(native,'content.js'),"chrome.runtime.onMessage.addListener((message,sender,reply)=>{if(message==='smoke-ping')reply({pong:true,title:document.title});});");
       await writeFile(path.join(native,'offscreen.html'),'<!doctype html><title>Offscreen fixture</title><script src="offscreen.js"></script>');
       await writeFile(path.join(native,'offscreen.js'),"chrome.runtime.onMessage.addListener((message,sender,reply)=>{if(message==='offscreen-ping')reply({parsed:new DOMParser().parseFromString('<p>ok</p>','text/html').body.textContent});});");
      window.destroy();window=undefined;
      await manager.disable('com.community.chrome-smoke','fixture');
      await manager.enable({packageId:'com.community.chrome-smoke',connectionId:'fixture',sourceRoot:native,surfaces:['browser'],siteAccess:[],optionalSiteAccess:[]});
      await page!.loadURL(pageUrl+'?native=enabled');
      window=new BrowserWindow({show:false,webPreferences:{session:profile,contextIsolation:true,sandbox:true,nodeIntegration:false}});
      await window.loadURL('chrome-extension://'+id+'/'+popupPath);
      const nativeProbe=await window.webContents.executeJavaScript(`(async()=>{
        const [tab]=await chrome.tabs.query({active:true});
        const probe={};
        try{probe.script=await chrome.scripting.executeScript({target:{tabId:tab.id},func:(value)=>{document.body.dataset.smoke=value;return document.title;},args:['passed']});}catch(e){probe.scriptError=String(e);}
        try{await chrome.scripting.insertCSS({target:{tabId:tab.id},css:'body{--smoke:passed}'});probe.css=true;}catch(e){probe.cssError=String(e);}
        try{probe.message=await chrome.tabs.sendMessage(tab.id,'smoke-ping');}catch(e){probe.messageError=String(e);}
        return probe;
      })()`);
      console.log('LIVE_NATIVE_PROBE',JSON.stringify(nativeProbe));
      const nativePage=await page!.webContents.executeJavaScript("({script:document.body.dataset.smoke,css:getComputedStyle(document.body).getPropertyValue('--smoke').trim()})");
      console.log('LIVE_NATIVE_PAGE',JSON.stringify(nativePage));
      if(nativeProbe.script?.[0]?.result!=='Compatibility fixture'||nativePage.script!=='passed'||nativePage.css!=='passed'||nativeProbe.message?.pong!==true)throw new Error('Native API compatibility gap: '+JSON.stringify(nativeProbe));
                  const offscreenResult=await window.webContents.executeJavaScript(`(async()=>{
        await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['DOM_PARSER'],justification:'isolated fixture'});
        const exists=await chrome.offscreen.hasDocument();
        const reply=await chrome.runtime.sendMessage('offscreen-ping');
        await chrome.offscreen.closeDocument();
        return {exists,reply,closed:!(await chrome.offscreen.hasDocument())};
      })()`);
      if(!offscreenResult.exists||!offscreenResult.closed||offscreenResult.reply?.parsed!=='ok')throw new Error('Offscreen failed '+JSON.stringify(offscreenResult));
            console.log('LIVE_OFFSCREEN_PASS');
      const observed=window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('Network terminal event missing')),5000);
        chrome.webRequest.onCompleted.addListener(details=>{clearTimeout(timer);resolve(details);},{urls:['http://fixture.test/*'],types:['main_frame']});
      })`);
      await new Promise(resolve=>setTimeout(resolve,100));
      await page!.loadURL(pageUrl+'?network=observed');
      const request=await observed;
      if(request.statusCode!==200||request.type!=='main_frame'||request.responseHeaders!==undefined)throw new Error('Invalid network event');
                  console.log('LIVE_WEB_REQUEST_PASS');
      for(let i=0;i<20&&page!.webContents.isLoading();i++)await new Promise(resolve=>setTimeout(resolve,100));
      if(!shim.invokeUserAction(id))throw new Error('Debugger user action did not find a stable tab');
      const diagnostics=await window.webContents.executeJavaScript(`(async()=>{
        const [tab]=await chrome.tabs.query({active:true});
        const target={tabId:tab.id};
        await chrome.debugger.attach(target,'1.3');
        await chrome.debugger.sendCommand(target,'Performance.enable');
        const result=await chrome.debugger.sendCommand(target,'Performance.getMetrics');
        const layout=await chrome.debugger.sendCommand(target,'Page.getLayoutMetrics');
        let forbidden=false;
        try{await chrome.debugger.sendCommand(target,'Runtime.evaluate',{expression:'1+1'});}catch{forbidden=true;}
        await chrome.debugger.detach(target);
        return {metrics:result.metrics.length,width:layout.cssLayoutViewport.clientWidth,forbidden};
      })()`);
      if(!diagnostics.forbidden||diagnostics.metrics<1||diagnostics.width<1||page!.webContents.debugger.isAttached())throw new Error('Debugger diagnostics not bounded');
      console.log('LIVE_DEBUGGER_PASS');
      console.log('LIVE_UPDATE_PASS');
    }
    }
    if(await readFile(path.join(sourceRoot,'manifest.json'),'utf8')!==manifest)throw new Error('Original manifest changed');
        window?.destroy();window=undefined;
        if(registry&&packageId&&connectionKey){await registry.disable(packageId,connectionKey);await registry.removePackage(packageId);}
    else await manager.disable('com.community.chrome-smoke','fixture');
        if(profile.extensions.getExtension(id))throw new Error('Extension was not removed');
    if(page){
      await page.loadURL(pageUrl+'?extension=disabled');
      const reverted=await page.webContents.executeJavaScript(`globalThis.adLoaded===true&&getComputedStyle(document.body).backgroundColor==='rgb(255, 255, 255)'`);
      if(!reverted)throw new Error('Fixture behavior did not return to baseline after disable');
    }
    console.log('CHROME_LIVE_SMOKE_PASS');
  } finally {
        window?.destroy();
    page?.destroy();
    server.closeAllConnections();server.close();
    await manager.dispose();
    bridge.dispose();
        shim.dispose();
        offscreen.dispose();
        webRequest.dispose();
    debuggerPort.dispose();
  }
}
void mkdir(path.join(root,'profile'),{recursive:true}).then(run).then(()=>{clearTimeout(deadline);app.exit(0);},error=>{console.error('CHROME_LIVE_SMOKE_FAIL',error);clearTimeout(deadline);app.exit(1);});
