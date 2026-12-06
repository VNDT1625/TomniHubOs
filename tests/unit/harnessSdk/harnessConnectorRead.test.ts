import { afterEach, describe, it, expect, vi } from 'vitest';
import { readHarnessConnector, type HarnessReadPorts } from '@process/agentRuntime/harness/harnessConnectorRead';
import { createConnectorToolGate } from '@process/connectors/gate';
import type { IMcpServer, TChatConversation } from '@/common/config/storage';

import { configureHarnessExecutionReads, runPackageHarness } from '@process/agentRuntime/harness/packageHarnessRuntime';
import { wasmFixture } from '../../../packages/harness-sdk/src/wasmFixture';
import type { CoreRunInput, CoreAdapterEvent } from '@process/experimentalCore/adapters/coreAdapter';

afterEach(() => configureHarnessExecutionReads(undefined));

const binding = { packageId: 'example.docs', connectionId: 'docs', tool: 'lookup' };
const server = { id: 'pkgconn:example.docs:docs', name: 'docs', enabled: true, transport: { type: 'http', url: 'https://example.org/mcp' } } as IMcpServer;
function fixture() {
  let enabled = true;
  let mode = 'manual';
  let attached = true;
  let toolClass: 'read' | 'write' = 'read';
  let classified = true;
  const gate = createConnectorToolGate({ list: async () => [], resolve: async () => ({
    connectorKey: 'example.docs:docs', packageId: 'example.docs', connectionId: 'docs', serverName: 'docs', tool: 'lookup',
    toolClass, classified, classificationSource: classified ? 'manifest' : 'default',
  }) });
  const call = vi.fn(async () => 'public documentation');
  const ports: HarnessReadPorts = {
    conversation: async () => ({ type: 'tomnyagentic', extra: { surface: 'chat', capabilityMode: mode, session_mcp_servers: attached ? [server] : [] } }) as unknown as TChatConversation,
    servers: async () => enabled ? [server] : [], gate: () => gate, call,
  };
  return { ports, call, disable: () => { enabled = false; }, auto: () => { mode = 'auto'; }, detach: () => { attached = false; }, write: () => { toolClass = 'write'; }, unclassified: () => { classified = false; } };
}
const run = (ports: HarnessReadPorts, config: Record<string, unknown> = { connectorInput: { query: 'React useEffect' } }) =>
  readHarnessConnector(binding, 'conversation', config, new AbortController().signal, ports);

describe('Harness read-only connector mechanism', () => {
  it('calls the exact approved catalog tool with only configured public arguments', async () => {
    const f = fixture();
    expect(await run(f.ports)).toBe('public documentation');
    expect(f.call).toHaveBeenCalledWith(server, 'lookup', { query: 'React useEffect' }, expect.any(AbortSignal));
  });
  it('refuses an auto pool, missing attachment, disabled or unclassified connector and write tool', async () => {
    for (const [action, reason] of [['auto','MANUAL_REQUIRED'],['detach','NOT_ATTACHED'],['disable','UNAVAILABLE'],['write','READ_ONLY'],['unclassified','READ_ONLY']] as const) {
      const f = fixture();
      f[action]();
      await expect(run(f.ports)).rejects.toThrow('HARNESS_CONNECTOR_' + reason);
      expect(f.call).not.toHaveBeenCalled();
    }
  });
  it('rejects placeholder arguments and ignores other config fields', async () => {
    const f = fixture();
    await expect(run(f.ports, { connectorInput: { query: '{{secret:1:password}}' } })).rejects.toThrow('HARNESS_CONNECTOR_INPUT_DENIED');
    expect(f.call).not.toHaveBeenCalled();
    expect(await run(f.ports, { connectorInput: { query: 'React' }, url: 'https://other.example', command: 'ignored' })).toBe('public documentation');
    expect(f.call).toHaveBeenCalledWith(server, 'lookup', { query: 'React' }, expect.any(AbortSignal));
  });
    it('uses the same Core connector read gate from a custom execution, with fresh approval', async () => {
    const f = fixture();
    configureHarnessExecutionReads(f.ports);
    const events: CoreAdapterEvent[] = [];
    const permission = vi.fn(async () => true);
    const input: CoreRunInput = {
      sessionId: 's', conversationId: 'conversation', target: { id: 'tomny', name: 'Tomny', protocol: 'tomny-json-stream', candidates: [], args: [], detail: '', runnable: true, detected: true, available: true },
      surface: 'chat', prompt: 'Find docs', workspace: 'fixture', modelKey: 'app-provider:p:m', permissionMode: 'read-only', signal: new AbortController().signal,
      emit: event => events.push(event), requestPermission: permission,
    };
    const execution = { id: 'exec', title: 'Execution', abi: 'wasm-json-v1' as const, wasm: wasmFixture([{ kind: 'connector-read', id: 'docs', input: { query: 'React' } }, { kind: 'return', text: 'Done' }]), connectorReads: [{ id: 'docs', binding }] };
    const toolset = { id: 'tools', title: 'Tools', scope: 'chat' as const, abi: 'wasm-json-v1' as const, tools: [] };
    const modules = { execution, toolset, ensureActive: async () => {} };
    const generate = vi.fn(async () => 'not needed');
    await runPackageHarness(input, modules, generate);
    expect(f.call).toHaveBeenCalledWith(server, 'lookup', { query: 'React' }, expect.any(AbortSignal));
    expect(permission).toHaveBeenCalledWith(expect.objectContaining({ forceFresh: true }));
    expect(events).toContainEqual(expect.objectContaining({type:'tool-result', outcome:'success'}));
    expect(generate).not.toHaveBeenCalled();
    f.call.mockClear();
    await expect(runPackageHarness(input, { ...modules, execution: { ...execution, connectorReads: [] } }, generate)).rejects.toThrow('HARNESS_CONNECTOR_SCOPE_UNAVAILABLE');
    await expect(runPackageHarness({ ...input, requestPermission: async () => false }, modules, generate)).rejects.toThrow('HARNESS_TOOL_DENIED');
    expect(f.call).not.toHaveBeenCalled();
    f.detach();
    await expect(runPackageHarness(input, modules, generate)).rejects.toThrow('HARNESS_CONNECTOR_NOT_ATTACHED');
    expect(f.call).not.toHaveBeenCalled();
  });
  it('drops data if the attachment or enabled state changes while reading', async () => {
    const f = fixture();
    f.call.mockImplementation(async () => { f.detach(); return 'stale data'; });
    await expect(run(f.ports)).rejects.toThrow('HARNESS_CONNECTOR_NOT_ATTACHED');
  });
});
