import {describe,it,expect} from 'vitest';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {SSEClientTransport} from '@modelcontextprotocol/sdk/client/sse.js';
import {createConnectorSchemaHost} from '@process/experimentalCore/adapters/connectorSchemaHost';
import {isTomnyHttpConnector,tomnyMcpServerCommand,tomnySurfaceSystemPrompt} from '@process/experimentalCore/adapters/tomnyCoreAdapter';
import type {Tool} from '@modelcontextprotocol/sdk/types.js';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {createInterface} from 'node:readline';
const fixture:Tool={name:'list_messages',description:'Fixture: list messages',inputSchema:{type:'object',properties:{query:{type:'string'}}}};
const connector={name:'connector-gmail',transport:'http' as const,url:'https://gmailmcp.googleapis.com/mcp/v1',registryId:'fixture'};
describe('Main-owned connector schema host',()=>{
  it('requires a registered connector and never hands the provider credential to the CLI',async()=>{
        expect(isTomnyHttpConnector(connector)).toBe(true);
    expect(tomnyMcpServerCommand({name:'connector-gmail',transport:'sse',url:'http://127.0.0.1:4100/sse',deferred:false})).toMatchObject({deferred:true});
    expect(isTomnyHttpConnector({...connector,registryId:undefined})).toBe(false);
    expect(isTomnyHttpConnector({...connector,name:'not-connector'})).toBe(false);
    const host=await createConnectorSchemaHost(connector.name,[fixture]);
    try{
      if(host.server.transport!=='sse')throw Error('Expected SSE bridge');
      expect(new URL(host.server.url).hostname).toBe('127.0.0.1');
      const unauthorized=await fetch(host.server.url);expect(unauthorized.status).toBe(401);
      const command=tomnyMcpServerCommand(host.server);
      expect(command).toMatchObject({type:'add_mcp_server',name:connector.name,transport:'sse',deferred:true});
      expect(JSON.stringify(command)).not.toContain(connector.url);
      const client=new Client({name:'schema-test',version:'1.0.0'});
      try{
        const headers=Object.fromEntries(host.server.headers!.map(h=>[h.name,h.value]));
        const transport=new SSEClientTransport(new URL(host.server.url),{requestInit:{headers}});
        await client.connect(transport);
        expect((await client.listTools()).tools).toEqual([fixture]);
        expect(await client.callTool({name:fixture.name,arguments:{query:'fixture'}})).toMatchObject({isError:true});
      }finally{await client.close();}
    }finally{await host.close();}
  },15000);
  const cli=path.resolve('resources','bundled-tomny-cli',process.platform+'-'+process.arch,process.platform==='win32'?'tomny.exe':'tomny');
  it.runIf(process.env.TOMNY_RUN_CLI_SMOKE==='1'&&existsSync(cli))('real bundled CLI emits ready and acknowledges a connector schema without Google credentials',async()=>{
    const host=await createConnectorSchemaHost(connector.name,[fixture]);
    const child=spawn(cli,['--json-stream','--system-prompt',tomnySurfaceSystemPrompt('chat',process.cwd(),{mode:'surface',patterns:['mcp__connector-gmail__*']},[{...connector,toolGuide:[{name:fixture.name}]}])],{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,PROVIDER:'openai',MODEL:'fixture-model',API_KEY:'fixture-only-not-a-secret',BASE_URL:'http://127.0.0.1:1/v1',OPENAI_API_KEY:'fixture-only-not-a-secret',OPENAI_BASE_URL:'http://127.0.0.1:1/v1'}});
    try{
      const toolName=await new Promise<string>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('CLI connector acknowledgement timed out')),12000);
        const finish=(err?:Error,value?:string)=>{clearTimeout(timer);if(err)reject(err);else resolve(value!);};
        child.once('error',finish);
        child.once('exit',code=>finish(Error('CLI exited: '+code)));
        child.stderr.resume();
        createInterface({input:child.stdout}).on('line',line=>{
          let event;try{event=JSON.parse(line);}catch{return;}
          if(event.type==='ready')child.stdin.write(JSON.stringify(tomnyMcpServerCommand(host.server))+'\n');
          if(event.type==='mcp_ready'&&event.name===connector.name){
            if(Array.isArray(event.tools)&&event.tools.includes(fixture.name))child.stdin.write(JSON.stringify({type:'context_snapshot'})+'\n');
            else finish(Error('CLI did not discover the connector fixture tool'));
          }
                    if(event.type==='context_snapshot'){
            const eager=(event.tools??[]) as Array<{name:string}>;
            if(eager.some(tool=>tool.name.includes(fixture.name)))finish(Error('Deferred connector tool became model-visible before ToolSearch'));
            else finish(undefined,fixture.name);
          }
          if(event.type==='error')finish(Error('CLI reported protocol error'));
        });
      });
      expect(toolName).toBe(fixture.name);
    }finally{child.kill();await host.close();}
  },20000);
});
