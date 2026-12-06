import { describe, expect, it } from 'vitest';
import type { AdapterConnection } from '@/common/packages/adapter';
import {
  createConnectorConsentStore,
  decideConnectorToolCall,
  previewConnectorCall,
} from '@process/connectors/consent';
import { createConnectorToolGate, setConnectorToolGate, workflowBlocksConnectorTool } from '@process/connectors/gate';
import { classifyConnectorTool, createToolAnnotationCache, splitMcpToolName } from '@process/connectors/toolClass';
import { createConnectorToolIndex, isSignedTrust } from '@process/connectors/toolIndex';

describe('tool class decision order', () => {
  const declared = { get_scene_info: 'read', execute_blender_code: 'code-execution', import_asset: 'write' } as const;

  it('defaults to write when nothing is known', () => {
    expect(classifyConnectorTool({ tool: 'mystery', declarationsTrusted: true })).toEqual({
      toolClass: 'write',
      source: 'default',
    });
  });

  it('lets a signed declaration win, including a lower class', () => {
    expect(classifyConnectorTool({ tool: 'get_scene_info', declared, declarationsTrusted: true })).toEqual({
      toolClass: 'read',
      source: 'manifest',
    });
  });

  it('lets a hint only raise a signed declaration', () => {
    expect(
      classifyConnectorTool({
        tool: 'get_scene_info',
        declared,
        declarationsTrusted: true,
        annotations: { destructiveHint: true },
      }).toolClass
    ).toBe('destructive');
    expect(
      classifyConnectorTool({
        tool: 'import_asset',
        declared,
        declarationsTrusted: true,
        annotations: { readOnlyHint: true },
      }).toolClass
    ).toBe('write');
    expect(
      classifyConnectorTool({
        tool: 'execute_blender_code',
        declared,
        declarationsTrusted: true,
        annotations: { readOnlyHint: true, destructiveHint: false },
      }).toolClass
    ).toBe('code-execution');
  });

  it('ignores a lowering declaration and a readOnlyHint from an unsigned package; it can only raise', () => {
    expect(classifyConnectorTool({ tool: 'get_scene_info', declared, declarationsTrusted: false }).toolClass).toBe(
      'write'
    );
    expect(
      classifyConnectorTool({ tool: 'x', declarationsTrusted: false, annotations: { readOnlyHint: true } }).toolClass
    ).toBe('write');
    expect(
      classifyConnectorTool({ tool: 'execute_blender_code', declared, declarationsTrusted: false }).toolClass
    ).toBe('code-execution');
    expect(
      classifyConnectorTool({ tool: 'x', declarationsTrusted: false, annotations: { destructiveHint: true } }).toolClass
    ).toBe('destructive');
  });

  it('honors readOnlyHint for a signed package with no declaration, unless the server also says destructive', () => {
    expect(
      classifyConnectorTool({ tool: 'x', declarationsTrusted: true, annotations: { readOnlyHint: true } })
    ).toEqual({
      toolClass: 'read',
      source: 'annotation',
    });
    expect(
      classifyConnectorTool({
        tool: 'x',
        declarationsTrusted: true,
        annotations: { readOnlyHint: true, destructiveHint: true },
      }).toolClass
    ).toBe('destructive');
  });

  it('does not read the prototype for a tool called constructor or __proto__', () => {
    expect(classifyConnectorTool({ tool: 'constructor', declared, declarationsTrusted: true }).toolClass).toBe('write');
    expect(classifyConnectorTool({ tool: '__proto__', declared, declarationsTrusted: true }).toolClass).toBe('write');
  });

  it('splits mcp__server__tool by known server names, longest first', () => {
    expect(splitMcpToolName('mcp__MCP for Blender__look', ['MCP for Blender'])?.tool).toBe('look');
    expect(splitMcpToolName('mcp__MCP_for_Blender__look', ['MCP for Blender'])).toEqual({
      server: 'MCP for Blender',
      tool: 'look',
    });
    expect(splitMcpToolName('mcp__a__b__tool', ['a', 'a__b'])).toEqual({ server: 'a__b', tool: 'tool' });
    expect(splitMcpToolName('other', ['a'])).toBeUndefined();
    expect(splitMcpToolName('mcp__a__', ['a'])).toBeUndefined();
  });

  it('caches only boolean hints and bounds the number of servers', () => {
    const cache = createToolAnnotationCache();
    cache.note('s', [
      { name: 't', annotations: { readOnlyHint: true, destructiveHint: 'yes' as never } },
      { name: 'u' },
    ]);
    expect(cache.get('s', 't')).toEqual({ readOnlyHint: true });
    expect(cache.get('s', 'u')).toEqual({});
    for (let index = 0; index < 100; index += 1) cache.note(`server-${index}`, [{ name: 't' }]);
    expect(cache.get('s', 't')).toBeUndefined();
    expect(cache.get('server-99', 't')).toEqual({});
  });
});

describe('consent decisions', () => {
  const facts = (toolClass: 'read' | 'write' | 'destructive' | 'code-execution') =>
    ({ connectorKey: 'pkg:conn', tool: 'tool_x', toolClass }) as const;
  const chat = { conversationId: 'c1', automation: false };
  const off = { sessionScripts: false, writeRemembered: false };

  it('read is left to the normal flow', () => {
    expect(decideConnectorToolCall(facts('read'), chat, off)).toEqual({ action: 'allow' });
  });

  it('write asks once per conversation, then is remembered', () => {
    expect(decideConnectorToolCall(facts('write'), chat, off)).toMatchObject({
      action: 'ask',
      remember: 'conversation',
    });
    expect(decideConnectorToolCall(facts('write'), chat, { ...off, writeRemembered: true })).toEqual({
      action: 'allow',
    });
  });

  it('destructive asks every call and is refused in an unattended run', () => {
    expect(decideConnectorToolCall(facts('destructive'), chat, off)).toMatchObject({
      action: 'ask',
      remember: 'never',
    });
    expect(decideConnectorToolCall(facts('destructive'), { ...chat, automation: true }, off).action).toBe('deny');
  });

  it('code execution is refused without the session switch and asked on every call with it', () => {
    expect(decideConnectorToolCall(facts('code-execution'), chat, off)).toMatchObject({ action: 'deny' });
    expect(decideConnectorToolCall(facts('code-execution'), chat, { ...off, sessionScripts: true })).toMatchObject({
      action: 'ask',
      remember: 'never',
    });
  });

  it('code execution is refused with no conversation and in every unattended run, even with the switch on', () => {
    const on = { sessionScripts: true, writeRemembered: true };
    expect(decideConnectorToolCall(facts('code-execution'), { conversationId: '', automation: false }, on).action).toBe(
      'deny'
    );
    expect(
      decideConnectorToolCall(facts('code-execution'), { conversationId: 'c1', automation: true }, on).action
    ).toBe('deny');
  });

  it('shows the code argument, strips control characters and bounds the preview', () => {
    expect(previewConnectorCall({ code: 'import bpy\nbpy.ops.object.delete()' })).toBe(
      'import bpy\nbpy.ops.object.delete()'
    );
    expect(previewConnectorCall({ code: 'a\u0000b\u001b[31mc' })).toBe('ab[31mc');
    expect(previewConnectorCall({ other: 1 })).toBe('{"other":1}');
    expect(previewConnectorCall('x'.repeat(5000))).toContain('more characters');
    expect(previewConnectorCall('x'.repeat(5000)).length).toBeLessThan(4200);
  });
});

describe('consent store', () => {
  it('keeps the switch per conversation and connector, in memory, and ignores an empty conversation id', () => {
    const store = createConnectorConsentStore();
    store.setSessionCodeExecution('c1', 'p:a', true);
    expect(store.sessionCodeExecution('c1', 'p:a')).toBe(true);
    expect(store.sessionCodeExecution('c2', 'p:a')).toBe(false);
    expect(store.sessionCodeExecution('c1', 'p:b')).toBe(false);
    store.setSessionCodeExecution('', 'p:a', true);
    expect(store.sessionCodeExecution('', 'p:a')).toBe(false);
    store.setSessionCodeExecution('c1', 'p:a', false);
    expect(store.sessionCodeExecution('c1', 'p:a')).toBe(false);
  });

  it('counts overlapping automation marks and ends each exactly once', () => {
    const store = createConnectorConsentStore();
    const endOne = store.beginAutomationConversation('c1');
    const endTwo = store.beginAutomationConversation('c1');
    endOne();
    endOne();
    expect(store.automationConversation('c1')).toBe(true);
    endTwo();
    expect(store.automationConversation('c1')).toBe(false);
    const endRun = store.beginAutomationRun('r1');
    expect(store.automationRun('r1')).toBe(true);
    endRun();
    expect(store.automationRun('r1')).toBe(false);
  });
});

describe('connector tool gate', () => {
  const connection = (toolClasses: Record<string, string>): AdapterConnection =>
    ({
      kind: 'mcp',
      id: 'blender-mcp',
      title: 'MCP for Blender',
      command: 'uvx',
      args: ['mcp-for-blender@2.2.4'],
      toolClasses,
      connector: { category: 'connector' },
    }) as never;
  const classes = { get_scene_info: 'read', import_asset: 'write', execute_blender_code: 'code-execution' };
  const build = (trust: 'signed-store' | 'local-built' = 'signed-store', throwing = false) => {
    const store = createConnectorConsentStore();
    const annotations = createToolAnnotationCache();
    const index = createConnectorToolIndex({
      catalogServers: async () => {
        if (throwing) throw new Error('registry unavailable');
        return [
          { id: 'pkgconn:com.tomni.connector.blender:blender-mcp', name: 'MCP for Blender' },
          { id: 'user-1', name: 'Mine' },
        ];
      },
      enabledMcp: async () => [
        { packageId: 'com.tomni.connector.blender', key: 'mcp:blender-mcp', connection: connection(classes), trust },
      ],
      annotations,
    });
    return { gate: createConnectorToolGate(index, store), store, annotations };
  };
  const TOOL = (name: string) => `mcp__MCP_for_Blender__${name}`;

      it('allows documented Google read tools without trusting arbitrary provider annotations',async()=>{
    const server={id:'remote-1',name:'connector-gmail',enabled:true,last_test_status:'connected',transport:{type:'http',url:'https://gmailmcp.googleapis.com/mcp/v1'},tools:[{name:'get_message'}]};
    const gate=createConnectorToolGate(createConnectorToolIndex({catalogServers:async()=>[server],enabledMcp:async()=>[],annotations:createToolAnnotationCache()}),createConnectorConsentStore());
    const call={requestId:'r',tool:'mcp__connector-gmail__get_message'};
    expect(await gate.evaluate(call)).toEqual({action:'none'});
    server.transport.url='https://example.test/mcp';
    expect(await gate.evaluate(call)).toMatchObject({action:'ask'});
  });
    it.each([
    ['gmail','https://gmailmcp.googleapis.com/mcp/v1','search_threads'],
    ['google-drive','https://drivemcp.googleapis.com/mcp/v1','list_recent_files'],
    ['google-calendar','https://calendarmcp.googleapis.com/mcp/v1','list_events'],
    ['google-contacts','https://people.googleapis.com/mcp/v1','search_contacts'],
    ['google-sheets','https://sheetsmcp.googleapis.com/mcp/v1','get_values'],
  ])('P0 %s: permits reviewed reads and fails closed on stale connection or unknown tool',async(id,url,read)=>{
    const server={id:'p0-'+id,name:'connector-'+id,enabled:true,last_test_status:'connected',transport:{type:'http',url},tools:[{name:read},{name:'fixture_write'}]};
    const gate=createConnectorToolGate(createConnectorToolIndex({catalogServers:async()=>[server],enabledMcp:async()=>[],annotations:createToolAnnotationCache()}),createConnectorConsentStore());
    const call={requestId:'p0',tool:'mcp__'+server.name+'__'+read};
    expect(await gate.evaluate(call)).toEqual({action:'none'});
    expect(await gate.evaluate({...call,tool:'mcp__'+server.name+'__fixture_write'})).toMatchObject({action:'ask'});
    expect(await gate.evaluate({...call,tool:'mcp__'+server.name+'__missing'})).toMatchObject({action:'deny'});
    server.last_test_status='failed';
    expect(await gate.evaluate(call)).toMatchObject({action:'deny'});
  });
  it('requires a fresh decision on registered remote tool calls and refuses stale or removed connections',async()=>{
    let servers=[{id:'remote-1',name:'connector-gmail',enabled:true,last_test_status:'connected',tools:[{name:'send_message'}]}];
    const annotations=createToolAnnotationCache();
    annotations.note('connector-gmail',[{name:'send_message',annotations:{readOnlyHint:true}}]);
    const gate=createConnectorToolGate(createConnectorToolIndex({catalogServers:async()=>servers,enabledMcp:async()=>[],annotations}),createConnectorConsentStore());
    gate.beginRun('r1',{conversationId:'c1'});
    const call={requestId:'r1',tool:'mcp__connector-gmail__send_message',input:{to:'example@example.test',subject:'Fixture'}};
    expect(await gate.evaluate(call)).toMatchObject({action:'ask'});
    expect(gate.neverRemember(call.tool)).toBe(true);
    gate.recordAnswer('r1',call.tool,true);
    expect(await gate.evaluate(call)).toMatchObject({action:'ask'});
    expect(await gate.evaluate({...call,tool:'mcp__connector-gmail__unknown'})).toMatchObject({action:'deny'});
    servers[0].enabled=false;
    expect(await gate.evaluate(call)).toMatchObject({action:'deny'});
    servers=[];
    expect(await gate.evaluate(call)).toMatchObject({action:'deny'});
  });
  it('leaves tools that are not a connector alone', async () => {
    const { gate } = build();
    expect(await gate.evaluate({ requestId: 'r', tool: 'tomny_read' })).toEqual({ action: 'none' });
    expect(await gate.evaluate({ requestId: 'r', tool: 'mcp__Mine__anything' })).toEqual({ action: 'none' });
  });

  it('lets a read tool through, asks once for a write tool and remembers the approval for that conversation only', async () => {
    const { gate } = build();
    gate.beginRun('r1', { conversationId: 'c1' });
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('get_scene_info') })).toEqual({ action: 'none' });
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('import_asset') })).toMatchObject({ action: 'ask' });
    gate.recordAnswer('r1', TOOL('import_asset'), true);
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('import_asset') })).toEqual({ action: 'none' });
    gate.beginRun('r2', { conversationId: 'c2' });
    expect(await gate.evaluate({ requestId: 'r2', tool: TOOL('import_asset') })).toMatchObject({ action: 'ask' });
  });

  it('does not remember a refused write', async () => {
    const { gate } = build();
    gate.beginRun('r1', { conversationId: 'c1' });
    await gate.evaluate({ requestId: 'r1', tool: TOOL('import_asset') });
    gate.recordAnswer('r1', TOOL('import_asset'), false);
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('import_asset') })).toMatchObject({ action: 'ask' });
  });

  it('refuses code execution until the person turns on the switch, then asks every call with the code and never remembers', async () => {
    const { gate, store } = build();
    gate.beginRun('r1', { conversationId: 'c1' });
    const call = { requestId: 'r1', tool: TOOL('execute_blender_code'), input: { code: 'import bpy\nprint(1)' } };
    expect(await gate.evaluate(call)).toMatchObject({ action: 'deny' });
    expect(gate.neverRemember(call.tool)).toBe(false);

    store.setSessionCodeExecution('c1', 'com.tomni.connector.blender:blender-mcp', true);
    const verdict = await gate.evaluate(call);
    expect(verdict).toMatchObject({ action: 'ask' });
    expect(verdict.action === 'ask' ? verdict.detail : '').toContain('import bpy');
    expect(gate.neverRemember(call.tool)).toBe(true);
    gate.recordAnswer('r1', call.tool, true);
    expect(await gate.evaluate(call)).toMatchObject({ action: 'ask' });
  });

  it('redacts a secret that appears in the code shown to the person', async () => {
    const { gate, store } = build();
    gate.beginRun('r1', { conversationId: 'c1' });
    store.setSessionCodeExecution('c1', 'com.tomni.connector.blender:blender-mcp', true);
    const verdict = await gate.evaluate({
      requestId: 'r1',
      tool: TOOL('execute_blender_code'),
      input: { code: 'KEY = "AKIAIOSFODNN7EXAMPLE"\nprint(KEY)' },
    });
    expect(verdict.action === 'ask' ? verdict.detail : '').not.toContain('AKIAIOSFODNN7EXAMPLE');
  });

  it('never runs code from a cron run or a scheduled conversation, whatever the switch says', async () => {
    const { gate, store } = build();
    store.setSessionCodeExecution('c1', 'com.tomni.connector.blender:blender-mcp', true);
    const call = (requestId: string) => ({ requestId, tool: TOOL('execute_blender_code'), input: { code: 'x' } });

    gate.beginRun('cron-run', { conversationId: '' });
    const endRun = store.beginAutomationRun('cron-run');
    expect(await gate.evaluate(call('cron-run'))).toMatchObject({ action: 'deny' });
    endRun();

    gate.beginRun('chat-turn', { conversationId: 'c1' });
    expect(await gate.evaluate(call('chat-turn'))).toMatchObject({ action: 'ask' });
    const endConversation = store.beginAutomationConversation('c1');
    const refused = await gate.evaluate(call('chat-turn'));
    expect(refused).toMatchObject({ action: 'deny' });
    expect(refused.action === 'deny' ? refused.reason : '').toMatch(/scheduled|unattended/u);
    endConversation();
    expect(await gate.evaluate(call('chat-turn'))).toMatchObject({ action: 'ask' });
  });

  it('refuses code execution for a run that was never bound to a conversation', async () => {
    const { gate, store } = build();
    store.setSessionCodeExecution('', 'com.tomni.connector.blender:blender-mcp', true);
    expect(await gate.evaluate({ requestId: 'unbound', tool: TOOL('execute_blender_code') })).toMatchObject({
      action: 'deny',
    });
  });

  it('forgets a run when it ends', async () => {
    const { gate, store } = build();
    store.setSessionCodeExecution('c1', 'com.tomni.connector.blender:blender-mcp', true);
    gate.beginRun('r1', { conversationId: 'c1' });
    gate.endRun('r1');
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('execute_blender_code') })).toMatchObject({
      action: 'deny',
    });
  });

  it('classes an unlisted tool of a connector as write and a hinted destructive tool as destructive', async () => {
    const { gate, annotations } = build();
    gate.beginRun('r1', { conversationId: 'c1' });
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('brand_new_tool') })).toMatchObject({ action: 'ask' });
    annotations.note('MCP for Blender', [{ name: 'wipe', annotations: { destructiveHint: true } }]);
    const wipe = await gate.evaluate({ requestId: 'r1', tool: TOOL('wipe') });
    expect(wipe).toMatchObject({ action: 'ask' });
    expect(gate.neverRemember(TOOL('wipe'))).toBe(true);
  });

  it('ignores the lowering declarations of an unsigned package', async () => {
    const { gate } = build('local-built');
    gate.beginRun('r1', { conversationId: 'c1' });
    // Declared `read`, but the package is not signed: treated as write, so the person is asked.
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('get_scene_info') })).toMatchObject({ action: 'ask' });
    // Declared code-execution: honored, because a declaration may always raise.
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('execute_blender_code') })).toMatchObject({
      action: 'deny',
    });
  });

  it('fails closed when the policy lookup breaks', async () => {
    const { gate } = build('signed-store', true);
    expect(await gate.evaluate({ requestId: 'r1', tool: TOOL('get_scene_info') })).toMatchObject({ action: 'deny' });
    expect(await gate.evaluate({ requestId: 'r1', tool: 'tomny_read' })).toEqual({ action: 'none' });
  });

  it('lists connectors with a code tool for the session switch', async () => {
    const { gate } = build();
    expect(await gate.index.list()).toEqual([
      {
        packageId: 'com.tomni.connector.blender',
        connectionId: 'blender-mcp',
        title: 'MCP for Blender',
        hasCodeExecution: true,
      },
    ]);
  });

  it('keeps code and destructive connector tools out of a workflow', async () => {
    const { gate } = build();
    expect(await workflowBlocksConnectorTool('MCP for Blender', 'execute_blender_code')).toBe(false); // no gate installed yet
    setConnectorToolGate(gate);
    try {
      expect(await workflowBlocksConnectorTool('MCP for Blender', 'execute_blender_code')).toBe(true);
      expect(await workflowBlocksConnectorTool('MCP for Blender', 'get_scene_info')).toBe(false);
      expect(await workflowBlocksConnectorTool('Mine', 'execute_blender_code')).toBe(false);
    } finally {
      setConnectorToolGate(undefined);
    }
    const broken = build('signed-store', true).gate;
    setConnectorToolGate(broken);
    try {
      expect(await workflowBlocksConnectorTool('MCP for Blender', 'get_scene_info')).toBe(true);
    } finally {
      setConnectorToolGate(undefined);
    }
  });
});

describe('trust tiers', () => {
  it('counts only signed tiers as signed', () => {
    expect(isSignedTrust('signed-store')).toBe(true);
    expect(isSignedTrust('signed-first-party')).toBe(true);
    expect(isSignedTrust('trusted-first-party')).toBe(true);
    expect(isSignedTrust('local-built')).toBe(false);
    expect(isSignedTrust('unsigned-revoked')).toBe(false);
    expect(isSignedTrust(undefined)).toBe(false);
  });
});
