import { describe, expect, it } from 'vitest';
import { createPreActionDecisionGate, decidePreActionRoute } from '@/process/experimentalCore/preActionDecisionGate';

const available = { workflow: true, glob: true, read: true };
const steps = [
  { id: 'find', tool: 'tomny_glob', input: { dir: 'C:/repo', pattern: 'docs/plan/**/*', maxResults: 33 } },
  { id: 'read_all', tool: 'tomny_read', input: { maxBytes: 24000 },
    dependsOn: ['find'], foreach: { stepId: 'find', source: 'files', inputKey: 'filePath', maxItems: 32 } },
];

describe('internal pre-action decision (no MCP plan tool)', () => {
  it('derives a known multi-step plan before tool execution using only the request and grants', () => {
    const decision = decidePreActionRoute('hãy đọc tất cả file trong docs/plan đi', available);
    expect(decision).toEqual({
      execution: 'workflow', reason: 'read-all-directory', directory: 'docs/plan',
      steps: ['tomny_glob', 'tomny_read'],
    });
  });

  it('enforces the pre-action workflow for read-all; direct tool is refused', () => {
    const gate = createPreActionDecisionGate('hãy đọc tất cả file trong docs/plan đi', available);
    expect(gate.check('tomny_glob', { pattern: 'docs/plan/**/*' })).toMatchObject({
      action: 'deny', reason: expect.stringContaining('PRE_ACTION_USE_WORKFLOW_RUN'),
    });
    expect(gate.check('mcp__tomny-ide__tomny_read', { filePath: 'docs/plan/a.md' }))
      .toMatchObject({ action: 'deny' });
    expect(gate.check('tools_search', {})).toEqual({ action: 'none' });
    expect(gate.check('mcp__tomny-workflow__workflow_run', { steps })).toEqual({ action: 'none' });
    expect(gate.stats()).toEqual({ directCalls: 0, workflowCalls: 1 });
  });

  it('refuses incomplete or suspicious plans, and lets the model retry a corrected workflow', () => {
    const gate = createPreActionDecisionGate('read all files in docs/plan', available);
    expect(gate.check('workflow_run', { steps: [steps[0]] })).toMatchObject({
      action: 'deny', reason: expect.stringContaining('BULK_WORKFLOW_INVALID'),
    });
    expect(gate.check('workflow_run', { steps: [
      { ...steps[0], input: { pattern: 'docs/plan/**/*', maxResults: 4 } }, steps[1],
    ] })).toMatchObject({ action: 'deny' });
    expect(gate.check('workflow_run', { steps: [
      steps[0], { ...steps[1], dependsOn: [] },
    ] })).toMatchObject({ action: 'deny' });
    expect(gate.stats()).toEqual({ directCalls: 0, workflowCalls: 0 });
    expect(gate.check('workflow_run', { steps })).toEqual({ action: 'none' });
  });

  it('leaves single-step actions direct and adaptive multi-step decisions with the model', () => {
    const gate = createPreActionDecisionGate('Read README.md', available);
    expect(gate.decision.execution).toBe('adaptive');
    expect(gate.check('tomny_read', { filePath: 'README.md' })).toEqual({ action: 'none' });
    expect(gate.check('tomny_search', { query: 'hello' })).toEqual({ action: 'none' });
    expect(gate.check('workflow_run', { steps: [{ id: 'search', tool: 'tomny_search' }] }))
      .toEqual({ action: 'none' });
    expect(gate.stats()).toEqual({ directCalls: 2, workflowCalls: 1 });
  });

  it('does not force a workflow without its required capabilities', () => {
    const gate = createPreActionDecisionGate('đọc tất cả file trong docs/plan', {
      workflow: true, glob: false, read: true,
    });
    expect(gate.decision.execution).toBe('adaptive');
    expect(gate.check('tomny_read', {})).toEqual({ action: 'none' });
  });

  it('does not misclassify no-tool chat, single-file reading, or traversal paths', () => {
    for (const request of ['Chào bạn', 'đọc một file trong docs/plan', 'đọc tất cả file trong ../secret']) {
      expect(decidePreActionRoute(request, available).execution).toBe('adaptive');
    }
  });
});
