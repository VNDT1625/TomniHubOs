import { createHash } from 'node:crypto';
import type { ExecutionPlan } from '../../common/foundation/decisionTypes';
import { validateExecutionPlan } from '../../common/foundation/decisionTypes';
import type { IResourceCoordinator } from '../resource/resourceCoordinator';

export type ResourceLease = {
  leaseId: string;
  runId: string;
  taskId: string;
  kind: string;
  grantedAt: number;
};

const createLocalLeaseId = (plan: ExecutionPlan): string => {
  const identity = createHash('sha256').update(`${plan.runId}\u0000${plan.taskId}`, 'utf8').digest('hex');
  return `lease_${identity}_${Date.now()}`;
};

/** A normal resource queue may wait longer than one cold-start/bootstrap window. */
const LEASE_QUEUE_DEADLINE_MS = 120_000;

export class ResourceCoordinatorInitializationError extends Error {
  readonly code = 'RESOURCE_COORDINATOR_INITIALIZATION_FAILED';

  constructor() {
    super('Resource coordinator initialization failed.');
    this.name = 'ResourceCoordinatorInitializationError';
  }
}

export class ResourceLeaseAbortedError extends Error {
  readonly code = 'RESOURCE_LEASE_ABORTED';

  constructor() {
    super('RESOURCE_LEASE_ABORTED');
    this.name = 'ResourceLeaseAbortedError';
  }
}

export class ResourceAdapter {
  private activeLeases = new Map<string, ResourceLease>();

  public constructor(
    private readonly coordinator?: Pick<IResourceCoordinator, 'requestLease' | 'releaseLease' | 'cancelQueuedRequest'> &
      Partial<Pick<IResourceCoordinator, 'init'>>
  ) {}

  public async requestLease(plan: ExecutionPlan, signal?: AbortSignal): Promise<ResourceLease> {
    validateExecutionPlan(plan);
    if (signal?.aborted) throw new ResourceLeaseAbortedError();
    const requestId = `foundation:${plan.runId}:${plan.taskId}`;
    let aborted = false;
    const abort = (): void => {
      aborted = true;
      this.coordinator?.cancelQueuedRequest(requestId);
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      // Main starts this probe during bootstrap without blocking the rest of bridge
      // registration. Await the shared initialization before starting the queue
      // deadline, otherwise cold-start time is misreported as resource contention.
      if (this.coordinator?.init) {
        try {
          await this.coordinator.init();
        } catch {
          if (aborted) throw new ResourceLeaseAbortedError();
          throw new ResourceCoordinatorInitializationError();
        }
      }
      if (aborted) throw new ResourceLeaseAbortedError();

      const leaseId = this.coordinator
        ? (
            await this.coordinator.requestLease({
              kind: 'agent',
              estCostMB: plan.estimatedCostMB,
              priority: plan.priority,
              requestId,
              deadlineAt: Date.now() + LEASE_QUEUE_DEADLINE_MS,
              owner: { processKind: 'main', serviceId: 'foundation-run-kernel', taskId: plan.taskId },
            })
          ).id
        : createLocalLeaseId(plan);
      if (aborted) {
        this.coordinator?.releaseLease(leaseId);
        throw new ResourceLeaseAbortedError();
      }
      const lease: ResourceLease = {
        leaseId,
        runId: plan.runId,
        taskId: plan.taskId,
        kind: plan.resourceKind,
        grantedAt: Date.now(),
      };
      this.activeLeases.set(leaseId, lease);
      return lease;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  public async releaseLease(leaseId: string): Promise<boolean> {
    const active = this.activeLeases.get(leaseId);
    if (!active) return false;
    this.activeLeases.delete(leaseId);
    if (this.coordinator) this.coordinator.releaseLease(leaseId);
    return true;
  }

  public getActiveLeases(): readonly ResourceLease[] {
    return Array.from(this.activeLeases.values());
  }
}
