import {describe,it,expect} from 'vitest';
import {ID_A,ID_B,manifestOf,shimWith} from './shimFixture';
import {fakeTabs,makeTab,eventsOf} from './portsFixture';
import type {NetworkEvent} from '@process/integrations/browserExtensions/api/groups/browser/webRequest';
describe('passive webRequest',()=>{
  it('disables the observation hook before any DNR-capable extension loads',()=>{
    const states:boolean[]=[];
    const shim=shimWith({[ID_A]:manifestOf({permissions:['webRequest'],declarative_net_request:undefined})},{ports:{webRequest:{subscribe:()=>()=>undefined,setEnabled:enabled=>{states.push(enabled);}}}});
    expect(states.at(-1)).toBe(true);
    shim.port.attach({extensionId:ID_B,packageId:'test',connectionId:'b',manifest:manifestOf({permissions:['declarativeNetRequest']})});
    expect(states.at(-1)).toBe(false);
    shim.port.detach(ID_B);
    expect(states.at(-1)).toBe(true);
    shim.port.detach(ID_A);
    expect(states.at(-1)).toBe(false);
  });
  it('requires both top-level and resource host approval, excludes hidden tabs, and never sends headers',()=>{
    const tabs=fakeTabs([makeTab(1,'https://a.example.com/'),makeTab(2,'https://private.test/')]);
    let emit:(event:NetworkEvent)=>void=()=>undefined;
    const shim=shimWith({[ID_A]:manifestOf({permissions:['webRequest'],host_permissions:['https://*.example.com/*']}),[ID_B]:manifestOf({permissions:['storage'],host_permissions:['<all_urls>']})},{ports:{tabs:tabs.port,webRequest:{subscribe:listener=>{emit=listener;return ()=>undefined;}}}});
    shim.port.setSiteAccess(ID_A,{mode:'all-sites',sites:[],sessionSites:[]});
    const events=eventsOf(shim);
    const request:NetworkEvent={phase:'completed',requestId:'1',tabId:1,url:'https://a.example.com/a.js',method:'GET',type:'script',timeStamp:Date.now(),statusCode:200};
    emit({...request,tabId:2});emit({...request,tabId:999});emit({...request,url:'https://private.test/a.js'});emit(request);
    expect(events).toEqual([{extensionId:ID_A,name:'webRequest.onCompleted',payload:{requestId:'1',tabId:1,url:request.url,method:'GET',type:'script',timeStamp:request.timeStamp,statusCode:200,frameId:-1,parentFrameId:-1}}]);
    shim.port.detach(ID_A);emit(request);expect(events).toHaveLength(1);
  });
});
