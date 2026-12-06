import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import type { TChatConversation, IMcpServer } from '@/common/config/storage';
import { configureCapabilityRegistrySource, selectAutoPluginScopes, resolvePackageAttachmentTurn, createSkillCapabilityRank } from '@process/toolselect/wiring';
import { effectivePluginScopes, clearAutoPluginScopes } from '@process/integrations/pluginScopes';
import { resolveCoreMcpServers } from '@process/resources/mcpRegistry/packageMcpLaunch';
import { createCoreChatToolDispatcher } from '@process/agentRuntime/harness/coreChatToolDispatcher';
import { McpRegistry } from '@process/resources/mcpRegistry/mcpRegistry';
import { upsertPackageConnectionMcp } from '@process/resources/mcpRegistry/packageMcpSync';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }));
vi.mock('@process/resources/nativePlatform/capabilityBridge', () => ({
  createNativeSkillCatalog: () => ({ list: async () => [] }),
}));
vi.mock('@process/integrations/hookRuntime/hookDispatcher', () => ({ getHookRegistry: async () => undefined }));

it('selects an installed plugin as a unit, calls its real stdio tool through Harness and revokes it', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomny-package-harness-'));
  const conversation = { id: 'package-harness-integration', extra: { capabilityMode: 'auto' } } as TChatConversation;
  const scope = 'com.community.fixture:source/plugins/docs';
  let rows: IMcpServer[] = [];
  const registry = new McpRegistry({ get: async () => structuredClone(rows), set: async (_key, value) => { rows = structuredClone(value); } });
  const script = path.join(root, 'server.cjs');
  const signal = new AbortController().signal;
  let dispatcher: ReturnType<typeof createCoreChatToolDispatcher> | undefined;
  try {
    await writeFile(script, `
      const rl = require('node:readline').createInterface({input:process.stdin});
      rl.on('line', line => {
        const m = JSON.parse(line);
        if (m.id === undefined) return;
        let result;
        if(m.method === 'initialize') result = {protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'docs',version:'1'}};
        else if(m.method === 'tools/list') result = {tools:[{name:'lookup',description:'Find documentation',inputSchema:{type:'object'}}]};
        else if(m.method === 'tools/call') result = {content:[{type:'text',text:'Real package tool result'}]};
        else result = {};
        process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');
      });
    `);
    await upsertPackageConnectionMcp(registry, {
      packageId:'com.community.fixture', packageVersion:'1.0.0', connectionId:'docs',
      title:'Docs', pluginScope:scope, transport:{type:'stdio',command:process.execPath,args:[script]},
    });
    const [entry] = await registry.list();
    configureCapabilityRegistrySource(() => registry.list());
    const readScopes = async () => effectivePluginScopes(conversation.id, conversation.extra as Record<string, unknown>);
    expect(await resolvePackageAttachmentTurn(conversation, undefined)).toBeUndefined();
    const predictor = vi.fn(async () => ({answers:{candidate_0:{choice:'relevant' as const,confidence:0.99}}}));
    expect(await selectAutoPluginScopes(conversation, 'Find documentation', createSkillCapabilityRank(predictor as never))).toEqual([scope]);
    const turn = await resolvePackageAttachmentTurn(conversation, undefined);
    expect(turn?.attachedServerIds).toEqual([entry.id]);
    const core = { name:entry.name, registryId:entry.id, transport:'stdio' as const, command:process.execPath,args:[script] };
    const deps = {registry, portFor: () => ({list:async()=>[],resolve:async()=>({})})};
    const servers = await resolveCoreMcpServers([core], deps, readScopes);
    expect(servers).toHaveLength(1);
    const name = 'mcp__' + entry.name.replace(/[^A-Za-z0-9_-]/gu,'_') + '__lookup';
    const authorize = vi.fn(async () => undefined);
    dispatcher = createCoreChatToolDispatcher({
      servers, patterns:[name], signal, authorize,
      refresh: async value => (await resolveCoreMcpServers([value], deps, readScopes))[0],
    });
    expect(await dispatcher.list()).toMatchObject([{tool:name}]);
    expect(await dispatcher.invoke(name,{},'first')).toEqual([{type:'text',text:'Real package tool result'}]);
    clearAutoPluginScopes(conversation.id);
    await expect(dispatcher.invoke(name,{},'revoked')).rejects.toThrow('CORE_CHAT_TOOL_REVOKED');
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(await resolvePackageAttachmentTurn(conversation, undefined)).toBeUndefined();
  } finally {
    await dispatcher?.close();
    clearAutoPluginScopes(conversation.id);
    configureCapabilityRegistrySource(async()=>[]);
    await rm(root,{recursive:true,force:true});
  }
}, 20000);
