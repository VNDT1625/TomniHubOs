/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The real {@link ExtensionLoaderPort}: loads into the persistent Browser profile session (design 12.1). It is the
 * only place in the host that touches Electron, and Electron is imported lazily so a unit test (or any code that only
 * builds the connection registry) never needs it.
 *
 * `allowFileAccess: false` keeps content scripts away from `file://` pages. The Hub window lives in the default
 * session and so can never receive an extension.
 */

import path from 'node:path';

import {
  createExtensionHostManager,
  type ExtensionHostManager,
  type ExtensionLoaderPort,
} from '@process/integrations/browserExtensions/host';
import { createExtensionStore } from '@process/integrations/browserExtensions/store';
import {
  EXTENSION_PREFS_FILE,
  sharedExtensionUserState,
} from '@process/integrations/browserExtensions/state/userState';

/** Folder under `userData` that holds the working copies (`<packageId>/<connectionId>`). */
export const EXTENSIONS_DIRECTORY = 'tomny-extensions';
/** Kept next to, not inside, the folder above: a package id is free to be called `state.json`. */
export const EXTENSIONS_STATE_FILE = 'tomny-extensions-state.json';

const profileSession = async () =>
  (await import('@process/integrations/browserExtensions/profile')).getBrowserProfileSession();

export const createElectronExtensionLoader = (): ExtensionLoaderPort => {
      // Preserve lazy Electron imports for package and registry callers.
  const loader=async()=> (await import('@process/browser/engine/electron')).resolveBrowserEngine().createExtensionLoader();
  return {
    load:async directory=>(await loader()).load(directory),
    unload:async id=>(await loader()).unload(id),
  };
};

/**
 * Builds the manager for this application: working copies under `<userData>/tomny-extensions`, Electron loader. `userData` is
 * read here (not at import) so the app can be ready first.
 */
export const createDefaultExtensionHostManager = async (
  onLoadError: (packageId: string, connectionId: string, reason: string) => void | Promise<void>
): Promise<ExtensionHostManager> => {
    const { app,BrowserWindow } = await import('electron');
  const workingRoot = path.join(app.getPath('userData'), EXTENSIONS_DIRECTORY);
  const store = createExtensionStore(path.join(app.getPath('userData'), EXTENSIONS_STATE_FILE));
  await store.initialize();
  // The person's pins and site access choices; read once here, the strip and the host share the same copy.
  const userState = await sharedExtensionUserState(path.join(app.getPath('userData'), EXTENSION_PREFS_FILE));
  // Registers the Chrome API shim (preload bundles and IPC handlers) before the first extension is loaded. When its
  // bundles are missing this resolves to undefined and extensions run with Electron's own APIs only.
  const { installDefaultElectronShim } = await import('@process/integrations/browserExtensions/api/electronShim');
  // The Hub services the shim maps onto (tabs, context menus, profile cookies). A missing one only switches off its API.
  const { createDefaultShimPorts } = await import('@process/integrations/browserExtensions/wiring/electronPorts');
  const built = await createDefaultShimPorts((message, error) =>
    console.error(`[BrowserExtensions] ${message}`, error)
  );
    const {getApplicationMainWindow}=await import('@process/bridge/applicationBridge');
  let onShortcut:(id:string)=>boolean=()=>false;
  const shim=await installDefaultElectronShim({...(built===undefined?{}:{ports:built.ports}),invokeActionShortcut:id=>onShortcut(id)});
  if (shim === undefined) built?.dispose();
  const manager = createExtensionHostManager({
    loader: createElectronExtensionLoader(),
    store,
    workingRoot,
    onLoadError,
    siteAccessOf: (extensionId, declared) => userState.configOf(extensionId, declared),
    ...(shim === undefined ? {} : { shim: shim.port }),
  });
    let popup:import('electron').BrowserWindow|undefined;
  const closePopup=()=>{if(popup&&!popup.isDestroyed())popup.destroy();popup=undefined;};
    const invokeAction:NonNullable<ExtensionHostManager['invokeAction']>=async(id,parent)=>{
      if(!shim||!manager.loadedIds().includes(id)||parent.isDestroyed()||!parent.isFocused())return false;
      closePopup();
      const action=shim.invokeUserAction(id);
      if(!action)return false;
      if(!action.popup)return true;
      const target=new URL(action.popup);
      if(target.protocol!=='chrome-extension:'||target.hostname!==id||target.username||target.password||target.port)return false;
      const win=new BrowserWindow({parent,show:false,width:460,height:580,resizable:true,title:manager.loadedRecords().find(row=>row.extensionId===id)?.name??'Extension',webPreferences:{session:await profileSession(),contextIsolation:true,nodeIntegration:false,sandbox:true,webviewTag:false}});
      popup=win;
      const allowed=(url:string)=>{try{const u=new URL(url);return u.protocol==='chrome-extension:'&&u.hostname===id;}catch{return false;}};
      win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      win.webContents.on('will-navigate',(event,url)=>{if(!allowed(url))event.preventDefault();});
      win.webContents.on('will-redirect',(event,url)=>{if(!allowed(url))event.preventDefault();});
      win.webContents.on('will-attach-webview',event=>event.preventDefault());
      win.once('closed',()=>{if(popup===win)popup=undefined;});
      try{await win.loadURL(target.href);if(win.isDestroyed()||!manager.loadedIds().includes(id)){if(!win.isDestroyed())win.destroy();return false;}win.show();return true;}
      catch{if(!win.isDestroyed())win.destroy();return false;}
        };
  onShortcut=id=>{const window=getApplicationMainWindow();if(!window||window.isDestroyed()||!window.isFocused()||!manager.loadedIds().includes(id))return false;void invokeAction(id,window).catch(error=>console.error('[BrowserExtensions] Shortcut failed',error));return true;};
  return {
    ...manager,
    invokeAction,
    enable:async input=>{closePopup();return manager.enable(input);},
    disable:async(packageId,connectionId)=>{closePopup();await manager.disable(packageId,connectionId);},
    setSiteAccess:async(id,config)=>{closePopup();await manager.setSiteAccess(id,config);},
    reconcile:async keep=>{closePopup();await manager.reconcile(keep);},
    dispose: async () => {
            onShortcut=()=>false;
      closePopup();
      await manager.dispose();
            shim?.dispose();
      built?.dispose();
    },
  };
};
