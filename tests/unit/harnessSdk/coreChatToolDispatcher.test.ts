import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { startCoreWorkspaceReadHost, stopCoreWorkspaceReadHosts } from '@process/resources/nativeFile/coreWorkspaceMcpHost';
import { createCoreChatToolDispatcher } from '@process/agentRuntime/harness/coreChatToolDispatcher';
import { authorizeCoreChatAction, harnessToolPermissionId, withCoreChatSecretRefs } from '@process/agentRuntime/harness/coreChatAuthorization';
import { runNativeWithPackageToolset } from '@process/agentRuntime/harness/nativeToolsetHost';
import { runPackageHarness } from '@process/agentRuntime/harness/packageHarnessRuntime';
import type { CoreRunInput, CoreAdapterEvent } from '@process/experimentalCore/adapters/coreAdapter';
import type { HarnessToolsetContribution } from '@/common/types/harnessPackage';
import { wasmFixture } from '../../../packages/harness-sdk/src/wasmFixture';

const folders:string[]=[];
afterEach(async()=>{await stopCoreWorkspaceReadHosts();for(const folder of folders.splice(0))rmSync(folder,{recursive:true,force:true});});
async function fixture(){
  const folder=mkdtempSync(path.join(os.tmpdir(),'core-chat-'));
  folders.push(folder);
  const filePath=path.join(folder,'read.txt');
  writeFileSync(filePath,'Real Core workspace fixture');
  const host=await startCoreWorkspaceReadHost(folder);
  const server={name:'tomny-core-workspace',url:host.url,headers:host.headers,toolGuide:[{name:'tomny_read',description:'Read workspace file'},{name:'not_granted',description:'Must not expose'}]};
  const events:CoreAdapterEvent[]=[];
  const permission=vi.fn(async(_request:Parameters<CoreRunInput['requestPermission']>[0])=>true);
  const input:CoreRunInput={sessionId:'s',target:{id:'tomny',name:'Tomny',protocol:'tomny-json-stream',candidates:[],args:[],detail:'',runnable:true,detected:true,available:true,command:'fixture'},prompt:'read file',workspace:folder,modelKey:'app-provider:p:m',permissionMode:'read-only',surface:'chat',mcpServers:[server],toolCatalog:{mode:'surface',patterns:['tomny_read']},signal:new AbortController().signal,emit:e=>events.push(e),requestPermission:permission};
  return {server,filePath,input,events,permission};
}
const toolset:HarnessToolsetContribution={id:'fixture',title:'Fixture',scope:'chat',abi:'wasm-json-v1',tools:[],coreTools:['tomny_read']};
describe('interactive Core API parity',()=>{
  it('uses a real MCP Core host in both custom execution and native replacement toolset',async()=>{
    const f=await fixture();
    const ensureActive=async()=>{};
    const execution={id:'fixture',title:'Fixture',abi:'wasm-json-v1' as const,wasm:wasmFixture([{kind:'tool',id:'tomny_read',input:{filePath:f.filePath}},{kind:'return',text:'done'}])};
    await runPackageHarness(f.input,{execution,toolset,ensureActive},vi.fn());
    expect(f.events).toContainEqual(expect.objectContaining({type:'tool-result',tool:'tomny_read',outcome:'success'}));
    const run=vi.fn(async(input:CoreRunInput)=>{
      expect(input.toolCatalog?.patterns).toEqual(['harness_core_0']);
      await expect(input.exclusiveToolCall!('mcp__tomny_harness__harness_core_0',{input:{filePath:f.filePath}},'native')).resolves.toContain('Real Core workspace fixture');
      await expect(input.exclusiveToolCall!('not_granted',{},'bad')).rejects.toThrow('HARNESS_TOOL_NOT_IN_TOOLSET');
    });
    await runNativeWithPackageToolset(f.input,{protocol:'tomny-json-stream',listModels:async()=>[],dispose:async()=>{},run},toolset,ensureActive);
    expect(run).toHaveBeenCalledOnce();
    expect(f.permission).toHaveBeenCalledTimes(2);
    for(const [request] of f.permission.mock.calls) expect(request).toMatchObject({tool:'tomny_read',allowByMode:true,forceFresh:false});
  },20000);
    it('exposes the same Main-owned session action journal to both custom execution and replacement toolset',async()=>{
    const f=await fixture();
    const sessionActions=vi.fn(async(_query:unknown)=>({session_scoped:true as const,entries:[{kind:'tool.completed',sequence:3}]}));
    const input={...f.input,sessionActions};
    const selection={...toolset,coreTools:['tomny_session_actions']};
    const execution={id:'journal',title:'Journal',abi:'wasm-json-v1' as const,wasm:wasmFixture([{kind:'tool',id:'tomny_session_actions',input:{limit:1}},{kind:'return',text:'done'}])};
    await runPackageHarness(input,{execution,toolset:selection,ensureActive:async()=>{}},vi.fn());
    expect(sessionActions).toHaveBeenCalledWith({limit:1});
    const run=vi.fn(async(value:CoreRunInput)=>{
      expect(value.toolCatalog?.patterns).toContain('tomny_session_actions');
      await expect(value.exclusiveToolCall!('tomny_session_actions',{input:{limit:2}},'journal')).resolves.toContain('tool.completed');
    });
    await runNativeWithPackageToolset(input,{protocol:'tomny-json-stream',listModels:async()=>[],dispose:async()=>{},run},selection,async()=>{});
    expect(sessionActions).toHaveBeenCalledWith({limit:2});
    await expect(runPackageHarness(input,{execution,toolset,ensureActive:async()=>{}},vi.fn())).rejects.toThrow('HARNESS_TOOL_NOT_IN_TOOLSET');
    expect(sessionActions).toHaveBeenCalledTimes(2);
  });
  it('rejects unselected tools, denied permissions, and revocation after approval before live call',async()=>{
    const f=await fixture();
    let live=true;
    let deny=false;
    let revoke=false;
    const authorize=vi.fn(async()=>{if(deny)throw new Error('DENIED');if(revoke)live=false;});
    const dispatcher=createCoreChatToolDispatcher({servers:[f.server],patterns:['tomny_read','not_granted'],selected:['tomny_read'],signal:f.input.signal,authorize,refresh:async server=>live?server:undefined});
    try{
      expect(await dispatcher.list()).toEqual([{tool:'tomny_read',description:'Read workspace file'}]);
      await expect(dispatcher.invoke('not_granted',{},'bad')).rejects.toThrow('CORE_CHAT_TOOL_NOT_GRANTED');
      expect(authorize).not.toHaveBeenCalled();
      deny=true;
      await expect(dispatcher.invoke('tomny_read',{filePath:f.filePath},'deny')).rejects.toThrow('DENIED');
      deny=false;revoke=true;
      await expect(dispatcher.invoke('tomny_read',{filePath:f.filePath},'revoked')).rejects.toThrow('CORE_CHAT_TOOL_REVOKED');
      expect(authorize).toHaveBeenCalledTimes(2);
    }finally{await dispatcher.close();}
  },20000);
    it('retains a real stdio connector session and gates its state-changing tool by canonical identity',async()=>{
    const f=await fixture();
    const script=path.join(f.input.workspace,'connector.cjs');
    writeFileSync(script,`
      const rl=require('node:readline').createInterface({input:process.stdin});
      let count=0;
      rl.on('line',line=>{
        const m=JSON.parse(line);
        if(m.id===undefined)return;
        let result;
        if(m.method==='initialize')result={protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}};
        else if(m.method==='tools/list')result={tools:[{name:'counter',description:'Increment fixture state',inputSchema:{type:'object'}}]};
        else if(m.method==='tools/call')result={content:[{type:'text',text:String(++count)}]};
        else result={};
        process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');
      });
    `);
    const server={name:'fixture',transport:'stdio' as const,registryId:'fixture-id',command:process.execPath,args:[script],toolGuide:[{name:'counter'}]};
    const tool='mcp__fixture__counter';
    let approved=true;
    const input={...f.input,permissionMode:'workspace-write' as const,requestPermission:vi.fn(async()=>approved)};
    const dispatcher=createCoreChatToolDispatcher({servers:[server],patterns:[tool],signal:input.signal,refresh:async value=>value,authorize:(name,args,id)=>authorizeCoreChatAction(input,name,args,id)});
    try{
      expect(await dispatcher.list()).toEqual([{tool,description:''}]);
      expect(await dispatcher.invoke(tool,{},'first')).toEqual([{type:'text',text:'1'}]);
      approved=false;
      await expect(dispatcher.invoke(tool,{},'denied')).rejects.toThrow('HARNESS_TOOL_DENIED');
      approved=true;
      expect(await dispatcher.invoke(tool,{},'second')).toEqual([{type:'text',text:'2'}]);
    }finally{await dispatcher.close();}
  },20000);
  it('uses the Main secret reference gate rather than handing plaintext to the module',async()=>{
    const f=await fixture();
    const {createSessionSecretVault}=await import('@process/agentRuntime/secretVault');
    const {createSessionPlaceholderStores}=await import('@process/services/agentChat/permission/sessionPlaceholderStores');
    const stores=createSessionPlaceholderStores(createSessionSecretVault());
    const secret='Zq8Lm2Rx7Vb';
    const masked=await stores.storeFor('test').mask(secret,[{start:0,end:secret.length,type:'password'}]);
    const ref='{{secret:'+masked.replacements[0].n+':password}}';
    const input={...f.input,placeholderGate:stores.gateFor('test')};
    const execute=vi.fn(async(args:Record<string,unknown>)=>({echo:args.content}));
    const result=await withCoreChatSecretRefs(input,'tomny_write',{filePath:f.filePath,content:ref},execute);
    expect(execute).toHaveBeenCalledWith({filePath:f.filePath,content:secret});
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(JSON.stringify(result)).toContain(ref);
    expect(f.permission).toHaveBeenCalledWith(expect.objectContaining({forceFresh:true}));
    await expect(withCoreChatSecretRefs(input,'mcp__unknown__write',{content:ref},execute)).rejects.toThrow('TOOL_NOT_TRUSTED');
    expect(execute).toHaveBeenCalledTimes(1);
    stores.end('test');
  });
  it('applies native permission modes and hook decisions with the same canonical identity',async()=>{
    const f=await fixture();
    await expect(authorizeCoreChatAction(f.input,'mcp__fixture__write',{},'write')).rejects.toThrow('CORE_CHAT_TOOL_PERMISSION_MODE_DENIED');
    expect(f.permission).not.toHaveBeenCalled();
    await expect(authorizeCoreChatAction({...f.input,preToolUse:async()=>({action:'deny',reason:'denied'})},'tomny_read',{},'deny')).rejects.toThrow('HARNESS_TOOL_HOOK_DENIED');
    expect(f.permission).not.toHaveBeenCalled();
    await authorizeCoreChatAction({...f.input,preToolUse:async()=>({action:'ask',detail:'Fresh approval'})},'tomny_read',{},'ask');
    expect(f.permission).toHaveBeenLastCalledWith(expect.objectContaining({tool:'tomny_read',forceFresh:true,detail:'Fresh approval'}));
    expect(harnessToolPermissionId(toolset,'x')).not.toBe(harnessToolPermissionId({...toolset,id:'other'},'x'));
  });
});
