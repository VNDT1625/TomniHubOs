import { describe, expect, it, vi } from 'vitest';
import {
  runWorkflowLayaDecision,
  layaDecisionContext,
  validateWorkflowLayaDecision,
  type WorkflowLayaDecision,
} from '@process/agentRuntime/agentMesh/workflow/workflowLayaDecision';
import type { LayaPredictor } from '@process/services/security/layaSemanticEgressModel';
import type { WorkflowToolResult } from '@process/agentRuntime/agentMesh/workflowEngine';

const config: WorkflowLayaDecision = {
  question: 'Is it safe to finish or is inspection needed?',
  choices: { done: 'Ready to finish', inspect: 'Need more investigation' },
  contextFrom: { stepId: 'scan', decode: 'mcpJson', path: ['summary'] },
  minConfidence: 0.85,
  onUncertain: 'ask_agent',
};
const prior = (value: unknown): ReadonlyMap<string, WorkflowToolResult> =>
  new Map([
    [
      'scan',
      {
        id: 'scan',
        tool: 'tomny_search',
        status: 'succeeded',
        output: [{ type: 'text', text: JSON.stringify(value) }],
      },
    ],
  ]);
const signal = new AbortController().signal;
describe('Workflow Laya decision node', () => {
  it('selects only a declared choice above threshold and sends only bounded prior context', async () => {
    const predictor: LayaPredictor = vi.fn(async (state, questions) => {
      expect(state.body).toBe('No errors after review');
      expect(questions.workflowChoice).toEqual({
        type: 'choice',
        instructions: config.question,
        criteria: config.choices,
      });
      return { answers: { workflowChoice: { choice: 'done', confidence: 0.94 } } };
    });
    const output = await runWorkflowLayaDecision(
      config,
      prior({ summary: 'No errors after review' }),
      signal,
      predictor
    );
    expect(output).toEqual({ decisionBy: 'laya', choice: 'done', confidence: 0.94, needsAgent: false });
    expect(predictor).toHaveBeenCalledOnce();
  });
  it('refuses low confidence, unknown categories, malformed answers and model failure', async () => {
    const input = prior({ summary: 'Ambiguous result' });
    const fake =
      (answer: unknown): LayaPredictor =>
      async () => ({
        answers: { workflowChoice: answer as { choice: string; confidence: number } },
      });
    expect(
      await runWorkflowLayaDecision(config, input, signal, fake({ choice: 'inspect', confidence: 0.6 }))
    ).toMatchObject({ choice: null, confidence: 0.6, needsAgent: true, reason: 'low_confidence' });
    expect(
      await runWorkflowLayaDecision(config, input, signal, fake({ choice: 'delete_everything', confidence: 1 }))
    ).toMatchObject({ choice: null, needsAgent: true, reason: 'invalid_prediction' });
    expect(
      await runWorkflowLayaDecision(config, input, signal, fake({ choice: 'done', confidence: NaN }))
    ).toMatchObject({ choice: null, needsAgent: true, reason: 'invalid_prediction' });
    expect(
      await runWorkflowLayaDecision(config, input, signal, async () => {
        throw new Error('not ready');
      })
    ).toMatchObject({ choice: null, needsAgent: true, reason: 'model_unavailable' });
  });
  it('fails closed for missing or failed context and clips large content BEFORE inference', async () => {
    const predictor = vi.fn(async () => ({ answers: {} })) as LayaPredictor;
    expect(await runWorkflowLayaDecision(config, new Map(), signal, predictor)).toMatchObject({
      choice: null,
      needsAgent: true,
    });
    expect(predictor).not.toHaveBeenCalled();
    const long = 'LONG'.repeat(10_000);
    const selected = layaDecisionContext(config, prior({ summary: long }));
    expect(selected!.length).toBeLessThanOrEqual(1_024);
    expect(selected!.startsWith('LONG')).toBe(true);
    expect(selected!.endsWith('LONG')).toBe(true);
  });
  it('rejects invalid criteria, unsafe context bindings and unbounded raw context', () => {
    expect(() => validateWorkflowLayaDecision({ ...config, choices: { yes: 'yes' } }, ['scan'])).toThrow(
      'WORKFLOW_LAYA_CHOICES_INVALID'
    );
    expect(() => validateWorkflowLayaDecision({ ...config, contextFrom: { stepId: 'other' } }, ['scan'])).toThrow(
      'WORKFLOW_LAYA_BINDING_INVALID'
    );
    expect(() =>
      validateWorkflowLayaDecision({ ...config, contextFrom: { stepId: 'scan', path: ['__proto__'] } }, ['scan'])
    ).toThrow('WORKFLOW_LAYA_BINDING_INVALID');
    expect(() => validateWorkflowLayaDecision({ ...config, context: 'X'.repeat(1_025) }, ['scan'])).toThrow(
      'WORKFLOW_LAYA_CONTEXT_INVALID'
    );
    expect(() => validateWorkflowLayaDecision({ ...config, minConfidence: 0.2 }, ['scan'])).toThrow(
      'WORKFLOW_LAYA_CONFIDENCE_INVALID'
    );
  });
});
