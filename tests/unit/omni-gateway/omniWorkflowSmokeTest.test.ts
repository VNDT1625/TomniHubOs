import { describe, expect, it, vi } from 'vitest';
import { runOmniWorkflowSmokeTest } from '@/process/omni-gateway/omniWorkflowSmokeTest';
import type { IdeMcpService } from '@package-apps/ide/process/mcp/ideServer';

const fake = () => {
  const readFile = vi.fn(async (filePath: string) => {
    if (filePath.endsWith('__tomny_workflow_smoke_missing__')) throw new Error('ENOENT: file not found');
    await new Promise((resolve) => setTimeout(resolve, 15));
    return {
      text: '{"ok":true}',
      lineStart: 1,
      lineEnd: 1,
      totalLines: 1,
      returnedLines: 1,
      truncated: false,
      binary: false,
      sizeBytes: 11,
    };
  });
  const search = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    return [{ path: '/repo/src/workflow.ts', line: 1, text: 'workflow_mailbox_poll' }];
  });
  return { readFile, search } as Pick<IdeMcpService, 'readFile' | 'search'>;
};

describe('Omni external MCP Workflow smoke probe', () => {
  it('actually invokes only known read/search tools, checkpoints an expected read error and resumes', async () => {
    const ide = fake();
    const report = await runOmniWorkflowSmokeTest('/repo', ide);
    expect(report.ok, JSON.stringify(report.checks)).toBe(true);
    expect(report.readonly).toBe(true);
    expect(report.checks.every((check) => check.passed)).toBe(true);
    expect(report.steps.map((step) => [step.id, step.status])).toEqual([
      ['A', 'failed'],
      ['B', 'succeeded'],
      ['C', 'succeeded'],
      ['E', 'succeeded'],
      ['repair_A', 'succeeded'],
    ]);
    expect(report.mailbox.checkpoints).toBe(1);
    expect(report.checks.find((check) => check.name === 'repair_overlaps_E')?.passed).toBe(true);
    expect(report.checks.find((check) => check.name === 'early_checkpoint')?.passed).toBe(true);
    expect(report.mailbox.eResultRecovered).toBe(true);
    expect(report.mailbox.unreadAfterPoll).toBe(0);
    expect(ide.readFile).toHaveBeenCalledTimes(4);
    expect(ide.search).toHaveBeenCalledOnce();
    expect(report.context.projectedChars).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toContain('{"ok":true}');
  });

  it('reports failing probes honestly instead of fabricating successful results', async () => {
    const ide = fake();
    vi.mocked(ide.search).mockRejectedValueOnce(new Error('MTUI search unavailable'));
    const report = await runOmniWorkflowSmokeTest('/repo', ide);
    expect(report.ok).toBe(false);
    expect(report.checks.find((check) => check.name === 'dependent_E')?.passed).toBe(false);
    expect(report.steps.find((step) => step.id === 'E')?.status).toBe('failed');
  });
});
