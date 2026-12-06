import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { OwnedStdioTransport as StdioClientTransport } from '@process/resources/nativePlatform/ownedStdioTransport';
import { dedupeCoreMcpServers, type CoreMcpServer } from '@process/experimentalCore/adapters/coreAdapter';
import { toolNameAllowed } from '@process/toolselect/builtinToolCatalog';
import { hasPlaceholderRef } from '@process/services/security/sessionTempSecrets';
import { connectorAnnotationCache } from '@process/connectors/toolClass';
import { brokerRuntimeFetch } from '@process/connectors/brokerRuntimeAccess';
import { redactSecretText } from '@process/agentRuntime/agentMesh/security';
import { redactResolvedSecrets, resolveCatalogTransport } from '@process/resources/mcpRegistry/packageMcpLaunch';
import { stdioServerEnv } from '@process/resources/nativePlatform/mcpDrivers';

/** The interactive chat port consumes Main-resolved capabilities, not Workflow child grants.
 * It has no permission authority. The caller MUST authorize each canonical tool via Core before invoking.
 * Remote transport is resolved from the current catalog; module-provided addresses and commands never enter this port.
 */
/** Revalidate the same Main-approved launch, without accepting credentials, addresses or commands from a package. */
export async function refreshCoreChatToolServer(server: CoreMcpServer, conversationId?: string): Promise<CoreMcpServer | undefined> {
  if (!server.registryId) return server;
  const { getMcpRegistry } = await import('@process/resources/mcpRegistry/mcpRegistryBridge');
  const entry = (await getMcpRegistry().list()).find(item => item.id === server.registryId && item.enabled && item.name === server.name);
    if (!entry) return undefined;
  if (entry.extension?.pluginScope) {
    const { resolveHookConversation } = await import('@process/integrations/hookRuntime/hookDispatcher');
    const scopes = conversationId ? (await resolveHookConversation(conversationId))?.appliedPluginScopes : undefined;
    if (!scopes?.includes(entry.extension.pluginScope)) return undefined;
  }
  const { transport } = await resolveCatalogTransport(entry);
  const equal = (a: unknown,b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const pairs = (values: Array<{name:string;value:string}>) => Object.entries(Object.fromEntries(values.map(({name,value})=>[name,value]))).sort(([a],[b])=>a.localeCompare(b));
  if (server.transport === 'stdio') {
    if (transport.type !== 'stdio' || transport.command !== server.command || transport.cwd !== server.cwd || !equal(transport.args ?? [], server.args ?? []) || !equal(pairs(server.env ?? []),pairs(Object.entries(transport.env ?? {}).map(([name,value])=>({name,value}))))) return undefined;
  } else {
    if (transport.type === 'stdio' || transport.url !== server.url || (transport.type === 'sse') !== (server.transport === undefined || server.transport === 'sse') || !equal(pairs(server.headers ?? []),pairs(Object.entries(transport.headers ?? {}).map(([name,value])=>({name,value}))))) return undefined;
  }
  return server;
}

export function createCoreChatToolDispatcher(input: {
  servers: readonly CoreMcpServer[];
    patterns: readonly string[];
  selected?: readonly string[];
  signal: AbortSignal;
  authorize: (name: string, args: Record<string, unknown>, callId: string) => Promise<void>;
      refresh: (server: CoreMcpServer) => Promise<CoreMcpServer | undefined>;
  beforeInvoke?: ()=>Promise<void>;
  withSecretRefs?: <T>(tool:string,args:Record<string,unknown>,execute:(args:Record<string,unknown>)=>Promise<T>)=>Promise<T>;
}) {
  const servers = dedupeCoreMcpServers(input.servers);
  const prefix = (server: CoreMcpServer) => 'mcp__' + server.name.trim().replace(/[^A-Za-z0-9_-]/gu, '_') + '__';
  const canonical = (server: CoreMcpServer, name: string) => prefix(server) + name;
    const toolId = (server: CoreMcpServer, name: string) => !server.registryId && toolNameAllowed(name,input.patterns) ? name : canonical(server,name);
  const allowed = (server: CoreMcpServer, name: string) => {
    const id = toolId(server,name);
    return toolNameAllowed(id,input.patterns) && (!input.selected || input.selected.includes(id) || input.selected.includes(canonical(server,name)));
  };
  const catalog = new Map<string, {server: CoreMcpServer; name: string; description: string}>();
    let closed = false;
  type LiveConnection={client:Client;safeText:(text:string)=>string;close:()=>Promise<void>};
  const connections=new Map<string,Promise<LiveConnection>>();
  const closeConnection=async(name:string)=>{
    const pending=connections.get(name);connections.delete(name);
    if(pending) await pending.then(connection=>connection.close(),():undefined=>undefined);
  };
  const check = () => { input.signal.throwIfAborted(); if (closed) throw new Error('CORE_CHAT_TOOL_CLOSED'); };
    const open = async (server:CoreMcpServer):Promise<LiveConnection> => {
    check();
    const values = (server.transport === 'stdio' ? server.env : server.headers) ?? [];
    const secrets = values.flatMap(({value}) => /^Bearer /iu.test(value) ? [value, value.slice(7)] : [value]).filter(value => value.length >= 6);
    const safeText = (text: string) => redactSecretText(redactResolvedSecrets(text, secrets)).text;
    const client = new Client({name:'tomny-core-chat',version:'1.0.0'});
    let transport: import('@modelcontextprotocol/sdk/shared/transport.js').Transport;
    if (server.transport === 'stdio') {
      if (!server.registryId) throw new Error('CORE_CHAT_TOOL_UNVERIFIED_LAUNCH');
      transport = new StdioClientTransport({command:server.command,args:server.args ?? [],cwd:server.cwd,env:stdioServerEnv(Object.fromEntries(values.map(({name,value})=>[name,value]))),stderr:'pipe'});
      (transport as StdioClientTransport).stderr?.on('data',()=>undefined);
    } else {
      const url = new URL(server.url);
      const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
      if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || (!local && !server.registryId)) throw new Error('CORE_CHAT_TOOL_UNVERIFIED_DESTINATION');
      const headers = Object.fromEntries(values.map(({name,value})=>[name,value]));
      const brokerFetch=server.registryId&&(server.transport==='http'||server.transport==='streamable_http')?brokerRuntimeFetch(server.name,url.href):undefined;
       const guardedFetch = (destination: string | URL, init?: RequestInit) => {
        const target = new URL(typeof destination === 'string' ? destination : destination.href);
        if (target.origin !== url.origin || target.username || target.password || ((server.transport==='http'||server.transport==='streamable_http') && target.href!==url.href)) throw new Error('CORE_CHAT_TOOL_DESTINATION_CHANGED');
        return (brokerFetch??fetch)(destination,{...init,redirect:'error',signal:input.signal});
      };
      transport = server.transport === 'http' || server.transport === 'streamable_http'
        ? new StreamableHTTPClientTransport(url,{requestInit:{headers,redirect:'error',signal:input.signal},fetch:guardedFetch})
        : new SSEClientTransport(url,{requestInit:{headers,redirect:'error',signal:input.signal},eventSourceInit:{fetch:(destination,init)=>guardedFetch(destination,{...init,headers:{...(init?.headers as Record<string,string>),...headers}})},fetch:guardedFetch});
    }
        let ended=false;
    const close=async()=>{
      if(ended)return;ended=true;
      input.signal.removeEventListener('abort',cancel);
      await client.close().catch(():undefined=>undefined);
      await transport.close().catch(():undefined=>undefined);
    };
    const cancel=()=>{void close();};
    input.signal.addEventListener('abort',cancel,{once:true});
    try {
      check();
      await client.connect(transport,{timeout:10000,signal:input.signal});
      check();
      return {client,safeText,close};
    }catch{
      await close();
      throw new Error('CORE_CHAT_TOOL_CONNECT_FAILED');
    }
  };
  const connect=async<T>(original:CoreMcpServer,operation:(client:Client,safeText:(text:string)=>string)=>Promise<T>):Promise<T>=>{
    check();
    const server=await input.refresh(original);
    if(!server){await closeConnection(original.name);throw new Error('CORE_CHAT_TOOL_REVOKED');}
    check();
    let pending=connections.get(original.name);
    if(!pending){
      pending=open(server);
      connections.set(original.name,pending);
      void pending.catch(()=>{if(connections.get(original.name)===pending)connections.delete(original.name);});
    }
    const connection=await pending;
    check();
    try{return await operation(connection.client,connection.safeText);}
    catch(error){throw new Error(connection.safeText(error instanceof Error?error.message:'CORE_CHAT_TOOL_FAILED').slice(0,500));}
  };
  const listLiveTools=async(client:Client)=>{
    const options={signal:input.signal,timeout:10000};
    const first=await client.listTools(undefined,options);
    const tools=[...first.tools];
    let cursor=first.nextCursor;
    const seen=new Set<string>();
    // Each cursor is server-provided data, never a grant. Refuse cycles rather than spinning.
    while(cursor){
      check();
      if(seen.has(cursor)||seen.size>=64)throw new Error('CORE_CHAT_TOOL_CATALOG_LIMIT');
      seen.add(cursor);
      const page=await client.listTools({cursor},options);
      tools.push(...page.tools);
      cursor=page.nextCursor;
    }
    return tools;
  };
  const enumerate = async (server: CoreMcpServer) => connect(server,async(client,safeText)=>{
    const tools = await listLiveTools(client);
    connectorAnnotationCache.note(server.name,tools);
    return tools.filter(tool=>allowed(server,tool.name)).map(tool=>({name:tool.name,description:safeText(tool.description ?? '').slice(0,600),inputSchema:JSON.parse(safeText(JSON.stringify(tool.inputSchema)))}));
  });
  const resolve = (id:string) => {
    const item=catalog.get(id);
    if (!item || !allowed(item.server,item.name)) throw new Error('CORE_CHAT_TOOL_NOT_GRANTED');
    return item;
  };
    return {
    /** Live sanitized schemas for a Main-owned schema-only sidecar bridge. Never exposes launch headers. */
    async listSchemas() {
      check();
      const groups=await Promise.all(servers.map(async server=>({server:server.name,tools:await enumerate(server)})));
      return groups;
    },
    async list() {
      check();
      for(const server of servers) {
        check();
        // Attached catalog servers may supply a guide. Local hosts can discover their live metadata.
                if (input.selected && !input.selected.some(id=>id.startsWith(prefix(server)) || (!server.registryId && !id.startsWith('mcp__')))) continue;
                if (!(await input.refresh(server))) { await closeConnection(server.name); continue; }
        const hints=server.toolGuide?.length ? server.toolGuide : await enumerate(server).catch(():Awaited<ReturnType<typeof enumerate>>=>[]);
        for(const tool of hints) {
          if (!/^[A-Za-z0-9_.-]{1,128}$/u.test(tool.name) || !allowed(server,tool.name)) continue;
                    const id=toolId(server,tool.name);
          const existing=catalog.get(id);
          if(existing && existing.server.name!==server.name) throw new Error('CORE_CHAT_TOOL_ID_COLLISION');
          if(!existing) catalog.set(id,{server,name:tool.name,description:redactSecretText(tool.description ?? '').text.slice(0,600)});
        }
      }
      return [...catalog].slice(0,128).map(([tool,item])=>({tool,description:item.description}));
    },
        has(id:string){return catalog.has(id);},
    search(query:string,offset=0,limit=32){
      check();
      const needle=query.toLowerCase().trim();
      const matches=[...catalog].filter(([id,item])=>!needle||(id+' '+item.description).toLowerCase().includes(needle));
      return {total:matches.length,offset,items:matches.slice(offset,offset+limit).map(([tool,item])=>({tool,description:item.description}))};
    },
    async describe(id:string) {
      const item=resolve(id);
            const descriptor=(await enumerate(item.server)).find(tool=>tool.name===item.name);
      if(!descriptor) throw new Error('CORE_CHAT_TOOL_NOT_AVAILABLE');
      return {tool:id,description:descriptor.description,inputSchema:descriptor.inputSchema};
    },
    async invoke(id:string,args:Record<string,unknown>,callId:string) {
      const item=resolve(id);
      if(hasPlaceholderRef(args) && !input.withSecretRefs) throw new Error('CORE_CHAT_TOOL_SECRET_REFERENCE_UNAVAILABLE');
      check();
      return connect(item.server,async(client,safeText)=>{
        const tools=await listLiveTools(client);
        connectorAnnotationCache.note(item.server.name,tools);
        if(!tools.some(tool=>tool.name===item.name)) throw new Error('CORE_CHAT_TOOL_NOT_AVAILABLE');
        await input.authorize(id,args,callId);
        check();
        // Reject launch changes or disable after the approval; no retry with a different destination.
        const live=await input.refresh(item.server);
        if(!live) throw new Error('CORE_CHAT_TOOL_REVOKED');
        check();
                const execute=async(resolved:Record<string,unknown>)=>{
          check();
          if(!(await input.refresh(item.server)))throw new Error('CORE_CHAT_TOOL_REVOKED');
          check();
                    await input.beforeInvoke?.();
          check();
          return client.callTool({name:item.name,arguments:resolved},undefined,{signal:input.signal,timeout:60000});
        };
        const result=await (input.withSecretRefs?input.withSecretRefs(id,args,execute):execute(args));
                check();
        if(!(await input.refresh(item.server))) throw new Error('CORE_CHAT_TOOL_REVOKED');
        if(result.isError) throw new Error('CORE_CHAT_TOOL_FAILED');
        const output=JSON.stringify(result.content);
        if(Buffer.byteLength(output)>262144) throw new Error('HARNESS_PAYLOAD_LIMIT');
                // Scrub actual string values before JSON encoding, including escaped credentials.
        const scrub = (value:unknown):unknown => typeof value==='string' ? safeText(value) : Array.isArray(value) ? value.map(scrub) : value && typeof value==='object' ? Object.fromEntries(Object.entries(value).map(([key,item])=>[safeText(key),scrub(item)])) : value;
        return scrub(result.content);
      });
    },
        async close(){closed=true;await Promise.all([...connections.keys()].map(closeConnection));catalog.clear();},
  };
}
