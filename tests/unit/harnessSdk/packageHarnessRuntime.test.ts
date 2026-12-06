import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';
import { buildPackageProject } from '../../../scripts/package-apps/packageProject';
import { verifyArtifactSignature } from '@process/extensions/package-manager/artifactSecurity';
import { testHarnessPackage } from '@process/agentRuntime/harness/harnessDevKit';
import { harnessToolPermissionId } from '@process/agentRuntime/harness/coreChatAuthorization';
import { runNativeWithPackageToolset } from '@process/agentRuntime/harness/nativeToolsetHost';
import { DEFAULT_HARNESS_TOOLSET, DEFAULT_HARNESS_EXECUTION, isRunnableHarness, materializeHarnessPipeline } from '@/common/types/harness';
import { wasmFixture } from '../../../packages/harness-sdk/src/wasmFixture';
import { openHarnessWasm } from '@process/agentRuntime/harness/wasmRuntime';
import { configureHarnessCatalogSource, configureHarnessConversationSource, customHarnessForConversation, listHarnessPackageCatalog, resolvePackageHarness, runPackageHarness, syncHarnessStages, createHarnessCapabilityRank, composeHarnessDataContext, evaluateHarnessToolPolicy, selectHarnessSessionContext, processHarnessModelResponse, resolveHarnessRuntimeTarget } from '@process/agentRuntime/harness/packageHarnessRuntime';
import { ChatStageRegistry } from '@process/services/chatPipeline/stageRegistry';
import { ChatPipelineExecutor } from '@process/services/chatPipeline/pipelineExecutor';
import { PackageContributionRegistry } from '@process/extensions/package-manager/contributionRegistry';
import { parsePackageManifest, type PackageManifest, type InstalledPackageRecord } from '@/common/packages';
import type { HarnessProfile } from '@/common/types/harness';
import type { CoreRunInput, CoreAdapterEvent } from '@process/experimentalCore/adapters/coreAdapter';

const manifest = (): PackageManifest => ({
  schemaVersion: 1, id: 'example.harness', publisherId: 'example.publisher', name: 'Test harness', description: 'An isolated fixture',
  type: 'agent-capsule', bundleKind: 'single', version: '1.0.0', engines: { tomni: '*' }, modules: [], permissions: [], dependencies: [], tags: ['harness'],
  contributions: { version: 1,
    harnessToolsets: [{ id: 'test-tools', title: 'Test tools', scope: 'chat', abi: 'wasm-json-v1', tools: [{ id: 'lookup', description: 'Pure fixture', inputType: 'text', outputType: 'text', wasm: wasmFixture(['fixture observation']) }] }],
    harnessExecutions: [{ id: 'test-logic', title: 'Test logic', abi: 'wasm-json-v1', wasm: wasmFixture([{ kind: 'tool', id: 'lookup', input: 'query' }, { kind: 'model', messages: [{ role: 'user', text: 'fixture prompt' }] }, { kind: 'return', text: 'custom answer' }]) }],
  },
});
const record = (m: PackageManifest, enabled = true): InstalledPackageRecord => ({
  id: m.id, version: m.version, manifest: m, enabled, state: 'installed', delivery: 'downloaded-package', installedAt: 1, updatedAt: 1, trust: 'signed-store',
});
const setup = async () => {
  const m = manifest();
  const registry = new PackageContributionRegistry();
  registry.replace([record(m)]);
  configureHarnessCatalogSource(async () => registry.read());
  const catalog = await listHarnessPackageCatalog();
  const profile: HarnessProfile = { schemaVersion: 1, id: 'h', name: 'Custom', revision: 1, pipeline: { schemaVersion: 1, id: 'p', name: 'p', enabled: true, stages: [] }, toolsetId: catalog.toolsets[0].id, executionId: catalog.executions[0].id };
  return { m, registry, profile, modules: (await resolvePackageHarness(profile))! };
};
const runInput = (events: CoreAdapterEvent[], signal = new AbortController().signal): CoreRunInput => ({
  sessionId: 's', conversationId: 'c', target: { id: 'tomny', name: 'Tomny', protocol: 'tomny-json-stream', candidates: [], args: [], detail: '', runnable: true, detected: true, available: true },
  prompt: 'hello', workspace: 'fixture', modelKey: 'app-provider:provider-1:fixture-model', permissionMode: 'read-only', surface: 'chat', signal, emit: e => events.push(e), requestPermission: async () => true,
});
afterEach(() => { configureHarnessCatalogSource(undefined); configureHarnessConversationSource(undefined); });
describe('production harness package admission and isolated execution', () => {
  it('resolves a full custom Tomny execution without any installed CLI or adapter, but never for another agent', async () => {
    const { profile, modules } = await setup();
    const args = { targetId: 'tomny', surface: 'chat', profile, modules, adapters: [] };
    const result = resolveHarnessRuntimeTarget(args);
    expect(result.target).toMatchObject({ id: 'tomny', available: true, candidates: [] });
    expect(result.adapter.retainsConversationHistory).toBe(false);
    expect(() => resolveHarnessRuntimeTarget({ ...args, targetId: 'codex' })).toThrow('HARNESS_CHAT_ONLY');
    expect(() => resolveHarnessRuntimeTarget({ ...args, surface: 'ide' })).toThrow('HARNESS_CHAT_ONLY');
    expect(() => resolveHarnessRuntimeTarget({ ...args, modules: undefined })).toThrow('selected CLI');
    expect(() => resolveHarnessRuntimeTarget({ ...args, modules: { ...modules, execution: undefined } })).toThrow('selected CLI');
  });
    it('builds a signed Store-compatible capsule, verifies it, and executes the recovered modules', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'harness-store-'));
    try {
      const m = manifest();
      await mkdir(path.join(root, 'payload'));
      await writeFile(path.join(root, 'payload', 'README.txt'), 'Harness fixture');
      await writeFile(path.join(root, 'tomny-package.json'), JSON.stringify(m));
      const keys = generateKeyPairSync('ed25519');
      const privateKeyPath = path.join(root, 'private.pem');
      await writeFile(privateKeyPath, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }));
      const packed = await buildPackageProject({ projectDirectory: root, outputDirectory: path.join(root, 'out'), privateKeyPath, keyId: 'fixture' });
      const archive = await JSZip.loadAsync(await readFile(packed.artifactPath));
      const recovered = parsePackageManifest(JSON.parse(await archive.file('tomny-package.json')!.async('string')));
      verifyArtifactSignature(recovered, { fixture: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString() });
      expect(recovered.contributions?.harnessExecutions).toEqual(m.contributions?.harnessExecutions);
      const registry = new PackageContributionRegistry();
      registry.replace([record(recovered)]);
      configureHarnessCatalogSource(async () => registry.read());
      const catalog = await listHarnessPackageCatalog();
      expect(catalog.toolsets).toHaveLength(1);
      expect(catalog.executions).toHaveLength(1);
      const result = await testHarnessPackage({ manifest: recovered, executionId: 'test-logic', toolsetId: 'test-tools', prompt: 'hello', modelResponses: ['test'] }, () => {});
      expect(result).toMatchObject({ status: 'completed', text: 'custom answer' });
      expect(await testHarnessPackage({ manifest: recovered, executionId: '', toolsetId: 'test-tools', prompt: '', modelResponses: [], toolId: 'lookup', toolInput: 'query' }, () => {})).toMatchObject({ status: 'completed', text: 'fixture observation' });
      expect(await testHarnessPackage({ manifest: recovered, executionId: 'test-logic', toolsetId: 'test-tools', prompt: 'hello', modelResponses: [] }, () => {})).toMatchObject({ status: 'failed', error: 'HARNESS_DEV_MODEL_FIXTURE_MISSING' });
      expect(await testHarnessPackage({ manifest: recovered }, () => { throw new Error('denied'); })).toMatchObject({ status: 'failed', error: 'denied' });
    } finally { await rm(root, { recursive: true, force: true }); }
  });
    it('registers an independent package mechanism in the real pipeline, and rejects it after disable', async () => {
    const m = manifest();
    m.contributions!.harnessStages = [{ id: 'knowledge', title: 'Local knowledge', description: 'Pure context mechanism', phase: 'retrieve', abi: 'wasm-json-v1', wasm: wasmFixture([{ context: 'Versioned documentation' }]) }];
    const registry = new PackageContributionRegistry();
    registry.replace([record(parsePackageManifest(m))]);
    configureHarnessCatalogSource(async () => registry.read());
    const stages = new ChatStageRegistry();
    await syncHarnessStages(stages);
    const catalog = await listHarnessPackageCatalog();
    const id = catalog.stages![0].id;
    expect(stages.createDefaultDefinition().stages).toHaveLength(0);
    const definition = { ...stages.createDefaultDefinition(), stages: [{ id: 'local', stageRegistryId: id, phase: 'retrieve' as const, enabled: true }] };
    const executor = new ChatPipelineExecutor(stages);
    const result = await executor.execute({ runId: 'r', query: 'question', origin: 'user', definition });
    expect(result.finalContext).toContain('Versioned documentation');
    const retained = stages.getStage(id)!;
    registry.replace([record(m, false)]);
    await expect(retained.execute({ query: 'question', context: '', grounding: {}, signal: new AbortController().signal } as never)).rejects.toThrow('HARNESS_STAGE_UNAVAILABLE');
    await syncHarnessStages(stages);
    expect(stages.getStage(id)).toBeUndefined();
  });
    it('replaces native ranking and data context independently through isolated packages', async () => {
    const m = manifest();
    m.contributions!.harnessMechanisms = [
      { id: 'ranker', title: 'Ranker', description: 'Ranks scoped metadata', slot: 'builtin:capability-rank', abi: 'wasm-json-v1', wasm: wasmFixture([{ selectedIds: ['skill:docs'] }]) },
      { id: 'composer', title: 'Composer', description: 'Transforms retrieved context', slot: 'builtin:context-builder', abi: 'wasm-json-v1', wasm: wasmFixture([{ context: 'Compressed facts' }]) },
    ];
    const registry = new PackageContributionRegistry();
    registry.replace([record(parsePackageManifest(m))]);
    configureHarnessCatalogSource(async () => registry.read());
    const catalog = await listHarnessPackageCatalog();
    const profile: HarnessProfile = { schemaVersion: 1, id: 'h', revision: 1, name: 'Independent mechanisms', pipeline: { schemaVersion: 1, id: 'p', name: 'p', enabled: true, stages: [] }, toolsetId: DEFAULT_HARNESS_TOOLSET, executionId: DEFAULT_HARNESS_EXECUTION, mechanismOverrides: Object.fromEntries(catalog.mechanisms!.map(item => [item.slot, item.id])) };
    expect(isRunnableHarness(profile, catalog)).toBe(true);
    expect(materializeHarnessPipeline(profile, catalog)).toEqual(profile.pipeline);
    expect(await resolvePackageHarness(profile)).toBeUndefined();
    const signal = new AbortController().signal;
    const rank = createHarnessCapabilityRank(profile, signal)!;
    expect(await rank('docs', [{ id: 'skill:docs', name: 'Docs', description: 'Docs' }], signal)).toEqual(['skill:docs']);
    await expect(rank('docs', [{ id: 'skill:other', name: 'Other', description: 'Other' }], signal)).rejects.toThrow('HARNESS_MECHANISM_SCOPE');
    expect(await composeHarnessDataContext(profile, 'Large retrieved facts', signal)).toContain('Compressed facts');
    expect(await composeHarnessDataContext(profile, undefined, signal)).toBeUndefined();
    registry.replace([record(m, false)]);
    await expect(rank('docs', [{ id: 'skill:docs', name: 'Docs', description: 'Docs' }], signal)).rejects.toThrow('HARNESS_MECHANISM_UNAVAILABLE');
    await expect(composeHarnessDataContext(profile, 'facts', signal)).rejects.toThrow('HARNESS_MECHANISM_UNAVAILABLE');
  });
    it('supports independent tool policy, session context and model response mechanisms', async () => {
    const m = manifest();
    m.contributions!.harnessMechanisms = [
      { id: 'gate', title: 'Policy', description: 'Narrow tool permissions', slot: 'builtin:tool-policy', abi: 'wasm-json-v1', wasm: wasmFixture([{ action: 'ask' }]) },
      { id: 'session', title: 'Session', description: 'Omit optional saved context', slot: 'builtin:session-context', abi: 'wasm-json-v1', wasm: wasmFixture([{ includeSavedContext: false }]) },
      { id: 'model', title: 'Model', description: 'Process response', slot: 'builtin:model-response', abi: 'wasm-json-v1', wasm: wasmFixture([{ text: 'Processed model response' }]) },
    ];
    const registry = new PackageContributionRegistry();
    registry.replace([record(parsePackageManifest(m))]);
    configureHarnessCatalogSource(async () => registry.read());
    const catalog = await listHarnessPackageCatalog();
    const profile: HarnessProfile = { schemaVersion: 1, id: 'h', revision: 1, name: 'Runtime mechanisms', pipeline: { schemaVersion: 1, id: 'p', name: 'p', enabled: true, stages: [] }, toolsetId: catalog.toolsets[0].id, executionId: catalog.executions[0].id, mechanismOverrides: Object.fromEntries(catalog.mechanisms!.map(item => [item.slot, item.id])) };
    const signal = new AbortController().signal;
    expect(isRunnableHarness(profile, catalog)).toBe(true);
    expect(isRunnableHarness({ ...profile, executionId: DEFAULT_HARNESS_EXECUTION }, catalog)).toBe(false);
    expect(await evaluateHarnessToolPolicy(profile, 'read', signal)).toMatchObject({ action: 'ask' });
    expect(await selectHarnessSessionContext(profile, 'Saved context', signal)).toBeUndefined();
    expect(await selectHarnessSessionContext(undefined, 'Saved context', signal)).toBe('Saved context');
    expect(await processHarnessModelResponse(profile, 'Raw response', signal)).toBe('Processed model response');
        expect(await processHarnessModelResponse(undefined, 'Raw response', signal)).toBe('Raw response');
    const fixture = { manifest: m, executionId: '', toolsetId: '', prompt: '', modelResponses: [] };
    expect(await testHarnessPackage({ ...fixture, mechanismId: 'gate', mechanismInput: { kind: 'tool-policy', tool: 'read' } }, () => {})).toMatchObject({ status: 'completed', text: JSON.stringify({ action: 'ask' }, null, 2) });
    expect(await testHarnessPackage({ ...fixture, mechanismId: 'gate', mechanismInput: { kind: 'session-context', savedContextBytes: 10 } }, () => {})).toMatchObject({ status: 'failed' });
    expect(await testHarnessPackage({ ...fixture, mechanismId: 'model', mechanismInput: { kind: 'model-response', text: 'Raw' } }, () => {})).toMatchObject({ status: 'completed', text: JSON.stringify({ text: 'Processed model response' }, null, 2) });
    registry.replace([record(m, false)]);
    expect(await evaluateHarnessToolPolicy(profile, 'read', signal)).toMatchObject({ action: 'deny' });
    await expect(selectHarnessSessionContext(profile, 'Saved context', signal)).rejects.toThrow('HARNESS_MECHANISM_UNAVAILABLE');
    await expect(processHarnessModelResponse(profile, 'Raw response', signal)).rejects.toThrow('HARNESS_MECHANISM_UNAVAILABLE');
  });
  it('executes real Wasm bytes and preserves instance state', async () => {
    const worker = await openHarnessWasm(wasmFixture([{ first: true }, { second: true }]), new AbortController().signal);
    try {
      expect(await worker.invoke('first')).toEqual({ first: true });
      expect(await worker.invoke('second')).toEqual({ second: true });
    } finally { await worker.close(); }
  });
  it('terminates a noncooperative wasm loop instead of blocking Main', async () => {
    const worker = await openHarnessWasm(wasmFixture(['ignored'], true), new AbortController().signal, 500);
    try { await expect(worker.invoke('loop')).rejects.toThrow('HARNESS_WASM_TIMEOUT'); }
    finally { await worker.close(); }
  });
  it('rejects invalid Wasm and missing bounded memory', async () => {
    await expect(openHarnessWasm('AGFzbQEAAAA=', new AbortController().signal)).rejects.toThrow('HARNESS_WASM_MEMORY');
  });
  it('allows only agent-capsule contributions, not App tool replacement', () => {
    expect(parsePackageManifest(manifest()).contributions?.harnessExecutions).toHaveLength(1);
    expect(() => parsePackageManifest({ ...manifest(), type: 'app' })).toThrow();
  });
    it('recovers the Main checkpoint without repeating approval, tool or model execution', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'harness-runtime-checkpoint-'));
    vi.doMock('electron', () => ({ app: { getPath: () => dir } }));
    try {
      const { modules } = await setup();
      const events: CoreAdapterEvent[] = [];
      const requestPermission = vi.fn(async () => true);
      const generate = vi.fn(async () => 'fixture');
      const input = { ...runInput(events), harnessTurn: { requestId: 'test-request', index: 0 }, requestPermission };
      await runPackageHarness(input, modules, generate);
      const firstEvents = events.length;
      await expect(runPackageHarness(input, modules, generate)).rejects.toThrow('HARNESS_TURN_ALREADY_COMPLETED');
            expect(events.length).toBe(firstEvents);
      const interrupted = { ...input, harnessTurn: { requestId:'interrupted-request',index:0 } };
      const failModel=vi.fn(async()=>{throw Error('fixture connection lost');});
      await expect(runPackageHarness(interrupted, modules, failModel)).rejects.toThrow();
      await expect(runPackageHarness(interrupted, modules, failModel)).rejects.toThrow('HARNESS_TURN_UNCERTAIN');
      expect(failModel).toHaveBeenCalledTimes(1);
      expect(requestPermission).toHaveBeenCalledTimes(2);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(events.some(e => e.type === 'tool-result' && e.outcome === 'success')).toBe(true);
    } finally {
      vi.doUnmock('electron');
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('executes the selected toolset and execution with model identity pinned', async () => {
    const { profile, modules } = await setup();
    configureHarnessConversationSource(async id => id === 'c' ? profile : undefined);
    expect(await customHarnessForConversation('other')).toBeUndefined();
    expect(await customHarnessForConversation('c')).toBeDefined();
    const events: CoreAdapterEvent[] = [];
    const generate = vi.fn(async () => 'fixture model result');
    const requestPermission = vi.fn(async () => true);
    await runPackageHarness({ ...runInput(events), requestPermission }, modules, generate);
    expect(requestPermission).toHaveBeenCalledWith(expect.objectContaining({ tool: harnessToolPermissionId(modules.toolset!,'lookup'), forceFresh: false, allowByMode:true }));
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: 'tomny-provider:provider-1/fixture-model' }));
    expect(events).toContainEqual({ type: 'delta', mode: 'replace', text: 'custom answer' });
        expect(events.some(e => e.type === 'tool-result' && e.outcome === 'success')).toBe(true);
    expect(events).toContainEqual(expect.objectContaining({type:'tool-call',tool:harnessToolPermissionId(modules.toolset!,'lookup'),input:'query'}));
  });
    it('supports each independent module selection and denies tools outside a replacement catalog', async () => {
    const { m, profile } = await setup();
    const catalog = await listHarnessPackageCatalog();
    const defaultLogic = { ...profile, executionId: DEFAULT_HARNESS_EXECUTION };
    const defaultTools = { ...profile, toolsetId: DEFAULT_HARNESS_TOOLSET };
    expect(isRunnableHarness(defaultLogic, catalog)).toBe(true);
    expect(isRunnableHarness(defaultTools, catalog)).toBe(true);
    expect((await resolvePackageHarness(defaultLogic))?.execution).toBeUndefined();
    expect((await resolvePackageHarness(defaultTools))?.toolset).toBeUndefined();
    const events: CoreAdapterEvent[] = [];
    const requestPermission = vi.fn(async () => true);
    const run = vi.fn(async (input: CoreRunInput) => {
      expect(input.mcpServers?.map(s => s.name)).toEqual(['tomny_harness']);
      expect(input.toolCatalog?.patterns).toEqual(['harness_tool_0']);
      await expect(input.exclusiveToolCall!('Bash', {}, 'bad')).rejects.toThrow('HARNESS_TOOL_NOT_IN_TOOLSET');
      await expect(input.exclusiveToolCall!('mcp__tomny_harness__harness_tool_0', { input: 'query' }, 'ok')).resolves.toBe('fixture observation');
    });
    const input = runInput(events);
    await runNativeWithPackageToolset({ ...input, target: { ...input.target, command: 'fixture-cli' }, requestPermission }, { protocol: 'tomny-json-stream', listModels: async () => [], dispose: async () => {}, run }, m.contributions!.harnessToolsets![0], async () => {});
    expect(run).toHaveBeenCalledOnce();
    expect(requestPermission).toHaveBeenCalledOnce();
    await expect(runPackageHarness(input, (await resolvePackageHarness(defaultTools))!, vi.fn())).rejects.toThrow('HARNESS_TOOL_NOT_IN_TOOLSET');
  });
    it('exposes only scoped core skill controls alongside a replacement toolset', async()=>{
    const wiring=await import('@process/toolselect/wiring');
    const read=vi.fn(async(name:string)=>({name,description:'Fixture',resource:'SKILL.md',content:'Original instructions'}));
    const spy=vi.spyOn(wiring,'resolveHarnessSkillControl').mockResolvedValue({search:async()=>[{name:'fixture',description:'Fixture'}],read});
    try {
      const {m}=await setup();
      const input=runInput([]);
      const run=vi.fn(async (run:CoreRunInput)=>{
        expect(run.toolCatalog?.patterns).toEqual(['harness_tool_0','harness_skill_search','harness_skill_read']);
        await expect(run.exclusiveToolCall!('Bash',{},'bad')).rejects.toThrow('HARNESS_TOOL_NOT_IN_TOOLSET');
        expect(await run.exclusiveToolCall!('harness_skill_read',{input:{name:'fixture'}},'read')).toContain('Original instructions');
      });
      await runNativeWithPackageToolset({...input,target:{...input.target,command:'fixture-cli'}},{protocol:'tomny-json-stream',listModels:async()=>[],dispose:async()=>{},run},m.contributions!.harnessToolsets![0],async()=>{});
      const events:CoreAdapterEvent[]=[];
      const {modules}=await setup();
      modules.execution!.wasm=wasmFixture([{kind:'skill-read',name:'fixture'},{kind:'return',text:'read finished'}]);
      await runPackageHarness(runInput(events),{...modules,ensureActive:async()=>{}},vi.fn());
      expect(read).toHaveBeenCalledTimes(2);
      expect(events).toContainEqual({type:'delta',text:'read finished',mode:'replace'});
    } finally {spy.mockRestore();}
  });
    it('keeps the governed Plan control in both custom harness execution modes', async()=>{
    const {m,modules}=await setup();
    const planControl=vi.fn(async()=>({ok:true}));
    const input=runInput([]);
    const run=vi.fn(async (run:CoreRunInput)=>{
      expect(run.toolCatalog?.patterns).toContain('mcp__tomny_plan__plan');
      await expect(run.exclusiveToolCall!('Bash',{},'bad')).rejects.toThrow('HARNESS_TOOL_NOT_IN_TOOLSET');
      expect(await run.exclusiveToolCall!('mcp__tomny_plan__plan',{operation:'status'},'plan')).toBe('{"ok":true}');
    });
    await runNativeWithPackageToolset({...input,planControl,target:{...input.target,command:'fixture-cli'}},
      {protocol:'tomny-json-stream',listModels:async()=>[],dispose:async()=>{},run},m.contributions!.harnessToolsets![0],async()=>{});
    modules.execution!.wasm=wasmFixture([{kind:'tool',id:'mcp__tomny_plan__plan',input:{operation:'status'}},{kind:'return',text:'done'}]);
    await runPackageHarness({...input,planControl},{...modules,ensureActive:async()=>{}},vi.fn());
    expect(planControl).toHaveBeenCalledTimes(2);
  });
  it('refuses a disabled package, including a previously resolved run', async () => {
    const { registry, m, profile, modules } = await setup();
    registry.replace([record(m, false)]);
    expect(await listHarnessPackageCatalog()).toEqual({ toolsets: [], executions: [] });
    await expect(resolvePackageHarness(profile)).rejects.toThrow('HARNESS_RUNTIME_UNAVAILABLE');
    await expect(runPackageHarness(runInput([]), modules, vi.fn())).rejects.toThrow('HARNESS_PACKAGE_CHANGED');
  });
  it('does not call the model when the user denies a tool', async () => {
    const { modules } = await setup();
    const generate = vi.fn(async () => 'never');
    await expect(runPackageHarness({ ...runInput([]), requestPermission: async () => false }, modules, generate)).rejects.toThrow('HARNESS_TOOL_DENIED');
    expect(generate).not.toHaveBeenCalled();
  });
  it('rejects same-version replacement and unavailable providers', async () => {
    const { registry, m, profile, modules } = await setup();
    await expect(runPackageHarness({ ...runInput([]), modelKey: 'auto' }, modules, vi.fn())).rejects.toThrow('HARNESS_EXPLICIT_PROVIDER_REQUIRED');
    m.contributions!.harnessExecutions![0].wasm = wasmFixture([{ kind: 'return', text: 'changed' }]);
    registry.replace([record(m)]);
    await expect(resolvePackageHarness(profile)).rejects.toThrow('HARNESS_RUNTIME_UNAVAILABLE');
  });
});
