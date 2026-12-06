import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
const h = vi.hoisted(() => ({
  dir: '', approve: vi.fn(), stop: undefined as (()=>void)|undefined,
  window: {id:'101',title:'Test app',processId:42,x:0,y:0,width:800,height:600},
}));
vi.mock('electron',()=>({app:{once:vi.fn(),getPath:()=>h.dir||process.cwd()},dialog:{showMessageBox:vi.fn(),showOpenDialog:vi.fn()},BrowserWindow:vi.fn()}));
vi.mock('@process/system/desktopAgent/desktopOverlay',()=>({createDesktopOverlay:(stop:()=>void)=>{
  h.stop=stop; return {approve:h.approve,show:vi.fn(),showBackground:vi.fn(),move:vi.fn(),hide:vi.fn(),dispose:vi.fn()};
}}));
vi.mock('@process/system/desktopAgent/desktopNative',()=>({windowsDesktopNative:async (r:{operation:string})=>r.operation==='windows'?{windows:[h.window]}:r.operation==='foreground'?{foreground:h.window.id}:{ok:true}}));
import { startDesktopControlMcpHost } from '@process/system/desktopAgent/desktopMcpHost';
import { getDesktopControlConsentStore, createDesktopConsentStore, revokeCapabilityClientConsents, revokeAllDesktopControlConsents } from '@process/omni-gateway/auth/omniGatewaySecurityStore';
describe.skipIf(process.platform!=='win32')('Desktop client consent',()=>{
  it('remembers only explicitly granted scope across hosts and stops on revoke',async()=>{
    h.dir=mkdtempSync(join(tmpdir(),'tomny-control-consent-'));
    let serial=0;
    const connect=async(clientId?:string, appAllowed?:()=>boolean, requestFullDesktopConsent?:()=>Promise<'once'|'always'|'deny'>)=>{
      const host=await startDesktopControlMcpHost('consent-fixture-'+(++serial),undefined,undefined,undefined,undefined,undefined,()=>({clientId,active:()=>appAllowed?.()!==false,appAllowed,requestFullDesktopConsent}));
      const headers={Authorization:host.headers[0].value};
      const client=new Client({name:'fixture',version:'1'});
      await client.connect(new SSEClientTransport(new URL(host.url),{requestInit:{headers},eventSourceInit:{fetch:(input,init)=>fetch(input,{...init,headers})}}));
      return {start:(scope='window',mode='background')=>client.callTool({name:'desktop_session_start',arguments:{windowId:h.window.id,scope,mode,purpose:'Fixture only'}}),
        status:()=>client.callTool({name:'desktop_session_status',arguments:{}}),
        close:async()=>{await client.close();await host.close();}};
    };
    let c:Awaited<ReturnType<typeof connect>>|undefined;
    try{
      c=await connect('fixture-client-a');
            getDesktopControlConsentStore('window','background').grant('fixture-client-a');
      expect((await c.start()).isError).not.toBe(true);
      expect(h.approve).not.toHaveBeenCalled();
      await c.close(); c=undefined;
      expect(createDesktopConsentStore(h.dir,undefined,'desktop-window-background').has('fixture-client-a')).toBe(true);
      c=await connect('fixture-client-a');
      expect((await c.start()).isError).not.toBe(true);
            expect(h.approve).not.toHaveBeenCalled();
      expect((await c.start('full_desktop','direct')).isError).toBe(true);
      expect(h.approve).not.toHaveBeenCalled();
      getDesktopControlConsentStore('window','background').revoke('fixture-client-a');
      expect((await c.status()).content[0]).toMatchObject({text:'{"active":false}'});
      await c.close();c=undefined;
      c=await connect('fixture-client-b');
            expect((await c.start()).isError).toBe(true);
      expect(h.approve).not.toHaveBeenCalled();
      await c.close();c=undefined;
      c=await connect('fixture-client-a');
            getDesktopControlConsentStore('full_desktop','direct').grant('fixture-client-a');
      expect((await c.start('full_desktop','direct')).isError).not.toBe(true);
      await c.close();c=undefined;
      expect(createDesktopConsentStore(h.dir,undefined,'desktop-full').has('fixture-client-a')).toBe(true);
      c=await connect('fixture-client-a');
      expect((await c.start('full_desktop','direct')).isError).not.toBe(true);
            expect(h.approve).not.toHaveBeenCalled();
      h.stop?.();
      expect(getDesktopControlConsentStore('full_desktop','direct').has('fixture-client-a')).toBe(false);
      expect((await c.status()).content[0]).toMatchObject({text:'{"active":false}'});
      await c.close();c=undefined;
      let enabled=true;
      const ask=vi.fn<()=>Promise<'once'|'always'|'deny'>>().mockResolvedValueOnce('deny').mockResolvedValueOnce('always');
      c=await connect('fixture-app-granted',()=>enabled,ask);
      const before=h.approve.mock.calls.length;
      expect((await c.start()).isError).not.toBe(true);
      expect((await c.start('full_desktop','direct')).isError).toBe(true);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(getDesktopControlConsentStore('full_desktop','direct').has('fixture-app-granted')).toBe(false);
      expect((await c.start('full_desktop','direct')).isError).not.toBe(true);
      expect(ask).toHaveBeenCalledTimes(2);
      expect(h.approve).toHaveBeenCalledTimes(before);
      expect(getDesktopControlConsentStore('full_desktop','direct').has('fixture-app-granted')).toBe(true);
      await c.close(); c=undefined;
      expect(createDesktopConsentStore(h.dir,undefined,'desktop-full').has('fixture-app-granted')).toBe(true);
      c=await connect('fixture-app-granted',()=>enabled,ask);
      expect((await c.start('full_desktop','direct')).isError).not.toBe(true);
            expect(ask).toHaveBeenCalledTimes(2);
      // A distinct authenticated client cannot inherit the first client's full grant.
      await c.close(); c=undefined;
      const askOther=vi.fn<()=>Promise<'once'|'always'|'deny'>>().mockResolvedValue('deny');
      c=await connect('fixture-isolated',()=>true,askOther);
      expect((await c.start('full_desktop','direct')).isError).toBe(true);
      expect(askOther).toHaveBeenCalledTimes(1);
      expect(getDesktopControlConsentStore('full_desktop','direct').has('fixture-isolated')).toBe(false);
      await c.close(); c=undefined;
      c=await connect('fixture-app-granted',()=>enabled,ask);
      expect((await c.start('full_desktop','direct')).isError).not.toBe(true);
      expect(ask).toHaveBeenCalledTimes(2);
      // Exercise the exact Settings OAuth-client revoke entry point.
      revokeCapabilityClientConsents('fixture-app-granted');
      expect((await c.status()).content[0]).toMatchObject({text:'{"active":false}'});
      expect(createDesktopConsentStore(h.dir,undefined,'desktop-full').has('fixture-app-granted')).toBe(false);
      await c.close(); c=undefined;
      ask.mockResolvedValueOnce('always');
      c=await connect('fixture-app-granted',()=>enabled,ask);
      expect((await c.start('full_desktop','direct')).isError).not.toBe(true);
      expect(ask).toHaveBeenCalledTimes(3);
      // The Desktop Settings switch clears every scoped grant and stops live control.
      revokeAllDesktopControlConsents();
      expect((await c.status()).content[0]).toMatchObject({text:'{"active":false}'});
      await c.close(); c=undefined;
      ask.mockResolvedValueOnce('always');
      c=await connect('fixture-app-granted',()=>enabled,ask);
      expect((await c.start('full_desktop','direct')).isError).not.toBe(true);
      expect(ask).toHaveBeenCalledTimes(4);
      // The overlay's emergency-stop callback revokes persisted permission.
      h.stop?.();
      expect(getDesktopControlConsentStore('full_desktop','direct').has('fixture-app-granted')).toBe(false);
      expect((await c.start()).isError).toBe(true);
      expect(h.approve).toHaveBeenCalledTimes(before);
            await c.close(); c=undefined;
      ask.mockResolvedValueOnce('deny');
      c=await connect('fixture-app-granted',()=>enabled,ask);
      expect((await c.start('full_desktop','direct')).isError).toBe(true);
      expect(ask).toHaveBeenCalledTimes(5);
      enabled=false;
      expect((await c.start()).isError).toBe(true);
    }finally{await c?.close();rmSync(h.dir,{recursive:true,force:true});}
  },20000);
});
