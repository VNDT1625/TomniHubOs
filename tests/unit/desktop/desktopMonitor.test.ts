import { describe, expect, it, vi } from 'vitest';
import type { DesktopState } from '@process/system/desktopAgent/desktopController';

const h=vi.hoisted(()=>({handlers:new Map<string,(event:unknown,input:unknown)=>unknown>(),capture:vi.fn(),windows:vi.fn()}));
vi.mock('electron',()=>({ipcMain:{handle:(name:string,fn:(event:unknown,input:unknown)=>unknown)=>h.handlers.set(name,fn)},desktopCapturer:{getSources:h.capture}}));
vi.mock('@process/system/desktopAgent/desktopNative',()=>({windowsDesktopNative:h.windows}));
import { registerDesktopMonitorBridge,registerDesktopMonitorSession } from '@process/system/desktopAgent/desktopMonitorMain';

describe('local Desktop monitor scope',()=>{
  it('isolates conversations, never selects another source and stops capture on revocation',async()=>{
    registerDesktopMonitorBridge(event=>event as unknown===true);
    const target={id:'101',title:'Fixture',processId:123,x:0,y:0,width:800,height:600};
    let active=true;
    const lease={};
    const stop=vi.fn(()=>{active=false;});
    const monitor=registerDesktopMonitorSession({conversationId:'chat-a',active:()=>active},'session-a','Agent',{
      status:()=>({active,window:target,mode:'background',scope:'window',expiresAt:Date.now()+10000}) as DesktopState,
      token:()=>active?lease:undefined,
      stop,
    });
    monitor?.update('Inspect','Read fixture');
    h.windows.mockResolvedValue({windows:[target]});
    h.capture.mockResolvedValue([
      {id:'window:999:0',thumbnail:{isEmpty:()=>false,toPNG:()=>Buffer.from('other')}},
      {id:'window:101:0',thumbnail:{isEmpty:()=>false,toPNG:()=>Buffer.from('target')}},
    ]);
    const call=(name:string,event:unknown,input:unknown)=>h.handlers.get('desktop-monitor.'+name)!(event,input);
    expect(await call('snapshot',false,'chat-a')).toEqual([]);
    expect(await call('snapshot',true,'chat-b')).toEqual([]);
    expect(await call('frame',true,{conversationId:'chat-b',sessionId:'session-a'})).toBeNull();
    expect(h.capture).not.toHaveBeenCalled();
    expect(await call('snapshot',true,'chat-a')).toMatchObject([{action:'Inspect',windowId:'101'}]);
    expect(await call('frame',true,{conversationId:'chat-a',sessionId:'session-a'})).toMatchObject({png:Buffer.from('target').toString('base64')});
    expect(await call('stop',true,{conversationId:'chat-b',sessionId:'session-a'})).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    expect(await call('stop',true,{conversationId:'chat-a',sessionId:'session-a'})).toBe(true);
    expect(await call('frame',true,{conversationId:'chat-a',sessionId:'session-a'})).toBeNull();
    monitor?.remove();
  });
});
