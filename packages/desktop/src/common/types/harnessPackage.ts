import { z } from 'zod';

// Portable, data-only manifest ABI. The executable bytes are WebAssembly, never JavaScript.
const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,59}$/u);
const wasm = z.string().min(12).max(349528).regex(/^[A-Za-z0-9+/]+={0,2}$/u);
const title = z.string().trim().min(1).max(120);
export const harnessToolsetSchema = z.object({
  id, title, scope: z.literal('chat'), abi: z.literal('wasm-json-v1'),
    coreTools: z.array(z.string().min(1).max(180).regex(/^[A-Za-z0-9_.-]+$/u)).max(128).refine(items => new Set(items).size === items.length).optional(),
  tools: z.array(z.object({
    id, description: z.string().min(1).max(1000),
    inputType: z.enum(['text', 'json']), outputType: z.enum(['text', 'json']),
    wasm,
  }).strict()).max(16).refine((tools) => new Set(tools.map(t => t.id)).size === tools.length),
}).strict();

// A mechanism may use a fixed, signed read-only connector binding through Main, never direct I/O.
export type HarnessStageConnector = { packageId: string; connectionId: string; tool: string };
const stageConnectorSchema = z.object({ packageId: z.string().max(200).regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/u), connectionId: id, tool: z.string().min(1).max(120).regex(/^[a-zA-Z0-9_.-]+$/u) }).strict();
export const harnessExecutionSchema = z.object({
  id, title, abi: z.literal('wasm-json-v1'), wasm,
  connectorReads: z.array(z.object({ id, binding: stageConnectorSchema }).strict()).max(16).refine(items => new Set(items.map(item => item.id)).size === items.length).optional(),
}).strict();
export const harnessStageSchema = z.object({
  id, title, description: z.string().min(1).max(1000),
  phase: z.enum(['retrieve', 'pre_model']), abi: z.literal('wasm-json-v1'), wasm, connector: stageConnectorSchema.optional(),
    replaces: z.literal('builtin:rtk-knowledge').optional(),
  /** Explicitly consume scrubbed data produced by preceding pipeline steps. */
  usesContext: z.boolean().optional(),
}).strict().refine(stage => !stage.replaces || stage.phase === 'retrieve', 'A replacement must implement the native retrieval contract');
export const HARNESS_NATIVE_MECHANISM_SLOTS = ['builtin:capability-rank', 'builtin:context-builder', 'builtin:model-response', 'builtin:tool-policy', 'builtin:session-context'] as const;
export type HarnessNativeMechanismSlot = typeof HARNESS_NATIVE_MECHANISM_SLOTS[number];
export type HarnessMechanismSlot = 'builtin:rtk-knowledge' | HarnessNativeMechanismSlot;
export const harnessMechanismSchema = z.object({
  id, title, description: z.string().min(1).max(1000), slot: z.enum(HARNESS_NATIVE_MECHANISM_SLOTS), abi: z.literal('wasm-json-v1'), wasm,
}).strict();
export type HarnessMechanismContribution = { id: string; title: string; description: string; slot: HarnessNativeMechanismSlot; abi: 'wasm-json-v1'; wasm: string };
export type HarnessStageContribution = { id: string; title: string; description: string; phase: 'retrieve' | 'pre_model'; abi: 'wasm-json-v1'; wasm: string; connector?: HarnessStageConnector; replaces?: 'builtin:rtk-knowledge'; usesContext?: boolean };
export type HarnessToolsetContribution = {
  id: string; title: string; scope: 'chat'; abi: 'wasm-json-v1';
    coreTools?: string[];
  tools: Array<{ id: string; description: string; inputType: 'text' | 'json'; outputType: 'text' | 'json'; wasm: string }>;
};
export type HarnessExecutionContribution = { id: string; title: string; abi: 'wasm-json-v1'; wasm: string; connectorReads?: Array<{ id: string; binding: HarnessStageConnector }> };
export type HarnessPackageCatalog = {
  toolsets: Array<{ id: string; title: string }>;
    executions: Array<{ id: string; title: string }>;
    stages?: Array<{ id: string; title: string; description: string; packageId: string; phase: 'retrieve' | 'pre_model'; replaces?: 'builtin:rtk-knowledge' }>;
  mechanisms?: Array<{ id: string; title: string; description: string; packageId: string; slot: HarnessNativeMechanismSlot }>;
};
export type HarnessDevTestRequest = {
  manifest: unknown;
  executionId: string;
  toolsetId: string;
  prompt: string;
  modelResponses: string[];
  toolId?: string;
    toolInput?: unknown;
  stageId?: string;
  stageConfig?: Record<string, unknown>;
    connectorFixture?: string;
  mechanismId?: string;
  mechanismInput?: unknown;
};
export type HarnessDevTestResult = {
  status: 'completed' | 'failed';
  events: Array<{ type: string; text: string }>;
  text?: string;
  error?: string;
};
export const harnessContributionRef = (packageId: string, version: string, id: string): string =>
  'package:' + packageId + ':' + version + ':' + id;
