import { describe, expect, it, vi } from 'vitest';
import type { PackageIdentity, PackageSurfaceAiOperation } from '@/common/packages';
import type { RunIntent } from '@/common/foundation/runTypes';
import { EventStore } from '@/process/foundation/eventStore';
import { RunKernel } from '@/process/foundation/runKernel';
import { SecurityAdapter } from '@/process/foundation/securityAdapter';
import { TrustBroker } from '@/process/foundation/trustBroker';
import {
  createSurfaceAiAccessBroker,
  type SurfaceAiAccessConsent,
  type SurfaceAiAccessConsentStore,
  type SurfaceAiAccessRequest,
} from '@/process/resources/packageCapability/surfaceAiAccessBroker';
import { SOCIAL_AI_ACCESS_DECLARATION } from '../../../packages/package-apps/social/src/aiAccess';

const now = Date.UTC(2026, 11, 8, 3, 20, 0);
const accountId = 'account-social-c4';
const surface: PackageIdentity = {
  packageId: 'com.tomni.social',
  packageVersion: '1.0.0',
  publisherId: 'com.tomni',
};
const runtime = { ownerId: 'main-social-host', runtimeId: 'social-host-1' };
const trustOrigin = 'tomny://surface-ai';

const makeConsent = (operation: PackageSurfaceAiOperation, consentId: string): SurfaceAiAccessConsent => ({
  schemaVersion: 1,
  consentId,
  accountId,
  surface,
  placement: 'local',
  operationId: operation.id,
  capability: operation.capability,
  policyVersion: 'surface-ai-access-v1',
  inputSchemaVersion: 1,
  dataClasses: [...operation.dataClasses],
  destinationIds: [...operation.destinationIds],
  secretUse: false,
  limits: { maxEstimatedCostMB: 128, maxSteps: 1 },
  grantedAt: now - 1_000,
  expiresAt: now + 60_000,
});

const makeParentIntent = (operation: PackageSurfaceAiOperation, suffix: string): RunIntent => ({
  runId: `parent-${suffix}`,
  rootTaskId: `task-parent-${suffix}`,
  surface: 'hub',
  goal: `Use Social operation ${operation.id}.`,
  constraints: [],
  successCriteria: ['The approved Social operation completes.'],
  workspaceScope: 'workspace:default',
  userId: accountId,
  createdAt: now,
  correlationId: `correlation-${suffix}`,
  policyVersion: 'trust-v1',
  capabilityGrant: ['target.execute', `surface.ai:${surface.packageId}:${operation.id}`],
  budget: { maxEstimatedCostMB: 128, maxSteps: 1 },
});

const makeRequest = (
  operation: PackageSurfaceAiOperation,
  consentId: string,
  suffix: string,
  invokeSurface: SurfaceAiAccessRequest['invokeSurface']
): SurfaceAiAccessRequest => ({
  invocationId: `invocation-${suffix}`,
  consentId,
  accountId,
  surface,
  runtime,
  placement: 'local',
  operationId: operation.id,
  dataClasses: [...operation.dataClasses],
  destinationIds: [...operation.destinationIds],
  secretUse: false,
  parentIntent: makeParentIntent(operation, suffix),
  childRunId: `child-${suffix}`,
  childTaskId: `task-child-${suffix}`,
  budget: { maxEstimatedCostMB: 32, maxSteps: 1 },
  input: { schemaVersion: 1, instruction: JSON.stringify({ operationId: operation.id, request: 'bounded-test-payload' }) },
  invokeSurface,
});

const createFixture = (operation: PackageSurfaceAiOperation) => {
  const consentId = `consent-${operation.id}`;
  const records = new Map<string, SurfaceAiAccessConsent>([[consentId, makeConsent(operation, consentId)]]);
  const listeners = new Set<(id: string) => void>();
  const consentStore: SurfaceAiAccessConsentStore = {
    get: (id) => records.get(id),
    onRevoked: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const capability = `surface.ai:${surface.packageId}:${operation.id}`;
  const kernel = new RunKernel({
    eventStore: new EventStore(),
    securityAdapter: new SecurityAdapter(
      new TrustBroker({ allowedCapabilities: ['target.execute', capability] }, { now: () => now })
    ),
  });
  const trustBroker = new TrustBroker(
    {
      allowedCapabilities: [capability],
      allowedOrigins: [trustOrigin],
      trustedPackageIds: [surface.packageId],
      requireApprovalForMutation: false,
    },
    { now: () => now }
  );
  const broker = createSurfaceAiAccessBroker({
    kernel,
    now: () => now,
    enabled: () => true,
    consentStore,
    resolveActiveLocalSurface: (packageId) =>
      packageId === surface.packageId
        ? {
            identity: surface,
            manifest: { aiAccess: SOCIAL_AI_ACCESS_DECLARATION },
            approvedForAiAccess: true,
            revoked: false,
          }
        : undefined,
    isExactRuntimeActive: (identity, candidateRuntime) =>
      identity.packageId === surface.packageId &&
      candidateRuntime.ownerId === runtime.ownerId &&
      candidateRuntime.runtimeId === runtime.runtimeId,
    trustBroker,
    trustOrigin,
  });
  return {
    broker,
    records,
    revoke: (id: string) => {
      const current = records.get(id);
      if (!current) return;
      records.set(id, { ...current, revokedAt: now });
      for (const listener of listeners) listener(id);
    },
  };
};

describe.each(SOCIAL_AI_ACCESS_DECLARATION.operations)('Social C4 broker operation $id', (operation) => {
  it('dispatches through the Main broker only with this operation’s confirmed consent', async () => {
    const fixture = createFixture(operation);
    const invokeSurface = vi.fn(async () => ({ evidenceRefs: [`social-operation:${operation.id}:receipt`] }));
    const result = await fixture.broker.invoke(
      makeRequest(operation, `consent-${operation.id}`, `${operation.id}-approved`, invokeSurface)
    );

    expect(invokeSurface).toHaveBeenCalledTimes(1);
    expect(result.childReceipt).toMatchObject({ status: 'verified' });
    expect(result.parentReceipt.evidenceRefs).toContain(`surface-ai-consent:consent-${operation.id}`);
  });

  it('blocks the operation after its consent is revoked and does not call the Social host', async () => {
    const fixture = createFixture(operation);
    const invokeSurface = vi.fn(async () => ({ evidenceRefs: ['must-not-run'] }));
    const consentId = `consent-${operation.id}`;
    fixture.revoke(consentId);

    await expect(
      fixture.broker.invoke(makeRequest(operation, consentId, `${operation.id}-revoked`, invokeSurface))
    ).rejects.toMatchObject({ code: 'SURFACE_AI_ACCESS_CONSENT_EXPIRED' });
    expect(invokeSurface).not.toHaveBeenCalled();
  });
});
