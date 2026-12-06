import { describe, expect, it, vi } from 'vitest';
import { runHarnessDev, validateHarness, type HarnessDevOptions, type HarnessManifest, type ChatToolset, type ExecutionLogic } from '../../../packages/harness-sdk/src/index';

const ref = (id: string) => ({ id, version: '1.0.0' });
const manifest: HarnessManifest = {
  schemaVersion: 1, id: 'test.research', name: 'Research', version: '1.0.0',
  pipeline: ref('pipeline'), toolset: ref('tools.research'), execution: ref('logic.research'),
};
const toolset: ChatToolset = {
  ref: manifest.toolset, scope: 'chat',
  tools: [{
    id: 'search', description: 'Test lookup', inputSchema: { type: 'string' },
    validateInput: (input) => typeof input === 'string',
    validateOutput: (output) => typeof output === 'string',
    run: async (input) => 'result:' + input,
  }],
};
const execution: ExecutionLogic = {
  ref: manifest.execution,
  async execute(ctx) {
    const first = await ctx.model.generate([{ role: 'user', text: ctx.prompt }], ['search']);
    const call = first.toolCalls?.[0];
    if (!call) return first.text;
    const observation = await ctx.tools.call(call.tool, call.input);
    return (await ctx.model.generate([
      { role: 'user', text: ctx.prompt },
      { role: 'assistant', text: first.text, toolCalls: first.toolCalls },
      { role: 'tool', text: String(observation), toolCallId: call.id },
    ], [])).text;
  },
};
const options = (overrides: Partial<HarnessDevOptions> = {}): HarnessDevOptions => ({
    manifest, toolset, execution, pipeline: { ref: manifest.pipeline, input: async (text) => text, output: async (text) => text }, prompt: 'test', modelId: 'fixture-model',
  host: { generate: vi.fn().mockResolvedValueOnce({ text: '', toolCalls: [{ id: 'call1', tool: 'search', input: 'test' }] }).mockResolvedValueOnce({ text: 'verified answer' }) },
  ...overrides,
});
describe('open harness dev SDK', () => {
  it('supports arbitrary execution logic and only exposes the chosen toolset', async () => {
    const input = options();
    const result = await runHarnessDev(input);
    expect(result).toMatchObject({ status: 'completed', text: 'verified answer' });
    expect(input.host.generate).toHaveBeenCalledTimes(2);
    expect(vi.mocked(input.host.generate).mock.calls[0][0].tools.map(t => t.id)).toEqual(['search']);
    expect(vi.mocked(input.host.generate).mock.calls[1][0].tools).toEqual([]);
    expect(result.events.map(e => e.type)).toEqual(['pipeline','model','tool','tool','model','pipeline','terminal']);
  });
    it('runs the selected pipeline before and after arbitrary execution and rejects a mismatched pipeline', async () => {
    const base = options();
    const result = await runHarnessDev(options({ pipeline: { ref: manifest.pipeline, input: async text => 'prepared:' + text, output: async text => 'formatted:' + text }, execution: { ...execution, execute: async ctx => ctx.prompt } }));
    expect(result).toMatchObject({ status: 'completed', text: 'formatted:prepared:test' });
    await expect(runHarnessDev({ ...base, pipeline: { ...base.pipeline, ref: ref('other') } })).rejects.toThrow('HARNESS_PIPELINE_MISMATCH');
  });
  it('refuses toolsets and execution logic with mismatching versions', () => {
    expect(() => validateHarness(manifest, { ...toolset, ref: { ...toolset.ref, version: '2.0.0' } }, execution)).toThrow('HARNESS_TOOLSET_MISMATCH');
    expect(() => validateHarness(manifest, toolset, { ...execution, ref: ref('other') })).toThrow('HARNESS_EXECUTION_MISMATCH');
  });
  it('refuses app-scoped tools and duplicate tool ids', () => {
    expect(() => validateHarness(manifest, { ...toolset, scope: 'app' } as unknown as ChatToolset, execution)).toThrow('HARNESS_TOOLSET_MISMATCH');
    expect(() => validateHarness(manifest, { ...toolset, tools: [...toolset.tools, ...toolset.tools] }, execution)).toThrow('HARNESS_TOOL_INVALID');
  });
  it('does not execute tools outside the selected toolset', async () => {
    const result = await runHarnessDev(options({ execution: { ...execution, execute: async ctx => String(await ctx.tools.call('ide.write', 'x')) } }));
    expect(result).toMatchObject({ status: 'failed', error: 'HARNESS_TOOL_NOT_IN_TOOLSET' });
  });
  it('validates arguments before calling a tool', async () => {
    const run = vi.fn(async () => 'bad');
    const result = await runHarnessDev(options({
      toolset: { ...toolset, tools: [{ ...toolset.tools[0], run }] },
      execution: { ...execution, execute: async ctx => String(await ctx.tools.call('search', 123)) },
    }));
    expect(result).toMatchObject({ status: 'failed', error: 'HARNESS_TOOL_INPUT_INVALID' });
    expect(run).not.toHaveBeenCalled();
  });
  it('enforces model budget and returns a terminal event', async () => {
    const result = await runHarnessDev(options({ maxModelCalls: 1 }));
    expect(result).toMatchObject({ status: 'failed', error: 'HARNESS_MODEL_BUDGET' });
    expect(result.events.at(-1)).toEqual({ type: 'terminal', status: 'failed' });
  });
  it('ends an uncooperative async execution at its timeout', async () => {
    const result = await runHarnessDev(options({ timeoutMs: 15, execution: { ...execution, execute: () => new Promise(() => {}) } }));
    expect(result).toMatchObject({ status: 'failed', error: 'HARNESS_TIMEOUT' });
  });
  it('does not run developer code for an already cancelled execution', async () => {
    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    const execute = vi.fn(async () => 'should not run');
    const result = await runHarnessDev(options({ signal: controller.signal, execution: { ...execution, execute } }));
    expect(result.status).toBe('cancelled');
    expect(execute).not.toHaveBeenCalled();
  });
});
