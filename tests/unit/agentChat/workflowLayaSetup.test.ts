import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createWorkflowMcpServer } from '@process/agentRuntime/agentMesh/workflow/server';

const coordinator = () => ({
  requestLease: vi.fn(async () => ({
    id: 'lease',
    kind: 'workflowTool' as const,
    estCostMB: 16,
    grantedAt: Date.now(),
  })),
  releaseLease: vi.fn(),
});
const connect = async (options: Parameters<typeof createWorkflowMcpServer>[0]) => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = createWorkflowMcpServer(options);
  await server.connect(b);
  const client = new Client({ name: 'laya-setup-test', version: '1.0.0' });
  await client.connect(a);
  return { client, server };
};
const data = (reply: Awaited<ReturnType<Client['callTool']>>) =>
  JSON.parse((reply.content as Array<{ text: string }>)[0]?.text || '{}');

describe('Laya Workflow preflight and explicit setup', () => {
  it('exposes optional setup and prepares in parallel with upstream steps without mandatory extra call', async () => {
    const prep = vi.fn(async (waitMs: number) => ({
      ready: waitMs > 0,
      state: waitMs > 0 ? ('ready' as const) : ('warming' as const),
      waitedMs: 0,
      resourceAdmission: 'checked_per_decision' as const,
    }));
    const predictor = vi.fn(async () => ({
      answers: { workflowChoice: { choice: 'inspect', confidence: 0.96 } },
    }));
    const invocations: string[] = [];
    const { client, server } = await connect({
      coordinator: coordinator(),
      owner: { processKind: 'main', serviceId: 'setup-ready-test' },
      signal: new AbortController().signal,
      layaPrepare: prep,
      layaPredictor: predictor,
      authorize: async () => true,
      invoke: async (tool) => {
        invocations.push(tool);
        return { note: 'Inspect the remaining issues' };
      },
    });
    try {
      const list = await client.listTools();
      expect(list.tools.map((tool) => tool.name)).toContain('workflow_setup');
      const setup = await client.callTool({ name: 'workflow_setup', arguments: { waitMs: 0 } });
      expect(data(setup)).toMatchObject({
        workflowReady: false,
        laya: { ready: false, state: 'warming', resourceAdmission: 'checked_per_decision' },
      });
      const result = await client.callTool({
        name: 'workflow_run',
        arguments: {
          delivery: { mode: 'full' },
          steps: [
            { id: 'scan', tool: 'tomny_read', input: {} },
            {
              id: 'pick',
              type: 'decision',
              dependsOn: ['scan'],
              decision: {
                question: 'What is next?',
                choices: { inspect: 'Investigate', done: 'Finish' },
                contextFrom: { stepId: 'scan', path: ['note'] },
                minConfidence: 0.85,
              },
            },
          ],
        },
      });
      expect(result.isError).not.toBe(true);
      const run = data(result);
      expect(run.steps.map((step: { status: string }) => step.status)).toEqual(['succeeded', 'succeeded']);
      expect(run.steps[1].output).toMatchObject({ choice: 'inspect', needsAgent: false });
      expect(prep.mock.calls.map((call) => call[0])).toEqual([0, 0, 10_000]);
      expect(predictor).toHaveBeenCalledOnce();
      expect(invocations).toEqual(['tomny_read']);
      const normal = await client.callTool({
        name: 'workflow_run',
        arguments: {
          steps: [{ id: 'plain', tool: 'tomny_read', input: {} }],
        },
      });
      expect(normal.isError).not.toBe(true);
      expect(prep).toHaveBeenCalledTimes(3);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('returns an explicit ask-Agent fallback if the model is still warming at decision time', async () => {
    const prep = vi.fn(async () => ({
      ready: false,
      state: 'warming' as const,
      waitedMs: 0,
      resourceAdmission: 'checked_per_decision' as const,
    }));
    const predictor = vi.fn(async () => ({
      answers: { workflowChoice: { choice: 'continue', confidence: 0.99 } },
    }));
    const { client, server } = await connect({
      coordinator: coordinator(),
      owner: { processKind: 'main', serviceId: 'setup-fallback-test' },
      signal: new AbortController().signal,
      layaPrepare: prep,
      layaPredictor: predictor,
      authorize: async () => true,
      invoke: async () => ({ ok: true }),
    });
    try {
      const result = await client.callTool({
        name: 'workflow_run',
        arguments: {
          delivery: { mode: 'full' },
          steps: [
            {
              id: 'choose',
              type: 'decision',
              decision: {
                question: 'Continue?',
                choices: { continue: 'Proceed', stop: 'Do not proceed' },
                context: 'Model is not ready',
              },
            },
          ],
        },
      });
      expect(result.isError).not.toBe(true);
      expect(data(result).steps[0]).toMatchObject({
        status: 'failed',
        error: 'WORKFLOW_DECISION_NEEDS_AGENT',
        output: { needsAgent: true, reason: 'model_unavailable', choice: null },
      });
      expect(prep).toHaveBeenCalledTimes(2);
      expect(predictor).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
    }
  });
});
