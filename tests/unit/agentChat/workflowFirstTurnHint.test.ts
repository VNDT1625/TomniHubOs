import { describe, expect, it } from 'vitest';
import { buildWorkflowFirstTurnHint, bulkReadDirectory } from '@/process/experimentalCore/workflowFirstTurnHint';

const enabled = { workflowAvailable: true, globAvailable: true, readAvailable: true };

describe('current-turn Workflow-first routing', () => {
  it('pushes a concrete single-workflow recipe for bulk directory reading', () => {
    expect(bulkReadDirectory('hãy đọc tất cả file trong docs/plan đi')).toBe('docs/plan');
    const hint = buildWorkflowFirstTurnHint('hãy đọc tất cả file trong docs/plan đi', enabled);
            expect(hint).toContain('must be workflow_run');
    expect(hint).toContain('INTERNAL pre-action decision');
    expect(hint).toContain('"pattern":"docs/plan/**/*"');
    expect(hint).toContain('"maxResults":33');
    expect(hint).toContain('"foreach":{"stepId":"find"');
    expect(hint).toContain('"maxItems":32');
    expect(hint).toContain('Do not call tomny_read on individual files');
  });
  it('nudges batchable coding requests without forcing a workflow for one call', () => {
    const hint = buildWorkflowFirstTurnHint('Kiểm tra và sửa bug đăng nhập', enabled);
        expect(hint).toContain('next 2–5 useful');
        expect(hint).toContain('No planning MCP tool is needed');
    expect(hint).toContain('STRONGLY PREFER');
    expect(hint).toContain('Use a direct tool when there is only one useful action');
    expect(hint).not.toContain('"foreach"');
  });
  it('also nudges common coding requests that carry no file keyword, without over-triggering on chat', () => {
    for (const request of ['Implement the retry cache for sessions', 'Tìm hàm xử lý đăng nhập giúp mình', 'So sánh hai module này', 'Refactor the planner']) {
      expect(buildWorkflowFirstTurnHint(request, enabled), request).toContain('STRONGLY PREFER');
    }
    for (const request of ['Chào bạn!', 'Cảm ơn nhé', 'What is the weather today?']) {
      expect(buildWorkflowFirstTurnHint(request, enabled), request).toBe('');
    }
  });
  it('omits extra instructions for ordinary chat or when no workflow is authorized', () => {
    expect(buildWorkflowFirstTurnHint('Chào bạn!', enabled)).toBe('');
    expect(buildWorkflowFirstTurnHint('hãy đọc tất cả file trong docs/plan', { ...enabled, workflowAvailable: false })).toBe('');
    const noBulk = buildWorkflowFirstTurnHint('hãy đọc tất cả file trong docs/plan', { ...enabled, globAvailable: false });
    expect(noBulk).not.toContain('"foreach"');
  });
  it('never turns unsafe or unbounded directory strings into a tool recipe', () => {
    expect(bulkReadDirectory('đọc tất cả file trong ../secrets')).toBeNull();
    expect(bulkReadDirectory('đọc tất cả file trong docs/../../secret')).toBeNull();
    expect(bulkReadDirectory('hãy đọc một file trong docs/plan')).toBeNull();
  });
});
