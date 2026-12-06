import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';
import type { HarnessToolsetContribution } from '@/common/types/harnessPackage';
import type { CoreRunInput, CoreAdapter } from '@process/experimentalCore/adapters/coreAdapter';
import { hasPlaceholderRef } from '@process/services/security/sessionTempSecrets';
import { openHarnessWasm } from './wasmRuntime';
import { createCoreChatToolDispatcher, refreshCoreChatToolServer } from './coreChatToolDispatcher';
import { authorizeCoreChatAction, harnessToolPermissionId, withCoreChatSecretRefs, hasSessionActions, runCoreSessionActions, SESSION_ACTIONS_ID, SESSION_ACTIONS_DESCRIPTION } from './coreChatAuthorization';
import { sanitizeTomnyToolInput } from '@process/experimentalCore/adapters/tomnyCoreAdapter';

/** MCP only advertises schemas. The native adapter's mandatory tool_request gate
 * executes a selected tool inside Main. Direct MCP invocations always fail closed. */
export async function runNativeWithPackageToolset(input: CoreRunInput, adapter: CoreAdapter, toolset: HarnessToolsetContribution, ensureActive: () => Promise<void>): Promise<void> {
  if (input.surface !== 'chat' || input.target.id !== 'tomny' || !input.target.command) throw new Error('HARNESS_NATIVE_CLI_REQUIRED');
  if (input.attachments?.native.length) throw new Error('HARNESS_NATIVE_ATTACHMENT_ROUTE_UNSUPPORTED');
  input.signal.throwIfAborted();
  await ensureActive();
  const name = 'tomny_harness';
  const bindings = toolset.tools.map((tool, index) => ({ tool, name: 'harness_tool_' + index }));
    const skills = input.conversationId ? await (await import('@process/toolselect/wiring')).resolveHarnessSkillControl(input.conversationId) : undefined;
  const controls = skills ? [{name:'harness_skill_search',description:'Search selected skill metadata'}, {name:'harness_skill_read',description:'Read a selected SKILL.md or its resource'}] : [];
    const dispatcher = toolset.coreTools?.length ? createCoreChatToolDispatcher({
    servers: input.mcpServers ?? [], patterns: input.toolCatalog?.patterns ?? [], selected: toolset.coreTools, signal:input.signal,
            refresh: server => refreshCoreChatToolServer(server, input.conversationId),
    beforeInvoke:ensureActive,
    withSecretRefs:(tool,args,execute)=>withCoreChatSecretRefs(input,tool,args,execute),
    authorize: async (tool,args,callId) => {
      await ensureActive();
            await authorizeCoreChatAction(input,tool,args,callId);
      input.signal.throwIfAborted();
      await ensureActive();
    },
  }) : undefined;
    const discovered = (dispatcher ? await dispatcher.list() : []).filter(t=>t.tool!=='mcp__tomny_plan__plan' && t.tool!==SESSION_ACTIONS_ID);
  const coreBindings: Array<{id:string;name:string;description:string}> = [];
  try {
    for(const [index,tool] of discovered.entries()){
      // Expose the actual live argument contract rather than a vague arbitrary JSON wrapper.
      const descriptor=await dispatcher!.describe(tool.tool);
      const contract=JSON.stringify(descriptor.inputSchema);
      coreBindings.push({id:tool.tool,name:'harness_core_'+index,description:tool.tool+': '+descriptor.description+'\nPass the arguments inside input. Input JSON schema: '+contract.slice(0,12000)});
    }
  }catch(error){await dispatcher?.close();throw error;}
    if(hasSessionActions(input,toolset))coreBindings.push({id:SESSION_ACTIONS_ID,name:SESSION_ACTIONS_ID,description:SESSION_ACTIONS_DESCRIPTION});
  const auth = 'Bearer ' + randomUUID();
  const transports = new Map<string, SSEServerTransport>();
  const instances = new Set<McpServer>();
  const server = http.createServer((req, res) => {
    void (async () => {
      const token = Buffer.from(req.headers.authorization ?? '');
      const expected = Buffer.from(auth);
      if (input.signal.aborted || token.length !== expected.length || !timingSafeEqual(token, expected)) { res.writeHead(401).end(); return; }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/sse') {
        const transport = new SSEServerTransport('/message', res);
        transports.set(transport.sessionId, transport);
        const mcp = new McpServer({ name, version: '1.0.0' });
        instances.add(mcp);
        for (const binding of bindings) {
          mcp.tool(binding.name, binding.tool.id + ': ' + binding.tool.description,
            { input: binding.tool.inputType === 'text' ? z.string() : z.unknown() },
            async () => ({ isError: true, content: [{ type: 'text' as const, text: 'Tool requires governed native request' }] }));
        }
                for (const control of controls) mcp.tool(control.name,control.description,{input:z.object({query:z.string().optional(),name:z.string().optional(),resource:z.string().optional()})},async()=>({isError:true,content:[{type:'text' as const,text:'Tool requires governed native request'}]}));
                for(const binding of coreBindings) mcp.tool(binding.name,binding.description,{input:z.record(z.string(),z.unknown())},async()=>({isError:true,content:[{type:'text' as const,text:'Tool requires governed native request'}]}));
        transport.onclose = () => { transports.delete(transport.sessionId); instances.delete(mcp); void mcp.close().catch(() => {}); };
        await mcp.connect(transport);
      } else if (req.method === 'POST' && url.pathname === '/message') {
        const transport = transports.get(url.searchParams.get('sessionId') ?? '');
        if (!transport) { res.writeHead(404).end(); return; }
        await transport.handlePostMessage(req, res);
      } else res.writeHead(404).end();
    })().catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  let calls = 0;
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('HARNESS_TOOL_HOST_UNAVAILABLE');
    input.signal.throwIfAborted();
    await adapter.run({
      ...input, persistentSession: false,
      mcpServers: [...(input.planControl ? (input.mcpServers??[]).filter(server=>server.name==='tomny_plan') : []), { name, url: 'http://127.0.0.1:' + address.port + '/sse', headers: [{ name: 'Authorization', value: auth }], deferred: false, toolGuide: [...bindings.map(b => ({ name: b.name, description: b.tool.description })), ...controls, ...coreBindings] }],
      toolCatalog: { mode: 'surface', patterns: [...bindings.map(b => b.name), ...controls.map(c=>c.name), ...coreBindings.map(c=>c.name), ...(input.planControl ? ['mcp__tomny_plan__plan'] : [])] },
            exclusiveToolCall: async (toolName, args, callId) => {
        if(input.planControl && toolName==='mcp__tomny_plan__plan'){
          input.signal.throwIfAborted();
          await ensureActive();
          const verdict=await input.preToolUse?.({tool:toolName,callId,input:args});
          if(verdict?.action==='deny')throw new Error('HARNESS_TOOL_HOOK_DENIED');
          if(verdict?.action==='ask'&&!(await input.requestPermission({tool:toolName,detail:'Update approved Plan state',forceFresh:true})))throw new Error('HARNESS_TOOL_DENIED');
          return JSON.stringify(await input.planControl(args));
        }
                const core = coreBindings.find(b=>toolName===b.name || toolName==='mcp__'+name+'__'+b.name);
                if(core?.id===SESSION_ACTIONS_ID){
                    const value=z.object({input:z.record(z.string(),z.unknown())}).strict().safeParse(args);
          const query=value.success ? value.data.input : z.record(z.string(),z.unknown()).parse(args);
          if(++calls>32)throw new Error('HARNESS_TOOL_BUDGET');
          return JSON.stringify(await runCoreSessionActions(input,query,callId,ensureActive));
        }
        if(core && dispatcher){
          if(++calls>32) throw new Error('HARNESS_TOOL_BUDGET');
          const value=z.object({input:z.record(z.string(),z.unknown())}).strict().parse(args).input;
                    input.emit({type:'tool-call',tool:core.id,callId,text:core.id,phase:'requested',input:sanitizeTomnyToolInput(core.id,value)});
          try {
            const result=await dispatcher.invoke(core.id,value,callId);
            await ensureActive();
            input.emit({type:'tool-result',tool:core.id,callId,text:'Core tool completed',outcome:'success'});
            return JSON.stringify(result);
          }catch(error){input.emit({type:'tool-result',tool:core.id,callId,text:'Core tool refused or failed',outcome:'error'});throw error;}
        }
        const binding = bindings.find(b => toolName === b.name || toolName === 'mcp__' + name + '__' + b.name);
                const control = controls.find(c=>toolName===c.name || toolName==='mcp__'+name+'__'+c.name);
        if (!binding && !control) throw new Error('HARNESS_TOOL_NOT_IN_TOOLSET');
        if (++calls > 32) throw new Error('HARNESS_TOOL_BUDGET');
        const value = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>).input : undefined;
                if (value === undefined || hasPlaceholderRef(value) || (binding?.tool.inputType === 'text' && typeof value !== 'string')) throw new Error('HARNESS_TOOL_INPUT_INVALID');
        input.signal.throwIfAborted();
        await ensureActive();
                const permissionId = binding ? harnessToolPermissionId(toolset,binding.tool.id) : control?.name==='harness_skill_search' ? 'tools_search' : 'skills_read';
        await authorizeCoreChatAction(input,permissionId,value,callId,{isolated:true,detail:'Execute selected isolated tool or Skill control'});
        input.signal.throwIfAborted();
        await ensureActive();
                if (control && skills) {
          const payload = z.object({query:z.string().min(1).max(4000).optional(),name:z.string().min(1).max(200).optional(),resource:z.string().max(500).optional()}).strict().parse(value);
          const result = control.name === 'harness_skill_search' && payload.query ? await skills.search(payload.query) : control.name === 'harness_skill_read' && payload.name ? await skills.read(payload.name,payload.resource) : undefined;
          if (result === undefined) throw new Error('HARNESS_TOOL_INPUT_INVALID');
          await ensureActive(); input.signal.throwIfAborted();
          const output = JSON.stringify(result);
          if (Buffer.byteLength(output)>262144) throw new Error('HARNESS_PAYLOAD_LIMIT');
          return output;
        }
        if (!binding) throw new Error('HARNESS_TOOL_NOT_IN_TOOLSET');
        const worker = await openHarnessWasm(binding.tool.wasm, input.signal);
        try {
          const result = await worker.invoke(value);
          if (binding.tool.outputType === 'text' && typeof result !== 'string') throw new Error('HARNESS_TOOL_OUTPUT_INVALID');
          await ensureActive();
          input.signal.throwIfAborted();
          return typeof result === 'string' ? result : JSON.stringify(result);
        } finally { await worker.close(); }
      },
    });
    await ensureActive();
  } finally {
    await Promise.allSettled([...transports.values()].map(t => t.close()));
    await Promise.allSettled([...instances].map(m => m.close()));
        await dispatcher?.close();
    server.closeAllConnections?.();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}
