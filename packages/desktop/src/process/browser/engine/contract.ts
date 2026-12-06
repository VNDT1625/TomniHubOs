import type {IBrowserViewManager} from '@process/browser/browserViewManager';
import type {ExtensionLoaderPort} from '@process/integrations/browserExtensions/host';

/** Transport-neutral tab lifecycle. Legacy Electron callers use an explicit native bridge. */
export type BrowserTabRuntime=Omit<IBrowserViewManager,'getWebContents'|'openExtensionPanel'|'closeExtensionPanel'>;
export type BrowserEngineId='electron'|'chromium'|'chrome';
export type BrowserEngineStatus=Readonly<{
  id:BrowserEngineId;
  availability:'ready'|'planned';
  presentation:'embedded'|'standalone';
  extensions:'partial-shim'|'native-browser';
  agentControl:'electron'|'unverified';
}>;
export const BROWSER_ENGINE_STATUS:Readonly<Record<BrowserEngineId,BrowserEngineStatus>>=Object.freeze({
  electron:Object.freeze({id:'electron',availability:'ready',presentation:'embedded',extensions:'partial-shim',agentControl:'electron'}),
  chromium:Object.freeze({id:'chromium',availability:'planned',presentation:'standalone',extensions:'native-browser',agentControl:'unverified'}),
  chrome:Object.freeze({id:'chrome',availability:'planned',presentation:'standalone',extensions:'native-browser',agentControl:'unverified'}),
});
export type BrowserEngineAdapter<TTabs extends BrowserTabRuntime=BrowserTabRuntime,TOptions=unknown>=Readonly<{
  status:BrowserEngineStatus;
  createTabs:(options:TOptions)=>TTabs;
  createExtensionLoader:()=>ExtensionLoaderPort;
}>;
/** Explicit Main-only selection. Never silently migrate a profile or fall back to another engine. */
export const requireEngineReady=(id:unknown):BrowserEngineStatus=>{
  if(id!=='electron'&&id!=='chromium'&&id!=='chrome')throw new Error('BROWSER_ENGINE_UNKNOWN');
  const status=BROWSER_ENGINE_STATUS[id];
  if(status.availability!=='ready')throw new Error('BROWSER_ENGINE_NOT_READY:'+id);
  return status;
};
