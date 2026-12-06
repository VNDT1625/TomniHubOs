/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from 'vitest';

type Listener = (...args: any[]) => void;
const mock = vi.hoisted(() => {
  const handlers = new Map<string, Listener>();
  let hook: Listener | null = null;
  const windows: any[] = [];
    const focusChat = vi.fn(() => true);
  let pressureListener: ((s:{sampledAt:number;cpu:number;memory:number})=>void)|undefined;
  const unsubscribe=vi.fn(()=>{pressureListener=undefined;});
  const subscribe=vi.fn((fn:typeof pressureListener)=>{pressureListener=fn;return unsubscribe;});
  const setHook = vi.fn((next: Listener | null) => { hook = next; });
  const makeWindow = vi.fn((opts: any) => {
    const events = new Map<string, Listener>();
    const wc = { mainFrame: {}, isDestroyed: () => false, send: vi.fn(), on: vi.fn(), setWindowOpenHandler: vi.fn() };
    const win = {
      opts, webContents: wc, isDestroyed: () => false, isVisible: () => true, isFocused: () => false,
      isMinimized: () => false, restore: vi.fn(), show: vi.fn(), hide: vi.fn(), focus: vi.fn(),
      getBounds: () => ({x:0,y:0,width:320,height:380}), setBounds: vi.fn(), setAlwaysOnTop: vi.fn(),
      flashFrame: vi.fn(), showInactive: vi.fn(), minimize: vi.fn(),
      once: (name:string, cb:Listener)=>events.set(name,cb), on: (name:string,cb:Listener)=>events.set(name,cb),
      loadFile: vi.fn(async()=>{}), loadURL: vi.fn(async()=>{}),
      destroy: vi.fn(()=>events.get('closed')?.())
    };
    windows.push(win); return win;
  });
  return {handlers,windows,focusChat,setHook,makeWindow,subscribe,unsubscribe,pressure:(sampledAt:number,cpu:number,memory:number)=>pressureListener?.({sampledAt,cpu,memory}),event:(name:string,data:unknown)=>hook?.(name,data)};
});
vi.mock('electron',()=>({
  app:{isPackaged:true,commandLine:{getSwitchValue:()=>''}},
  BrowserWindow:function FakeWindow(opts:unknown){return mock.makeWindow(opts);},
  ipcMain:{on:(c:string,f:Listener)=>mock.handlers.set(c,f),removeListener:(c:string)=>mock.handlers.delete(c),handle:(c:string,f:Listener)=>mock.handlers.set(c,f),removeHandler:(c:string)=>mock.handlers.delete(c)},
  screen:{getPrimaryDisplay:()=>({workArea:{x:0,y:0,width:1920,height:1080}}),getDisplayMatching:()=>({workArea:{x:0,y:0,width:1920,height:1080}})}
}));
vi.mock('@/process/services/i18n',()=>({default:{language:'vi-VN'}}));
vi.mock('@/common/adapter/main',()=>({setPetNotifyHook:mock.setHook}));
vi.mock('@/process/utils/tray',()=>({focusTrayConversation:mock.focusChat}));
vi.mock('@/process/system/systemInfoService',()=>({getSystemInfoService:()=>({onPressureSample:mock.subscribe})}));
import { createPetWindow, destroyPetWindow, togglePetWindow, setPetDndMode, setPetConfirmEnabled, resizePetWindow } from '@/process/pet/petManager';

const current = () => mock.windows.at(-1);
const latest = () => current().webContents.send.mock.calls.at(-1)?.[1];
const command = (action: unknown, trusted=true) => {
  const wc=current().webContents;
  mock.handlers.get('pet:game-command')?.({sender:wc,senderFrame:trusted?wc.mainFrame:{}},action);
};
afterEach(()=>{destroyPetWindow();setPetDndMode(false);setPetConfirmEnabled(true);mock.windows.length=0;vi.clearAllMocks();});
describe('Fishing Retreat native window',()=>{
  it('creates an isolated window, preserves it on hide, and removes the event hook when disabled',()=>{
    createPetWindow();
    expect(current().opts.webPreferences).toMatchObject({contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true});
    togglePetWindow();
    expect(current().hide).toHaveBeenCalledOnce();
    resizePetWindow(360);
    expect(current().setBounds).toHaveBeenCalledWith(expect.objectContaining({width:480,height:540}));
    destroyPetWindow();
    expect(mock.handlers.has('pet:game-command')).toBe(false);
        expect(mock.setHook).toHaveBeenLastCalledWith(null);
    expect(mock.unsubscribe).toHaveBeenCalledOnce();
  });
    it('uses existing CPU and RAM samples, emits only changes, and retains notices while paused',()=>{
    createPetWindow();command('ready');expect(latest().pressure).toBe('normal');
    mock.pressure(1,88,50);expect(latest().pressure).toBe('normal');
    mock.pressure(2,88,50);expect(latest().pressure).toBe('low-motion');
    mock.pressure(3,45,96);expect(latest().pressure).toBe('paused');
    mock.event('conversation.native.response-stream',{conversation_id:'ask-1',type:'permission'});
    expect(latest().notices[0].kind).toBe('permission');expect(latest().pressure).toBe('paused');
    mock.pressure(4,40,50);mock.pressure(5,40,50);expect(latest().pressure).toBe('paused');
    mock.pressure(6,40,50);expect(latest().pressure).toBe('normal');
  });
  it('prioritizes permission notices and only opens the original chat from a trusted game frame',()=>{
    createPetWindow();
    mock.event('conversation.native.turn-completed',{session_id:'done-1',status:'finished',state:'ai_waiting_input'});
    mock.event('conversation.native.response-stream',{conversation_id:'ask-1',type:'permission',data:{description:'private'}});
    expect(latest().notices).toEqual([{id:'ask-1',kind:'permission'},{id:'done-1',kind:'finished'}]);
    command('dismiss-notice');expect(latest().notices[0].kind).toBe('permission');
    command('open-notice',false);expect(mock.focusChat).not.toHaveBeenCalled();
    command('open-notice');expect(mock.focusChat).toHaveBeenCalledWith('ask-1');
    expect(latest().notices).toEqual([{id:'done-1',kind:'finished'}]);
    command('approve');expect(mock.focusChat).toHaveBeenCalledTimes(1);
  });
  it('distinguishes failures and cancellation, mutes alerts, and validates pin commands',()=>{
    createPetWindow();
    mock.event('conversation.native.turn-completed',{session_id:'failed',status:'finished',state:'error'});
    mock.event('conversation.native.turn-completed',{session_id:'cancelled',status:'finished',state:'stopped'});
    expect(latest().notices.map((n:any)=>n.kind)).toEqual(['stopped','error']);
    mock.event('unknown',{session_id:'fake',status:'finished'});
    expect(latest().notices).toHaveLength(2);
    command('pin',false);expect(current().setAlwaysOnTop).not.toHaveBeenCalled();
    command('pin');expect(current().setAlwaysOnTop).toHaveBeenCalledWith(true);
    setPetDndMode(true);expect(latest().notices).toEqual([]);
    setPetDndMode(false);setPetConfirmEnabled(false);
    mock.event('conversation.native.response-stream',{conversation_id:'ask',type:'permission'});
    expect(latest().notices).toHaveLength(2);
    command('pin');expect(current().setAlwaysOnTop).toHaveBeenLastCalledWith(false);
  });
});
