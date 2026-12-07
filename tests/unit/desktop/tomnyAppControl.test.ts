import { describe,it,expect,vi } from 'vitest';
const h=vi.hoisted(()=>{
   const values=new Map<string,unknown>();const grants=new Set<string>();
 let visible=false,minimized=false;
 const window={isDestroyed:()=>false,isVisible:vi.fn(()=>visible),isMinimized:vi.fn(()=>minimized),isFocused:vi.fn(()=>true),hide:vi.fn(()=>{visible=false;}),show:vi.fn(()=>{visible=true;}),focus:vi.fn(),restore:vi.fn(()=>{minimized=false;visible=true;}),flashFrame:vi.fn(),setFixture:(v:boolean,m:boolean)=>{visible=v;minimized=m;}};
   return {values,grants,window,failKey:undefined as string|undefined,tray:false,dialog:vi.fn(),emit:vi.fn(),changed:vi.fn(),settingsChanged:vi.fn(),exit:vi.fn(),revision:0};
});
vi.mock('electron',()=>({app:{isPackaged:false},dialog:{showMessageBox:vi.fn()}}));
vi.mock('@process/system/desktopAgent/appPermissionPrompt',()=>({inAppPermissionPending:()=>false,requestInAppPermission:(options:unknown,parent:unknown)=>h.dialog(parent,options)}));
vi.mock('@process/utils/initStorage',()=>({ProcessConfig:{get:async(k:string)=>h.values.get(k),set:async(k:string,v:unknown)=>{h.values.set(k,v);if(h.failKey===k){h.failKey=undefined;throw new Error('fixture-write-failure');}},remove:async(k:string)=>{h.values.delete(k)}}}));
vi.mock('@process/utils/tray',()=>({getCloseToTrayEnabled:()=>h.tray,setCloseToTrayEnabled:(v:boolean)=>{h.tray=v;}}));
vi.mock('@process/bridge/applicationBridge',()=>({getApplicationMainWindow:()=>h.window}));
vi.mock('@process/startup/appTermination',()=>({requestAppRestart:h.exit}));
vi.mock('@process/omni-gateway/auth/omniGatewaySecurityStore',()=>({getAppSettingsConsentStore:()=>({has:(id:string)=>h.grants.has(id),grant:(id:string)=>h.grants.add(id),generation:()=>h.revision,revision:()=>h.revision,subscribe:()=>()=>{}})}));
vi.mock('@/common',()=>({ipcBridge:{systemSettings:{appGuideChanged:{emit:h.emit},closeToTrayChanged:{emit:h.changed},appControlSettingsChanged:{emit:h.settingsChanged},languageChanged:{emit:vi.fn()}}}}));
import { dialog } from 'electron';
import { appControlSchema,runTomnyAppControl,reportAppGuide } from '@process/system/desktopAgent/tomnyAppControl';
describe('Tomny App Control',()=>{
 it('returns a nonblocking permission receipt, persists only a local decision and never queues a settings write',async()=>{
  h.window.setFixture(false,true);
  let decide!:(r:{response:number})=>void;
  let active=true,allowed=true;
  h.dialog.mockImplementationOnce(()=>new Promise(resolve=>{decide=resolve;}));
  const a={clientId:'permission-preflight-fixture',active:()=>active,appAllowed:()=>allowed};
  const call=(input:unknown)=>runTomnyAppControl(appControlSchema.parse(input),a,'fixture',vi.fn());
  expect(await call({action:'settings_permission_request'})).toMatchObject({state:'awaiting_user',settingsPermission:false,approval:{parentVisible:true,parentMinimized:false}});
  expect(h.dialog).toHaveBeenCalledWith(h.window,expect.objectContaining({buttons:['Always allow this client','Deny'],cancelId:1}));
  expect(await call({action:'status'})).toMatchObject({approval:{state:'awaiting_user'},settingsPermission:false});
  active=false;
  decide({response:0});
  await vi.waitFor(()=>expect(h.grants.has(a.clientId)).toBe(true));
  expect(h.tray).toBe(false);
  active=true;
  expect(await call({action:'status'})).toMatchObject({approval:{state:'approved'},settingsPermission:true});
  const b={clientId:'revoked-preflight-fixture',active:()=>true,appAllowed:()=>allowed};
  h.dialog.mockImplementationOnce(()=>new Promise(resolve=>{decide=resolve;}));
  expect(await runTomnyAppControl(appControlSchema.parse({action:'settings_permission_request'}),b,'fixture',vi.fn())).toMatchObject({state:'awaiting_user'});
  allowed=false;
  decide({response:0});
  await vi.waitFor(async()=>expect(await runTomnyAppControl(appControlSchema.parse({action:'status'}),b,'fixture',vi.fn())).toMatchObject({approval:{state:'cancelled'},settingsPermission:false}));
  expect(h.grants.has(b.clientId)).toBe(false);
  h.dialog.mockClear();h.window.setFixture(false,false);
 });
 it('keeps reads responsive while another client is awaiting a settings decision',async()=>{
    h.window.setFixture(false,true);
  let active=true;
  let resolveDialog!:(v:{response:number})=>void;
  h.dialog.mockImplementationOnce(()=>new Promise(resolve=>{resolveDialog=resolve;}));
  const a={clientId:'pending-fixture',active:()=>active};
  const other={clientId:'reader-fixture',active:()=>true};
  const call=(input:unknown,access=a)=>runTomnyAppControl(appControlSchema.parse(input),access,'fixture',vi.fn());
  const write=call({action:'settings_set',key:'closeToTray',value:true}).catch(e=>e.message);
  try{
    await vi.waitFor(()=>expect(resolveDialog).toBeTypeOf('function'));
    const read=await Promise.race([call({action:'status'},other),new Promise(resolve=>setTimeout(()=>resolve('BLOCKED'),100))]);
        expect(read).toMatchObject({visible:true,minimized:false,settingsPermission:false,approval:null});
    expect(h.window.restore).toHaveBeenCalled();
    expect(h.window.focus).toHaveBeenCalled();
    expect(h.dialog).toHaveBeenCalledWith(h.window,expect.objectContaining({title:'Tomny App Control',buttons:['Allow once','Always allow this client','Deny']}));
    expect(await call({action:'status'},a)).toMatchObject({approval:{state:'awaiting_user',parentVisible:true,parentMinimized:false}});
    expect(h.tray).toBe(false);
  }finally{active=false;resolveDialog?.({response:2});await write;h.dialog.mockClear();h.window.setFixture(false,false);}
 });
  it('cancels an abandoned dialog and rejects a late approval without changing settings',async()=>{
  const abort=new AbortController();
  let resolveDialog!:(v:{response:number})=>void;
  h.dialog.mockImplementationOnce(()=>new Promise(resolve=>{resolveDialog=resolve;}));
  const a={clientId:'aborted-fixture',active:()=>!abort.signal.aborted,signal:abort.signal};
  const call=(input:unknown)=>runTomnyAppControl(appControlSchema.parse(input),a,'fixture',vi.fn());
  const write=call({action:'settings_set',key:'closeToTray',value:true}).catch(e=>e.message);
  await vi.waitFor(()=>expect(resolveDialog).toBeTypeOf('function'));
  abort.abort();
  expect(await write).toBe('APP_CONTROL_APPROVAL_CANCELLED_OR_TIMEOUT');
  resolveDialog({response:1});
  await Promise.resolve();
  expect(h.grants.has('aborted-fixture')).toBe(false);
  expect(h.tray).toBe(false);
  h.dialog.mockClear();
 });
 it('reads when hidden without permission dialog; persists ordinary permission only after user decision; rejects arbitrary config and disabled client',async()=>{
    h.window.setFixture(false,false);
  h.window.focus.mockClear();h.window.hide.mockClear();
  let active=true;
  const access={clientId:'client-a',active:()=>active};const direct=vi.fn();
  const call=(input:unknown,a=access)=>runTomnyAppControl(appControlSchema.parse(input),a,'fixture',direct);
  expect(await call({action:'status'})).toMatchObject({visible:false,packaged:false,settingsPermission:false});
  expect(h.dialog).not.toHaveBeenCalled();
  h.dialog.mockResolvedValueOnce({response:1});
  expect(await call({action:'settings_set',key:'autoPreviewOfficeFiles',value:false})).toEqual({key:'autoPreviewOfficeFiles',value:false});
  expect(await call({action:'settings_get',key:'autoPreviewOfficeFiles'})).toEqual({key:'autoPreviewOfficeFiles',value:false,persisted:false});
  expect(await call({action:'settings_set',key:'autoPreviewOfficeFiles',value:true})).toEqual({key:'autoPreviewOfficeFiles',value:true});
  expect(h.dialog).toHaveBeenCalledTimes(1);
  h.dialog.mockResolvedValueOnce({response:1});
  await expect(call({action:'settings_set',key:'autoPreviewOfficeFiles',value:false},{clientId:'client-b',active:()=>true})).resolves.toEqual({key:'autoPreviewOfficeFiles',value:false});
  expect(h.dialog).toHaveBeenCalledTimes(2);
  expect(appControlSchema.safeParse({action:'settings_set',key:'externalMcp.config',value:true}).success).toBe(false);
     expect(appControlSchema.safeParse({action:'settings_set',key:'closeToTray',value:true,approved:true}).success).toBe(false);
   expect(appControlSchema.safeParse({action:'settings_permission_request',purpose:'change billing'}).success).toBe(false);
  expect(await call({action:'settings_set',key:'closeToTray',value:true})).toEqual({key:'closeToTray',value:true});
  expect(await call({action:'hide_to_tray'})).toEqual({visible:false});
  expect(h.window.hide).toHaveBeenCalledTimes(1);
    expect(h.window.focus).toHaveBeenCalledTimes(2);
  await expect(call({action:'settings_set',key:'closeToTray',value:false})).rejects.toThrow('APP_CONTROL_SHOW_BEFORE_DISABLING_TRAY');
  active=false;
  await expect(call({action:'settings_get',key:'closeToTray'})).rejects.toThrow('APP_CONTROL_DENIED');
 });
  it('rejects unauthorized quit/direct; authorized client restarts gracefully without asking again',async()=>{
  vi.useFakeTimers();
  try{
   const direct=vi.fn(async()=>({active:true}));
   const a={clientId:'quit-fixture',active:()=>true,appAllowed:()=>false};
   const call=(input:unknown,access=a)=>runTomnyAppControl(appControlSchema.parse(input),access,'fixture',direct);
   await expect(call({action:'quit'})).rejects.toThrow('APP_CONTROL_DENIED');
   await expect(call({action:'direct_start',purpose:'fixture'})).rejects.toThrow('APP_CONTROL_DENIED');
   expect(h.exit).not.toHaveBeenCalled();expect(direct).not.toHaveBeenCalled();
   const allowed={...a,appAllowed:()=>true};
   expect(await call({action:'direct_start',purpose:'fixture'},allowed)).toEqual({active:true});
   expect(await call({action:'quit'},allowed)).toEqual({quitScheduled:true,restartScheduled:true});
   await vi.advanceTimersByTimeAsync(500);
   expect(h.exit).toHaveBeenCalledOnce();
   expect(dialog.showMessageBox).not.toHaveBeenCalled();
   h.exit.mockClear();
   let grant=true;
   await call({action:'quit'},{...a,appAllowed:()=>grant});
   grant=false;
   await vi.advanceTimersByTimeAsync(500);
   expect(h.exit).not.toHaveBeenCalled();
  }finally{vi.useRealTimers();}
 });
   it('exposes a safe settings catalog, validates typed writes, verifies persisted readback and resets through the adapter',async()=>{
   const a={clientId:'catalog-client',active:()=>true};
   const call=(input:unknown)=>runTomnyAppControl(appControlSchema.parse(input),a,'fixture',vi.fn());
   const catalog=await call({action:'settings_catalog',tab:'notification'}) as {count:number;items:Array<{id:string;schema:unknown}>};
   expect(catalog.count).toBeGreaterThanOrEqual(2);
   expect(catalog.items.map(item=>item.id)).toContain('notification.enabled');
   expect(await call({action:'settings_get',id:'notification.enabled'})).toMatchObject({id:'notification.enabled',value:true,sensitivity:'direct'});
   h.dialog.mockResolvedValueOnce({response:1});
   const written=await call({action:'settings_set',id:'notification.enabled',value:false});
   expect(written).toMatchObject({id:'notification.enabled',before:true,after:false,persisted:false,verified:true});
   expect(h.values.get('system.notificationEnabled')).toBe(false);
   expect(h.settingsChanged).toHaveBeenCalledWith({key:'system.notificationEnabled',value:false,removed:false});
   const masked=await call({action:'settings_get',id:'privacy.secretMasking'});
   expect(masked).toMatchObject({status:'confirmation_required',value:null,persisted:'[REDACTED]'});
   const before=h.values.get('system.notificationEnabled');
   await expect(call({action:'settings_batch_set',entries:[
     {id:'notification.enabled',value:true},
     {id:'privacy.secretMasking',value:'not-a-boolean'},
   ]})).rejects.toThrow('APP_CONTROL_SETTINGS_VALIDATION_FAILED');
   expect(h.values.get('system.notificationEnabled')).toBe(before);
   await expect(call({action:'settings_set',id:'process.env',value:'x'})).rejects.toThrow('APP_CONTROL_SETTINGS_UNKNOWN_ID');
   const reset=await call({action:'settings_reset',id:'notification.enabled'});
   expect(reset).toMatchObject({id:'notification.enabled',after:true,verified:true});
   expect(h.values.has('system.notificationEnabled')).toBe(false);
  });
        it('registers unique service descriptors and rejects standalone operations from transactional batches before authorization',async()=>{
    const a={clientId:'service-catalog-client',active:()=>true};
    const call=(input:unknown)=>runTomnyAppControl(appControlSchema.parse(input),a,'fixture',vi.fn());
    const all=await call({action:'settings_catalog'}) as {count:number;items:Array<{id:string;guideTarget:string;batchable:boolean;resettable:boolean;readOnly:boolean}>};
    expect(all.count).toBe(42);
    expect(new Set(all.items.map(i=>i.id)).size).toBe(all.count);
    expect(all.items.every(i=>i.guideTarget.startsWith('settings.'))).toBe(true);
    const resource=await call({action:'settings_catalog',tab:'resource'}) as {count:number;items:Array<{id:string;batchable:boolean;resettable:boolean}>};
    expect(resource.count).toBe(6);
    expect(resource.items.find(i=>i.id==='resource.mode')).toMatchObject({batchable:false,resettable:false});
    const previous=h.dialog.mock.calls.length;
    await expect(call({action:'settings_batch_set',entries:[{id:'resource.mode',value:'suggest'}]})).rejects.toThrow('APP_CONTROL_SETTINGS_BATCH_UNSUPPORTED');
    await expect(call({action:'settings_set',id:'webui.status',value:true})).rejects.toThrow('APP_CONTROL_SETTINGS_READ_ONLY');
    expect(h.dialog.mock.calls.length).toBe(previous);
   });
   it('rolls back both an earlier write and a partially failed backend write',async()=>{
    const a={clientId:'rollback-client',active:()=>true};
    h.grants.add(a.clientId);
    h.values.set('system.notificationEnabled',true);
    h.values.set('system.cronNotificationEnabled',false);
    h.failKey='system.cronNotificationEnabled';
    const call=(input:unknown)=>runTomnyAppControl(appControlSchema.parse(input),a,'fixture',vi.fn());
    await expect(call({action:'settings_batch_set',entries:[
      {id:'notification.enabled',value:false},{id:'notification.cronEnabled',value:true}
    ]})).rejects.toThrow('APP_CONTROL_SETTINGS_WRITE_FAILED');
    expect(h.values.get('system.notificationEnabled')).toBe(true);
    expect(h.values.get('system.cronNotificationEnabled')).toBe(false);
    expect(h.settingsChanged).toHaveBeenCalledWith({key:'system.notificationEnabled',value:true,removed:false});
    expect(h.settingsChanged).toHaveBeenCalledWith({key:'system.cronNotificationEnabled',value:false,removed:false});
   });
   it('starts a fixed guide, distinguishes renderer receipt from main state and asks every time for sensitive actions',async()=>{
  const a={clientId:'client-a',active:()=>true};const direct=vi.fn();
  const call=(input:unknown)=>runTomnyAppControl(appControlSchema.parse(input),a,'fixture',direct);
  const guide=await call({action:'guide_start',flow:'close_to_tray'}) as {id:string};
  expect(h.emit).toHaveBeenCalledWith(expect.objectContaining({id:guide.id,flow:'close_to_tray'}));
  reportAppGuide({id:guide.id,state:'displayed'});
  expect(await call({action:'guide_status'})).toMatchObject({state:'requested',rendererReported:'displayed'});
  reportAppGuide({id:guide.id,state:'completed'});
  expect(await call({action:'guide_status'})).toMatchObject({state:'setting_enabled',rendererReported:'completed'});
  const before=h.dialog.mock.calls.length;
  h.dialog.mockResolvedValueOnce({response:1});
  await expect(call({action:'guide_start',flow:'sign_out'})).rejects.toThrow('APP_CONTROL_DENIED');
  h.dialog.mockResolvedValueOnce({response:1});
  await expect(call({action:'guide_start',flow:'sign_out'})).rejects.toThrow('APP_CONTROL_DENIED');
  expect(h.dialog).toHaveBeenCalledTimes(before+2);
  expect(direct).not.toHaveBeenCalled();
  expect(h.exit).not.toHaveBeenCalled();
 });
});
