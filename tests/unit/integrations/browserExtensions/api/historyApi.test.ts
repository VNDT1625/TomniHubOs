import {describe,it,expect} from 'vitest';
import {call,ID_A,ID_B,manifestOf,shimWith,workerOf} from './shimFixture';
import {fakeTabs,makeTab,eventsOf} from './portsFixture';
import type {NavigationEvent} from '@process/integrations/browserExtensions/api/groups/browser/webNavigation';
describe('session history',()=>{
  it('records only completed visits to approved hosts and discards on detach or permission change',async()=>{
    const tabs=fakeTabs([makeTab(1,'https://a.example.com/'),makeTab(2,'https://private.test/')]);
        const listeners=new Set<(event:NavigationEvent)=>void>();
    const nav=(event:NavigationEvent):void=>{for(const listener of listeners)listener(event);};
    const shim=shimWith({[ID_A]:manifestOf({permissions:['history'],host_permissions:['https://*.example.com/*']}),[ID_B]:manifestOf({permissions:['storage'],host_permissions:['<all_urls>']})},{ports:{tabs:tabs.port,webNavigation:{subscribe:listener=>{listeners.add(listener);return ()=>{listeners.delete(listener);};}}}});
        shim.port.setSiteAccess(ID_A,{mode:'all-sites',sites:[],sessionSites:[]});
    const events=eventsOf(shim);
    nav({phase:'before',tabId:1,url:'https://a.example.com/',timeStamp:Date.now()});
    expect(await call(shim,workerOf(ID_A),'history.search',{text:''})).toEqual({ok:true,value:[]});
    nav({phase:'completed',tabId:1,url:'https://a.example.com/',timeStamp:Date.now()});
    nav({phase:'completed',tabId:2,url:'https://private.test/',timeStamp:Date.now()});
    nav({phase:'completed',tabId:1,url:'https://a.example.com/',timeStamp:Date.now()});
    expect(await call(shim,workerOf(ID_A),'history.search',{text:''})).toMatchObject({ok:true,value:[{url:'https://a.example.com/',visitCount:2}]});
    expect(await call(shim,workerOf(ID_B),'history.search',{text:''})).toMatchObject({code:'PERMISSION_DENIED'});
    expect(events.filter(e=>e.name==='history.onVisited')).toHaveLength(2);
    expect(await call(shim,workerOf(ID_A),'history.deleteUrl',{url:'https://private.test/'})).toMatchObject({code:'REJECTED'});
    expect(await call(shim,workerOf(ID_A),'history.deleteAll')).toMatchObject({ok:true});
    expect(await call(shim,workerOf(ID_A),'history.search',{text:''})).toEqual({ok:true,value:[]});
    nav({phase:'completed',tabId:1,url:'https://a.example.com/',timeStamp:Date.now()});
    shim.port.detach(ID_A);
    shim.port.attach({extensionId:ID_A,packageId:'test',connectionId:'ext',manifest:manifestOf({permissions:['history']})});
    expect(await call(shim,workerOf(ID_A),'history.search',{text:''})).toEqual({ok:true,value:[]});
  });
});
