import type { HarnessDevOptions, HarnessManifest } from '../src/index';
const ref = (id: string) => ({ id, version: '1.0.0' });
const manifest: HarnessManifest = {
  schemaVersion: 1, id: 'example.research', name: 'Research example', version: '1.0.0',
  pipeline: ref('example.pipeline'), toolset: ref('example.tools'), execution: ref('example.execution'),
};

export const scenario: HarnessDevOptions = {
  manifest,
  prompt: '  Find the example research note.  ',
  modelId: 'fixture-model',
  pipeline: { ref: manifest.pipeline, input: async (text) => text.trim(), output: async (text) => text },
  toolset: {
    ref: manifest.toolset, scope: 'chat', tools: [{
      id: 'lookup_note',
      description: 'Read the fixture research note, no network access.',
      inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
      validateInput: (value) => !!value && typeof value === 'object' && !Array.isArray(value) && typeof value.query === 'string',
      validateOutput: (value) => typeof value === 'string',
      run: async () => 'Fixture evidence: custom harness is executing.',
    }],
  },
  execution: {
    ref: manifest.execution,
    async execute(ctx) {
      ctx.status('Retrieve and synthesize');
      const first = await ctx.model.generate([{ role: 'user', text: ctx.prompt }], ['lookup_note']);
      const call = first.toolCalls?.[0];
      if (!call) return first.text;
      const evidence = await ctx.tools.call(call.tool, call.input);
      return (await ctx.model.generate([
        { role: 'user', text: ctx.prompt },
        { role: 'assistant', text: first.text, toolCalls: first.toolCalls },
        { role: 'tool', text: String(evidence), toolCallId: call.id },
      ], [])).text;
    },
  },
  host: {
    async generate({ messages }) {
      const evidence = messages.find((message) => message.role === 'tool');
      return evidence ? { text: evidence.text } : { text: '', toolCalls: [{ id: 'fixture-call', tool: 'lookup_note', input: { query: 'research note' } }] };
    },
  },
};
