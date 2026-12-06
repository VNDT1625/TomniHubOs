import {describe,it,expect,vi} from 'vitest';
import {call,ID_A,ID_B,manifestOf,shimWith,workerOf} from './shimFixture';
describe('interactive identity',()=>{
  const origin='https://'+ID_A+'.chromiumapp.org';
  it('only returns an owner-specific redirect and requires interactive HTTPS',async()=>{
    const launch=vi.fn(async()=>origin+'/callback?code=fixture');
    const shim=shimWith({[ID_A]:manifestOf({permissions:['identity']}),[ID_B]:manifestOf({permissions:['storage']})},{ports:{identity:{launch,cancel:()=>undefined}}});
    expect(await call(shim,workerOf(ID_A),'identity.getRedirectURL','callback')).toEqual({ok:true,value:origin+'/callback'});
    expect(await call(shim,workerOf(ID_B),'identity.launchWebAuthFlow',{url:'https://example.com',interactive:true})).toMatchObject({code:'PERMISSION_DENIED'});
    expect(await call(shim,workerOf(ID_A),'identity.launchWebAuthFlow',{url:'https://example.com',interactive:false})).toMatchObject({code:'UNSUPPORTED'});
    expect(await call(shim,workerOf(ID_A),'identity.launchWebAuthFlow',{url:'file:///tmp/test',interactive:true})).toMatchObject({code:'REJECTED'});
    expect(launch).not.toHaveBeenCalled();
    expect(await call(shim,workerOf(ID_A),'identity.launchWebAuthFlow',{url:'https://example.com/auth',interactive:true})).toEqual({ok:true,value:origin+'/callback?code=fixture'});
    launch.mockResolvedValueOnce('https://'+ID_B+'.chromiumapp.org/callback?code=fixture');
    expect(await call(shim,workerOf(ID_A),'identity.launchWebAuthFlow',{url:'https://example.com/auth',interactive:true})).toMatchObject({code:'REJECTED'});
  });
  it('rejects the callback after the extension detaches',async()=>{
    let complete:(value:string)=>void=()=>undefined;
    const cancel=vi.fn();
    const shim=shimWith({[ID_A]:manifestOf({permissions:['identity']})},{ports:{identity:{launch:()=>new Promise<string>(resolve=>{complete=resolve;}),cancel}}});
    const pending=call(shim,workerOf(ID_A),'identity.launchWebAuthFlow',{url:'https://example.com/auth',interactive:true});
    await Promise.resolve();
    shim.port.detach(ID_A);
    complete(origin+'/callback');
    expect(await pending).toMatchObject({code:'REJECTED'});
    expect(cancel).toHaveBeenCalledWith(ID_A);
  });
});
