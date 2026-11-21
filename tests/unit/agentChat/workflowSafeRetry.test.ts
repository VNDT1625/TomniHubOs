import { describe, expect, it, vi } from 'vitest';
import { classifyWorkflowError, invokeWithSafeRetry } from '@process/agentRuntime/agentMesh/workflow/server';

describe('Workflow safe retry', () => {
  it('classifies permission and input errors before transient errors', () => {
    expect(classifyWorkflowError(new Error('WORKFLOW_CHILD_PERMISSION_DENIED'))).toBe('permission');
    expect(classifyWorkflowError(new Error('Invalid range'))).toBe('input');
    expect(classifyWorkflowError(new Error('ECONNRESET'))).toBe('transient');
  });

  it('retries transient read failures and succeeds', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('ECONNRESET')).mockResolvedValue('ok');
    await expect(invokeWithSafeRetry(fn, 'tomny_read', 2, new AbortController().signal)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('never retries writes or permission failures', async () => {
    const write = vi.fn().mockRejectedValue(new Error('ECONNRESET'));
    await expect(invokeWithSafeRetry(write, 'tomny_team_write', 2, new AbortController().signal)).rejects.toThrow('ECONNRESET');
    expect(write).toHaveBeenCalledTimes(1);
    const read = vi.fn().mockRejectedValue(new Error('PERMISSION_DENIED'));
    await expect(invokeWithSafeRetry(read, 'tomny_read', 2, new AbortController().signal)).rejects.toThrow('PERMISSION_DENIED');
    expect(read).toHaveBeenCalledTimes(1);
  });
});
