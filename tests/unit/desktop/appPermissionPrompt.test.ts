import {beforeEach,describe,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>{
 const handlers=new Map<string,(event:any,payload?:unknown)=>unknown>();
 const mainFrame={};const webContents={mainFrame};
 const window={webContents,isDestroyed:()=>false,isMinimized:()=>false,isVisible:()=>true,isFocused:()=>true,focus:vi.fn(),restore:vi.fn(),show:vi.fn()};
 return {handlers,window,dialog:vi.fn()};
});
vi.mock('electron',()=>({ipcMain:{handle:(name:string,handler:any)=>h.handlers.set(name,handler)},dialog:{showMessageBox:h.dialog}}));
vi.mock('@process/bridge/applicationBridge',()=>({getApplicationMainWindow:()=>h.window}));
import {initAppPermissionPromptBridge,inAppPermissionPending,requestInAppPermission} from '@process/system/desktopAgent/appPermissionPrompt';
const owner={sender:h.window.webContents,senderFrame:h.window.webContents.mainFrame};
const read=(event=owner)=>h.handlers.get('tomny-app-permission:pending')!(event) as {id:string}|null;
const decide=(id:string,response:number,event=owner)=>h.handlers.get('tomny-app-permission:decide')!(event,{id,response});
const options={title:'Fixture',message:'Permit fixture',buttons:['Allow','Deny'],cancelId:1};
describe('in-app permission gate',()=>{
 beforeEach(()=>{initAppPermissionPromptBridge();h.dialog.mockClear();});
 it('requires exact trusted renderer, one-use request and explicit decision, no native dialog',async()=>{
  const result=requestInAppPermission(options);
  await vi.waitFor(()=>expect(read()).toBeTruthy());
  const id=read()!.id;
  expect(inAppPermissionPending()).toBe(true);
  expect(read({sender:{} as typeof owner.sender,senderFrame:{}})).toBeNull();
  expect(decide(id,0,{sender:owner.sender,senderFrame:{}})).toBe(false);
  expect(decide('stale',0)).toBe(false);
  expect(decide(id,3)).toBe(false);
  expect(await requestInAppPermission(options)).toEqual({response:1});
  expect(decide(id,0)).toBe(true);
  expect(await result).toEqual({response:0});
  expect(decide(id,0)).toBe(false);
  expect(h.dialog).not.toHaveBeenCalled();
 });
 it('cancels on abort and rejects late decisions',async()=>{
  const abort=new AbortController();
  const result=requestInAppPermission({...options,signal:abort.signal});
  await vi.waitFor(()=>expect(read()).toBeTruthy());
  const id=read()!.id;abort.abort();
  expect(await result).toEqual({response:1});
  expect(decide(id,0)).toBe(false);
  expect(inAppPermissionPending()).toBe(false);
  expect(h.dialog).not.toHaveBeenCalled();
 });
});
