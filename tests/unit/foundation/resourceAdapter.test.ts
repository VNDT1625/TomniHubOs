import { describe, expect, it, vi } from 'vitest';

import { ResourceAdapter } from '../../../packages/desktop/src/process/foundation/resourceAdapter';

describe('Foundation ResourceAdapter', () => {
  it('delegates production leases to the shared coordinator and releases the exact granted id', async () => {
    const releaseLease = vi.fn();
    const coordinator = {
      requestLease: vi.fn().mockResolvedValue({ id: 'shared_lease_1' }),
      releaseLease,
    };
    const adapter = new ResourceAdapter(coordinator);

    const lease = await adapter.requestLease({
      runId: 'run_1',
      taskId: 'task_1',
      candidateId: 'target_1',
      resourceKind: 'agent.execution',
      estimatedCostMB: 128,
      priority: 3,
    });

    expect(lease.leaseId).toBe('shared_lease_1');
    expect(coordinator.requestLease).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'agent', estCostMB: 128, priority: 3, requestId: 'foundation:run_1:task_1' })
    );
    const request = coordinator.requestLease.mock.calls[0]?.[0] as { deadlineAt?: number };
    expect(request.deadlineAt).toBeGreaterThan(Date.now());
    await expect(adapter.releaseLease(lease.leaseId)).resolves.toBe(true);
    expect(releaseLease).toHaveBeenCalledWith('shared_lease_1');
  });

  it('starts the bounded queue deadline only after coordinator initialization completes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000));
    let finishInit!: () => void;
    const init = vi.fn(
      () =>
        new Promise<never>((resolve) => {
          finishInit = () => resolve({} as never);
        })
    );
    const requestLease = vi.fn().mockResolvedValue({ id: 'lease_after_init' });
    const coordinator = {
      init,
      requestLease,
      releaseLease: vi.fn(),
      cancelQueuedRequest: vi.fn(),
    };
    const adapter = new ResourceAdapter(coordinator);

    try {
      const pending = adapter.requestLease({
        runId: 'run_cold_start',
        taskId: 'task_cold_start',
        candidateId: 'target_1',
        resourceKind: 'agent.execution',
        estimatedCostMB: 128,
        priority: 1,
      });
      await Promise.resolve();
      expect(init).toHaveBeenCalledOnce();
      expect(requestLease).not.toHaveBeenCalled();

      // A slow cold start must not consume the bounded resource-queue window.
      await vi.advanceTimersByTimeAsync(45_000);
      finishInit();

      await expect(pending).resolves.toMatchObject({ leaseId: 'lease_after_init' });
      const request = requestLease.mock.calls[0]?.[0] as { deadlineAt?: number };
      expect(request.deadlineAt).toBe(Date.now() + 120_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not enqueue a lease when cancelled during coordinator initialization', async () => {
    let finishInit!: () => void;
    const init = vi.fn(
      () =>
        new Promise<never>((resolve) => {
          finishInit = () => resolve({} as never);
        })
    );
    const requestLease = vi.fn().mockResolvedValue({ id: 'must_not_be_requested' });
    const cancelQueuedRequest = vi.fn();
    const coordinator = { init, requestLease, releaseLease: vi.fn(), cancelQueuedRequest };
    const adapter = new ResourceAdapter(coordinator);
    const controller = new AbortController();

    const pending = adapter.requestLease(
      {
        runId: 'run_cancel_init',
        taskId: 'task_cancel_init',
        candidateId: 'target_1',
        resourceKind: 'agent.execution',
        estimatedCostMB: 128,
        priority: 1,
      },
      controller.signal
    );
    await Promise.resolve();
    controller.abort();
    finishInit();

    await expect(pending).rejects.toThrow('RESOURCE_LEASE_ABORTED');
    expect(cancelQueuedRequest).toHaveBeenCalledWith('foundation:run_cancel_init:task_cancel_init');
    expect(requestLease).not.toHaveBeenCalled();
  });

  it('returns a bounded error when coordinator initialization fails', async () => {
    const coordinator = {
      init: vi.fn().mockRejectedValue(new Error('private machine details')),
      requestLease: vi.fn(),
      releaseLease: vi.fn(),
      cancelQueuedRequest: vi.fn(),
    };
    const adapter = new ResourceAdapter(coordinator);

    await expect(
      adapter.requestLease({
        runId: 'run_init_failure',
        taskId: 'task_init_failure',
        candidateId: 'target_1',
        resourceKind: 'agent.execution',
        estimatedCostMB: 128,
        priority: 1,
      })
    ).rejects.toMatchObject({ code: 'RESOURCE_COORDINATOR_INITIALIZATION_FAILED' });
    expect(coordinator.requestLease).not.toHaveBeenCalled();
  });

  it('removes a queued coordinator request and releases a late grant when cancelled', async () => {
    let grant: ((lease: { id: string }) => void) | undefined;
    const coordinator = {
      requestLease: vi.fn(
        () =>
          new Promise<{ id: string }>((resolve) => {
            grant = resolve;
          })
      ),
      releaseLease: vi.fn(),
      cancelQueuedRequest: vi.fn(),
    };
    const adapter = new ResourceAdapter(coordinator);
    const controller = new AbortController();
    const pending = adapter.requestLease(
      {
        runId: 'run_cancel',
        taskId: 'task_cancel',
        candidateId: 'target_1',
        resourceKind: 'agent.execution',
        estimatedCostMB: 128,
        priority: 1,
      },
      controller.signal
    );

    controller.abort();
    expect(coordinator.cancelQueuedRequest).toHaveBeenCalledWith('foundation:run_cancel:task_cancel');
    grant?.({ id: 'late_lease' });

    await expect(pending).rejects.toThrow('RESOURCE_LEASE_ABORTED');
    expect(coordinator.releaseLease).toHaveBeenCalledWith('late_lease');
    expect(adapter.getActiveLeases()).toEqual([]);
  });
});
