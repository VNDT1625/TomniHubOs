import { z } from 'zod';
import { parsePackageManifest } from '@/common/packages';
import type { HarnessDevTestResult } from '@/common/types/harnessPackage';
import { openHarnessWasm } from './wasmRuntime';
import { runPackageHarness } from './packageHarnessRuntime';

const requestSchema = z.object({
  manifest: z.unknown(),
  executionId: z.string().max(60),
  toolsetId: z.string().max(60),
  prompt: z.string().max(16000),
  modelResponses: z.array(z.string().max(32000)).max(12),
  toolId: z.string().max(60).optional(),
    toolInput: z.unknown().optional(),
  stageId: z.string().max(60).optional(),
  stageConfig: z.record(z.string(), z.unknown()).optional(),
    connectorFixture: z.string().max(16000).optional(),
  mechanismId: z.string().max(60).optional(),
  mechanismInput: z.unknown().optional(),
}).strict();
let running = false;

/** Developer-only fixture runner. No provider credentials, filesystem or network grants. */
export async function testHarnessPackage(value: unknown, requireAccount: () => void): Promise<HarnessDevTestResult> {
  if (running) return { status: 'failed', events: [], error: 'HARNESS_DEV_BUSY' };
  running = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('HARNESS_DEV_TIMEOUT')), 30000);
  const events: HarnessDevTestResult['events'] = [];
  let answer = '';
  try {
    requireAccount();
    if (Buffer.byteLength(JSON.stringify(value)) > 1500000) throw new Error('HARNESS_DEV_INPUT_LIMIT');
    const input = requestSchema.parse(value);
    const manifest = parsePackageManifest(input.manifest);
    if (manifest.type !== 'agent-capsule') throw new Error('HARNESS_CAPSULE_REQUIRED');
            if (input.mechanismId) {
      const mechanism = manifest.contributions?.harnessMechanisms?.find(item => item.id === input.mechanismId);
      if (!mechanism) throw new Error('HARNESS_MECHANISM_UNAVAILABLE');
      const slots = {
        'builtin:capability-rank': {
          input: z.object({ kind: z.literal('capability-rank'), candidates: z.array(z.object({ id: z.string().max(512), name: z.string().max(120), description: z.string().max(240), score: z.number().nonnegative() }).strict()).max(32) }).strict(),
          output: z.object({ selectedIds: z.array(z.string().max(512)).max(8) }).strict(),
        },
        'builtin:context-builder': { input: z.object({ kind: z.literal('context-builder'), context: z.string().max(32000) }).strict(), output: z.object({ context: z.string().max(16000) }).strict() },
        'builtin:model-response': { input: z.object({ kind: z.literal('model-response'), text: z.string().max(128000) }).strict(), output: z.object({ text: z.string().max(64000) }).strict() },
        'builtin:tool-policy': { input: z.object({ kind: z.literal('tool-policy'), tool: z.string().max(180) }).strict(), output: z.object({ action: z.enum(['none', 'deny', 'ask']) }).strict() },
        'builtin:session-context': { input: z.object({ kind: z.literal('session-context'), savedContextBytes: z.number().int().nonnegative() }).strict(), output: z.object({ includeSavedContext: z.boolean() }).strict() },
      } as const;
      const contract = slots[mechanism.slot];
      const payload = contract.input.parse(input.mechanismInput);
      const worker = await openHarnessWasm(mechanism.wasm, controller.signal);
      try {
        const output = contract.output.parse(await worker.invoke(payload));
        if ('selectedIds' in output && 'candidates' in payload && (new Set(output.selectedIds).size !== output.selectedIds.length || output.selectedIds.some(id => !payload.candidates.some(candidate => candidate.id === id)))) throw new Error('HARNESS_MECHANISM_SCOPE');
        requireAccount();
        return { status: 'completed', text: JSON.stringify(output, null, 2), events: [{ type: 'mechanism-result', text: mechanism.id + ': fixture completed' }] };
      } finally { await worker.close(); }
    }
    if (input.stageId) {
      const stage = manifest.contributions?.harnessStages?.find(item => item.id === input.stageId);
      if (!stage) throw new Error('HARNESS_STAGE_UNAVAILABLE');
      if (stage.connector && input.connectorFixture === undefined) throw new Error('HARNESS_DEV_CONNECTOR_FIXTURE_MISSING');
      const worker = await openHarnessWasm(stage.wasm, controller.signal);
      try {
        const output = z.object({ context: z.string().max(16000) }).strict().parse(await worker.invoke({ kind: 'context', config: input.stageConfig ?? {}, ...(stage.connector ? { connectorContext: input.connectorFixture } : {}) }));
        requireAccount();
        return { status: 'completed', text: output.context, events: [{ type: 'stage-result', text: stage.id + ': fixture completed' }] };
      } finally { await worker.close(); }
    }
    const toolset = manifest.contributions?.harnessToolsets?.find(t => t.id === input.toolsetId);
    if (!toolset) throw new Error('HARNESS_TOOLSET_REQUIRED');
    if (input.toolId) {
      const tool = toolset.tools.find(t => t.id === input.toolId);
      if (!tool) throw new Error('HARNESS_TOOL_NOT_IN_TOOLSET');
      if (input.toolInput === undefined || (tool.inputType === 'text' && typeof input.toolInput !== 'string')) throw new Error('HARNESS_TOOL_INPUT_INVALID');
      const worker = await openHarnessWasm(tool.wasm, controller.signal);
      try {
        const output = await worker.invoke(input.toolInput);
        if (tool.outputType === 'text' && typeof output !== 'string') throw new Error('HARNESS_TOOL_OUTPUT_INVALID');
        answer = typeof output === 'string' ? output : JSON.stringify(output);
        events.push({ type: 'tool-result', text: tool.id + ': fixture completed' });
      } finally { await worker.close(); }
    } else {
      const execution = manifest.contributions?.harnessExecutions?.find(e => e.id === input.executionId);
      if (!execution) throw new Error('HARNESS_EXECUTION_REQUIRED');
      let modelIndex = 0;
      await runPackageHarness({
        sessionId: 'dev-fixture', target: { id: 'tomny', name: 'Tomny fixture', protocol: 'tomny-json-stream', candidates: [], args: [], detail: '', runnable: true, detected: true, available: true },
        prompt: input.prompt, workspace: '', modelKey: 'app-provider:fixture:fixture-model',
        permissionMode: 'read-only', surface: 'chat', signal: controller.signal,
        emit: e => { if (e.type === 'delta') answer = e.text; else events.push({ type: e.type, text: String(e.text ?? '') }); },
        requestPermission: async () => { requireAccount(); return true; },
      }, { execution, toolset, ensureActive: async () => requireAccount() }, async () => {
        requireAccount();
        const response = input.modelResponses[modelIndex++];
        if (response === undefined) throw new Error('HARNESS_DEV_MODEL_FIXTURE_MISSING');
        return response;
      });
    }
    requireAccount();
    return { status: 'completed', text: answer, events };
  } catch (error) {
    return { status: 'failed', events, error: error instanceof Error ? error.message.slice(0, 2000) : 'HARNESS_DEV_FAILED' };
  } finally { clearTimeout(timer); running = false; }
}
