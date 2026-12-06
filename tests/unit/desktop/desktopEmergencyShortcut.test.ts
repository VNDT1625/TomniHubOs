import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const h=vi.hoisted(()=>({handler:undefined as (()=>void)|undefined,register:vi.fn(),unregister:vi.fn()}));
vi.mock('electron',()=>({
  app:{}, BrowserWindow:vi.fn(), dialog:{}, screen:{},
  globalShortcut:{
    isRegistered:()=>false,
    register:(key:string,cb:()=>void)=>{h.register(key);h.handler=cb;return true;},
    unregister:(key:string)=>{h.unregister(key);h.handler=undefined;},
  },
}));
import { createDesktopOverlay, DESKTOP_STOP_SHORTCUT } from '@process/system/desktopAgent/desktopOverlay';
import { createDesktopConsentStore } from '@process/omni-gateway/auth/omniGatewaySecurityStore';

describe('Desktop emergency-stop keyboard binding',()=>{
  it('dispatches the registered shortcut to revoke an active client and notify its subscribers',()=>{
    const dir=mkdtempSync(join(tmpdir(),'tomny-shortcut-fixture-'));
    const key=Buffer.alloc(32,7);
    const store=createDesktopConsentStore(dir,key,'desktop-full');
    const a='fixture-shortcut-a',b='fixture-shortcut-b';
    store.grant(a);store.grant(b);
    const stopA=vi.fn(),stopB=vi.fn();
    const unsubA=store.subscribe(a,stopA),unsubB=store.subscribe(b,stopB);
    // This is the same callback contract exercised by the real host test.
    const overlay=createDesktopOverlay(()=>store.revoke(a));
    try{
      overlay.showBackground?.();
      expect(h.register).toHaveBeenCalledWith(DESKTOP_STOP_SHORTCUT);
      expect(h.handler).toBeTypeOf('function');
      h.handler?.();
      expect(stopA).toHaveBeenCalledTimes(1);
      expect(stopB).not.toHaveBeenCalled();
      expect(store.has(a)).toBe(false);
      expect(store.has(b)).toBe(true);
      const reload=createDesktopConsentStore(dir,key,'desktop-full');
      expect(reload.has(a)).toBe(false);
      expect(reload.has(b)).toBe(true);
    } finally {
      overlay.dispose();unsubA();unsubB();
      rmSync(dir,{recursive:true,force:true});
    }
    expect(h.unregister).toHaveBeenCalledWith(DESKTOP_STOP_SHORTCUT);
  });
});
