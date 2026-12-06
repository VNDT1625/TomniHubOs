import {describe,it,expect,vi} from 'vitest';
vi.mock('electron',()=>({WebContentsView:class{},app:{},session:{}}));
import {BROWSER_ENGINE_STATUS,requireEngineReady} from '@process/browser/engine/contract';
import {createElectronBrowserEngine,resolveBrowserEngine} from '@process/browser/engine/electron';
import type {IBrowserViewManager} from '@process/browser/browserViewManager';

describe('Browser engine boundary',()=>{
  it('admits only the qualified embedded backend and never silently switches engines',()=>{
    expect(resolveBrowserEngine()).toBe(resolveBrowserEngine('electron'));
    expect(BROWSER_ENGINE_STATUS.electron.extensions).toBe('partial-shim');
    expect(()=>resolveBrowserEngine('chromium')).toThrow('BROWSER_ENGINE_NOT_READY:chromium');
    expect(()=>resolveBrowserEngine('chrome')).toThrow('BROWSER_ENGINE_NOT_READY:chrome');
    expect(()=>requireEngineReady('other')).toThrow('BROWSER_ENGINE_UNKNOWN');
  });
  it('uses the selected adapter for both tab lifecycle and extension loading, with no file access',async()=>{
    const tabs={listTabs:()=>[]} as IBrowserViewManager;
    const createTabs=vi.fn(()=>tabs);
    const loadExtension=vi.fn(async()=>({id:'fixture',name:'Fixture',version:'1.0.0'}));
    const removeExtension=vi.fn();
    const getExtensions=vi.fn(async()=>({loadExtension,removeExtension}));
    const engine=createElectronBrowserEngine({createTabs,getExtensions});
    const opts={getWindow:()=>undefined};
    expect(engine.createTabs(opts)).toBe(tabs);
    expect(createTabs).toHaveBeenCalledWith(opts);
    const loader=engine.createExtensionLoader();
    expect(getExtensions).not.toHaveBeenCalled();
    expect(await loader.load('verified-fixture')).toEqual({id:'fixture',name:'Fixture',version:'1.0.0'});
    expect(loadExtension).toHaveBeenCalledWith('verified-fixture',{allowFileAccess:false});
    await loader.unload('fixture');
    expect(removeExtension).toHaveBeenCalledWith('fixture');
  });
});
