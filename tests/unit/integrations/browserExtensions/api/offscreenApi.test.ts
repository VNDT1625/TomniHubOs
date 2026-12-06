import {describe,it,expect,vi} from 'vitest';
import {call,ID_A,ID_B,manifestOf,shimWith,workerOf} from './shimFixture';
const setup=()=>{
  const docs=new Map<string,string>();
  const port={open:vi.fn(async(id:string,url:string)=>{docs.set(id,url);}),close:(id:string)=>{docs.delete(id);},exists:(id:string)=>docs.has(id)};
  const shim=shimWith({[ID_A]:manifestOf({permissions:['offscreen']}),[ID_B]:manifestOf({permissions:['storage']})},{ports:{offscreen:port}});
  const create=(url:string,reasons=['DOM_PARSER'])=>call(shim,workerOf(ID_A),'offscreen.createDocument',{url,reasons,justification:'fixture'});
  return {shim,docs,port,create};
};
describe('offscreen',()=>{
  it('only opens its own HTML and closes on detach',async()=>{
    const {shim,docs,create}=setup();
    expect(await create('html/worker.html')).toMatchObject({ok:true});
    expect(docs.get(ID_A)).toBe('chrome-extension://'+ID_A+'/html/worker.html');
    expect(await create('second.html')).toMatchObject({code:'REJECTED'});
    expect(await call(shim,workerOf(ID_B),'offscreen.hasDocument')).toMatchObject({code:'PERMISSION_DENIED'});
    shim.port.detach(ID_A);
    expect(docs.size).toBe(0);
  });
  it('refuses traversal, external origins and device-capture reasons',async()=>{
    const {create,port}=setup();
    for(const url of ['../x.html','https://a.example.com/x.html','//example.com/x.html','%2e%2e/x.html'])expect(await create(url)).toMatchObject({ok:false});
    expect(await create('x.html',['USER_MEDIA'])).toMatchObject({code:'INVALID_ARGUMENTS'});
    expect(port.open).not.toHaveBeenCalled();
  });
  it('cannot keep a document alive after permission or host reset',async()=>{
    const {shim,docs,create}=setup();
    await create('x.html');
    shim.port.setSiteAccess(ID_A,{mode:'on-click',sites:[],sessionSites:[]});
    expect(docs.size).toBe(0);
    await create('x.html');
    expect(await call(shim,workerOf(ID_A),'offscreen.closeDocument')).toMatchObject({ok:true});
    expect(docs.size).toBe(0);
  });
});
