import {createBrowserViewManager,type IBrowserViewManager,type BrowserViewManagerDeps} from '@process/browser/browserViewManager';
import type {ExtensionLoaderPort,LoadedExtensionInfo} from '@process/integrations/browserExtensions/host';
import {requireEngineReady,type BrowserEngineAdapter} from '@process/browser/engine/contract';

type ProfileExtensions=Readonly<{
  loadExtension:(directory:string,options:{allowFileAccess:false})=>Promise<LoadedExtensionInfo>;
  removeExtension:(id:string)=>void;
}>;
type ElectronEngineDeps=Readonly<{
  createTabs:(options:BrowserViewManagerDeps)=>IBrowserViewManager;
  getExtensions:()=>Promise<ProfileExtensions>;
}>;
/** Both planes use the same reviewed Electron backend and its dedicated Browser profile. */
export const createElectronBrowserEngine=(deps:ElectronEngineDeps):BrowserEngineAdapter<IBrowserViewManager,BrowserViewManagerDeps>=>({
  status:requireEngineReady('electron'),
  createTabs:options=>deps.createTabs(options),
  createExtensionLoader:():ExtensionLoaderPort=>({
    load:async directory=>{
      const loaded=await (await deps.getExtensions()).loadExtension(directory,{allowFileAccess:false});
      return {id:loaded.id,name:loaded.name,version:loaded.version};
    },
    unload:async id=>{(await deps.getExtensions()).removeExtension(id);},
  }),
});
/** Keep profile resolution lazy so package setup cannot accidentally use the Hub session. */
export const electronBrowserEngine=createElectronBrowserEngine({
  createTabs:createBrowserViewManager,
  getExtensions:async()=>(await import('@process/integrations/browserExtensions/profile')).getBrowserProfileSession().extensions,
});
export const resolveBrowserEngine=(id:unknown='electron'):typeof electronBrowserEngine=>{
  requireEngineReady(id);
  return electronBrowserEngine;
};
