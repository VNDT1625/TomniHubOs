/**
 * Harness authoring contract v1 and deterministic development runner.
 * The runner executes developer-owned code in its own process, not a sandbox.
 * Production must bind these ports through Main-owned admission and brokers.
 */
export * from './checkpoint';
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type PackageRef = Readonly<{ id: string; version: string }>;
export type HarnessManifest = Readonly<{
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  pipeline: PackageRef;
  toolset: PackageRef;
  execution: PackageRef;
}>;
export type ToolDescriptor = Readonly<{
  id: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
}>;
export type Tool = ToolDescriptor & Readonly<{
  validateInput: (value: Json) => boolean;
  validateOutput: (value: Json) => boolean;
  run: (input: Json, signal: AbortSignal) => Promise<Json>;
}>;
export type ChatToolset = Readonly<{
  ref: PackageRef;
  scope: 'chat';
  tools: readonly Tool[];
}>;
export type ToolCall = Readonly<{ id: string; tool: string; input: Json }>;
export type ModelMessage = Readonly<{
  role: 'system' | 'user' | 'assistant' | 'tool';
  text: string;
  toolCallId?: string;
  toolCalls?: readonly ToolCall[];
}>;
export type ModelReply = Readonly<{
  text: string;
  toolCalls?: readonly ToolCall[];
}>;
export type HarnessEvent =
  | Readonly<{ type: 'pipeline'; phase: 'input' | 'output'; status: 'completed' }>
  | Readonly<{ type: 'model'; index: number }>
  | Readonly<{ type: 'tool'; tool: string; index: number; status: 'requested' | 'completed' | 'failed' }>
  | Readonly<{ type: 'status'; text: string }>
  | Readonly<{ type: 'terminal'; status: 'completed' | 'failed' | 'cancelled' }>;
export type ExecutionContext = Readonly<{
  prompt: string;
  modelId: string;
  signal: AbortSignal;
  model: { generate(messages: readonly ModelMessage[], tools?: readonly string[]): Promise<ModelReply> };
  tools: { list(): readonly ToolDescriptor[]; call(id: string, input: Json): Promise<Json> };
  status(text: string): void;
}>;
export type ExecutionLogic = Readonly<{
  ref: PackageRef;
  execute(context: ExecutionContext): Promise<string>;
}>;
/** A developer-owned pipeline implementation; the production host separately enforces its trust policy. */
export type HarnessPipeline = Readonly<{
  ref: PackageRef;
  input(prompt: string, signal: AbortSignal): Promise<string>;
  output(text: string, signal: AbortSignal): Promise<string>;
}>;
export type HarnessDevHost = Readonly<{
  generate(request: { modelId: string; messages: readonly ModelMessage[]; tools: readonly ToolDescriptor[]; signal: AbortSignal }): Promise<ModelReply>;
}>;
export type HarnessDevOptions = Readonly<{
    manifest: HarnessManifest;
  pipeline: HarnessPipeline;
  toolset: ChatToolset;
  execution: ExecutionLogic;
  prompt: string;
  modelId: string;
  host: HarnessDevHost;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxModelCalls?: number;
  maxToolCalls?: number;
}>;
export type HarnessDevResult = Readonly<{
  status: 'completed' | 'failed' | 'cancelled';
  text?: string;
  error?: string;
  events: readonly HarnessEvent[];
}>;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u;
const VERSION = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/u;
const validRef = (ref: PackageRef): boolean => !!ref && ID.test(ref.id) && VERSION.test(ref.version);
const sameRef = (a: PackageRef, b: PackageRef): boolean => a.id === b.id && a.version === b.version;
export function validateHarness(manifest: HarnessManifest, toolset: ChatToolset, execution: ExecutionLogic): void {
  if (!manifest || manifest.schemaVersion !== 1 || !validRef(manifest) || typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 120 ||
      ![manifest.pipeline, manifest.toolset, manifest.execution].every(validRef)) throw new Error('HARNESS_MANIFEST_INVALID');
  if (!toolset || toolset.scope !== 'chat' || !validRef(toolset.ref) || !sameRef(manifest.toolset, toolset.ref)) throw new Error('HARNESS_TOOLSET_MISMATCH');
  if (!execution || !validRef(execution.ref) || !sameRef(manifest.execution, execution.ref) || typeof execution.execute !== 'function') throw new Error('HARNESS_EXECUTION_MISMATCH');
  if (!Array.isArray(toolset.tools) || toolset.tools.length > 128) throw new Error('HARNESS_TOOLSET_INVALID');
  const ids = new Set<string>();
  for (const tool of toolset.tools) {
    if (!ID.test(tool.id) || ids.has(tool.id) || typeof tool.description !== 'string' ||
        !tool.inputSchema || typeof tool.inputSchema !== 'object' || typeof tool.validateInput !== 'function' ||
        typeof tool.validateOutput !== 'function' || typeof tool.run !== 'function') throw new Error('HARNESS_TOOL_INVALID');
    ids.add(tool.id);
  }
}
const bounded = (n: number | undefined, fallback: number, max: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.min(Math.floor(n), max)) : fallback;
const boundedJson = (value: Json): Json => {
  const raw = JSON.stringify(value);
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > 256 * 1024) throw new Error('HARNESS_PAYLOAD_INVALID');
  return JSON.parse(raw) as Json;
};

/** Developer-owned local test run. Only the selected chat toolset is visible to execution. */
export async function runHarnessDev(options: HarnessDevOptions): Promise<HarnessDevResult> {
    validateHarness(options.manifest, options.toolset, options.execution);
  if (!options.pipeline || !validRef(options.pipeline.ref) || !sameRef(options.manifest.pipeline, options.pipeline.ref) || typeof options.pipeline.input !== 'function' || typeof options.pipeline.output !== 'function') throw new Error('HARNESS_PIPELINE_MISMATCH');
  const events: HarnessEvent[] = [];
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal?.reason ?? new Error('HARNESS_CANCELLED'));
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('HARNESS_TIMEOUT')), bounded(options.timeoutMs, 30_000, 120_000));
  let modelCount = 0;
  let toolCount = 0;
  const signal = controller.signal;
  const tools = new Map(options.toolset.tools.map((tool) => [tool.id, tool]));
  const descriptors = () => [...tools.values()].map(({ id, description, inputSchema }) => ({ id, description, inputSchema: structuredClone(inputSchema) }));
  let onAbort: (() => void) | undefined;
  let closed = false;
  const check = () => {
    signal.throwIfAborted();
    if (closed) throw new Error('HARNESS_RUN_CLOSED');
  };
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
    const assertText = (value: string): string => {
    if (typeof value !== 'string' || new TextEncoder().encode(value).length > 256 * 1024) throw new Error('HARNESS_OUTPUT_INVALID');
    return value;
  };
  try {
    const run = async (): Promise<string> => {
    check();
    const prompt = assertText(await options.pipeline.input(options.prompt, signal));
    check();
    events.push({ type: 'pipeline', phase: 'input', status: 'completed' });
    const context: ExecutionContext = {
      prompt,
      modelId: options.modelId,
      signal,
      model: { async generate(messages, selected) {
        check();
        if (++modelCount > bounded(options.maxModelCalls, 16, 100)) throw new Error('HARNESS_MODEL_BUDGET');
        const visible = descriptors();
        if (selected?.some((id) => !tools.has(id))) throw new Error('HARNESS_TOOL_NOT_IN_TOOLSET');
        events.push({ type: 'model', index: modelCount });
        const reply = await options.host.generate({ modelId: options.modelId, messages: structuredClone(messages), tools: selected ? visible.filter((t) => selected.includes(t.id)) : visible, signal });
        check();
        return structuredClone(reply);
      } },
      tools: {
        list: descriptors,
        async call(id, input) {
          check();
          const tool = tools.get(id);
          if (!tool) throw new Error('HARNESS_TOOL_NOT_IN_TOOLSET');
          if (++toolCount > bounded(options.maxToolCalls, 32, 256)) throw new Error('HARNESS_TOOL_BUDGET');
          const index = toolCount;
          events.push({ type: 'tool', tool: id, index, status: 'requested' });
          try {
            const safe = boundedJson(input);
            if (!tool.validateInput(safe)) throw new Error('HARNESS_TOOL_INPUT_INVALID');
            const output = boundedJson(await tool.run(safe, signal));
            check();
            if (!tool.validateOutput(output)) throw new Error('HARNESS_TOOL_OUTPUT_INVALID');
            events.push({ type: 'tool', tool: id, index, status: 'completed' });
            return output;
          } catch (error) {
            if (!closed) events.push({ type: 'tool', tool: id, index, status: 'failed' });
            throw error;
          }
        },
      },
      status(text) { check(); events.push({ type: 'status', text: String(text).slice(0, 512) }); },
    };
        const response = assertText(await options.execution.execute(context));
    check();
    const output = assertText(await options.pipeline.output(response, signal));
    check();
    events.push({ type: 'pipeline', phase: 'output', status: 'completed' });
    return output;
    };
    const text = await Promise.race([run(), interrupted]);
    check();
    closed = true;
    events.push({ type: 'terminal', status: 'completed' });
    return { status: 'completed', text, events: [...events] };
  } catch (error) {
    closed = true;
    const status = options.signal?.aborted ? 'cancelled' : 'failed';
    events.push({ type: 'terminal', status });
    return { status, error: error instanceof Error ? error.message : String(error), events: [...events] };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}
