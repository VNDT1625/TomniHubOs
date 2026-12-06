import {describe,it,expect,vi} from 'vitest';
import {call,ID_A,ID_B,manifestOf,shimWith,workerOf} from './shimFixture';
import {fakeTabs,makeTab} from './portsFixture';

describe('side panel',()=>{
  const setup=()=>{
    const tabs=fakeTabs([makeTab(1,'https://a.example.com/',{active:true}),makeTab(2,'https://other.test/')]);
    const port={open:vi.fn(async()=>true),close:vi.fn()};
    const shim=shimWith({[ID_A]:manifestOf({permissions:['sidePanel'],side_panel:{default_path:'panel.html'}}),[ID_B]:manifestOf({permissions:['storage']})},{ports:{tabs:tabs.port,sidePanel:port}});
    return {shim,port};
  };
  it('only opens its own declared panel on the trusted toolbar action',async()=>{
    const {shim,port}=setup();
    expect(await call(shim,workerOf(ID_A),'sidePanel.open',{tabId:1})).toMatchObject({code:'PERMISSION_DENIED'});
    expect(await call(shim,workerOf(ID_B),'sidePanel.open',{tabId:1})).toMatchObject({code:'PERMISSION_DENIED'});
    expect(await call(shim,workerOf(ID_A),'sidePanel.setOptions',{path:'https://example.com/a.html'})).toMatchObject({code:'REJECTED'});
    expect(await call(shim,workerOf(ID_A),'sidePanel.getOptions',{})).toMatchObject({ok:true,value:{path:'panel.html',enabled:true}});
    expect(shim.invokeUserAction(ID_A)).toEqual({popup:'',tabId:1});
    expect(port.open).toHaveBeenCalledExactlyOnceWith(ID_A,1,'chrome-extension://'+ID_A+'/panel.html',true);
    shim.port.detach(ID_A);
    expect(port.close).toHaveBeenCalledWith(ID_A);
  });
  it('requires a recent one-use user action for explicit open and denies other tabs',async()=>{
    const {shim,port}=setup();
    await call(shim,workerOf(ID_A),'sidePanel.setPanelBehavior',{openPanelOnActionClick:false});
    shim.invokeUserAction(ID_A);
    expect(await call(shim,workerOf(ID_A),'sidePanel.open',{tabId:2})).toMatchObject({code:'REJECTED'});
    expect(await call(shim,workerOf(ID_A),'sidePanel.open',{tabId:1})).toMatchObject({ok:true});
    expect(await call(shim,workerOf(ID_A),'sidePanel.open',{tabId:1})).toMatchObject({code:'PERMISSION_DENIED'});
    expect(port.open).toHaveBeenCalledExactlyOnceWith(ID_A,1,'chrome-extension://'+ID_A+'/panel.html',false);
    shim.invokeUserAction(ID_A);
    shim.port.setSiteAccess(ID_A,{mode:'on-click',sites:[],sessionSites:[]});
    expect(await call(shim,workerOf(ID_A),'sidePanel.open',{tabId:1})).toMatchObject({code:'PERMISSION_DENIED'});
  });
});
