import {describe,it,expect,vi} from 'vitest';
import {call,ID_A,ID_B,manifestOf,shimWith,workerOf} from './shimFixture';
import {fakeTabs,makeTab} from './portsFixture';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createNativeMessagingPort,encodeNativeMessage,decodeNativeMessage} from '@process/integrations/browserExtensions/wiring/nativeMessagingPort';
describe('advanced extension APIs',()=>{
  const tabs=()=>fakeTabs([makeTab(1,'https://a.example.com/',{active:true}),makeTab(2,'https://a.example.com/other')]);
  it('native messaging requires permission and consumes a toolbar action exactly once',async()=>{
    const send=vi.fn(async()=>({pong:true})),cancel=vi.fn();
    const shim=shimWith({[ID_A]:manifestOf({permissions:['nativeMessaging']}),[ID_B]:manifestOf({permissions:['storage']})},{ports:{tabs:tabs().port,nativeMessaging:{send,cancel}}});
    const run=(id:string,host='com.example.host')=>call(shim,workerOf(id),'runtime.sendNativeMessage',host,{ping:true});
    expect(await run(ID_A)).toMatchObject({code:'PERMISSION_DENIED'});
    shim.invokeUserAction(ID_A);
    expect(await run(ID_B)).toMatchObject({code:'PERMISSION_DENIED'});
    expect(await run(ID_A,'C:/foo.exe')).toMatchObject({code:'INVALID_ARGUMENTS'});
    expect(await run(ID_A)).toMatchObject({ok:true,value:{pong:true}});
    expect(send).toHaveBeenCalledTimes(1);
    expect(await run(ID_A)).toMatchObject({code:'PERMISSION_DENIED'});
    shim.port.detach(ID_A);expect(cancel).toHaveBeenCalledWith(ID_A);
  });
    it.skipIf(process.platform!=='win32')('rejects a host manifest with the wrong origin and refuses execution when the user cancels',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'tomny-native-denial-'));
    try{
      const exe=path.join(root,'fixture.exe'),file=path.join(root,'host.json');
      await writeFile(exe,'Not an executable; never launched');
      const confirm=vi.fn(async()=>({response:1}));
      const port=createNativeMessagingPort(()=>({isDestroyed:()=>false,isFocused:()=>true}) as never,{showOpenDialog:async()=>({canceled:false,filePaths:[file]}),showMessageBox:confirm} as never);
      const manifest={name:'com.example.host',path:exe,type:'stdio',allowed_origins:['chrome-extension://'+ID_B+'/']};
      await writeFile(file,JSON.stringify(manifest));
      await expect(port.send(ID_A,'Fixture','com.example.host',{ping:true})).rejects.toMatchObject({code:'PERMISSION_DENIED'});
      expect(confirm).not.toHaveBeenCalled();
      await writeFile(file,JSON.stringify({...manifest,allowed_origins:['chrome-extension://'+ID_A+'/']}));
      await expect(port.send(ID_A,'Fixture','com.example.host',{ping:true})).rejects.toMatchObject({code:'REJECTED'});
      expect(confirm).toHaveBeenCalledOnce();
    }finally{await rm(root,{recursive:true,force:true});}
  });
  it('native framing rejects oversized, truncated and concatenated replies',()=>{
    const encoded=encodeNativeMessage({text:'tiếng Việt'});
    expect(decodeNativeMessage(encoded)).toEqual({text:'tiếng Việt'});
    expect(()=>decodeNativeMessage(encoded.subarray(0,-1))).toThrow();
    expect(()=>decodeNativeMessage(Buffer.concat([encoded,encoded]))).toThrow();
    expect(()=>encodeNativeMessage('x'.repeat(65536))).toThrow();
  });
  it('debugger accepts approved active tab and allowlisted commands only; closes on navigation',async()=>{
    const t=tabs(),attach=vi.fn(async()=>true),detach=vi.fn(),command=vi.fn(async()=>({metrics:[]}));
    const shim=shimWith({[ID_A]:manifestOf({permissions:['debugger'],host_permissions:['https://*.example.com/*']}),[ID_B]:manifestOf({permissions:['debugger'],host_permissions:['https://*.example.com/*']})},{ports:{tabs:t.port,debugger:{attach,detach,command}}});
    shim.port.setSiteAccess(ID_A,{mode:'all-sites',sites:[],sessionSites:[]});
    shim.port.setSiteAccess(ID_B,{mode:'all-sites',sites:[],sessionSites:[]});
    const run=(id:string,method:string,...args:unknown[])=>call(shim,workerOf(id),'debugger.'+method,...args);
    expect(await run(ID_A,'attach',{tabId:2},'1.3')).toMatchObject({code:'PERMISSION_DENIED'});
        expect(await run(ID_A,'attach',{tabId:1},'1.3')).toMatchObject({code:'PERMISSION_DENIED'});
    shim.invokeUserAction(ID_A);
    expect(await run(ID_A,'attach',{tabId:1},'1.3')).toMatchObject({ok:true});
    expect(await run(ID_B,'attach',{tabId:1},'1.3')).toMatchObject({code:'BUSY'});
    expect(await run(ID_B,'sendCommand',{tabId:1},'Performance.getMetrics')).toMatchObject({code:'PERMISSION_DENIED'});
    expect(await run(ID_A,'sendCommand',{tabId:1},'Runtime.evaluate',{expression:'1+1'})).toMatchObject({code:'INVALID_ARGUMENTS'});
    expect(await run(ID_A,'sendCommand',{tabId:1},'Performance.getMetrics')).toMatchObject({ok:true,value:{metrics:[]}});
    expect(command).toHaveBeenCalledTimes(1);
    t.emit({type:'updated',tab:makeTab(1,'https://a.example.com/',{active:true}),changes:{status:'loading'}});
    expect(await run(ID_A,'sendCommand',{tabId:1},'Performance.getMetrics')).toMatchObject({code:'PERMISSION_DENIED'});
    expect(detach).toHaveBeenCalledWith(ID_A);
    shim.dispose();
  });
});
