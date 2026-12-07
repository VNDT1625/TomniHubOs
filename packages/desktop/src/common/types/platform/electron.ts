import type { SessionMemoryNativeAPI } from './sessionMemory';
import type { SecurityConfirmRequest, SecurityConfirmResult } from '../../security/securityConfirmContract';
import type { SessionPlaceholderNativeAPI } from '../../security/sessionPlaceholderContract';
import type { CompanySecretsNativeAPI, PackageSecretsNativeAPI, SessionSecretsNativeAPI } from './sessionSecrets';
import type { ExplorerNativeAPI } from './explorer';
import type { LocalKeyNativeAPI, PackageConnectionsNativeAPI } from './packageConnections';
import type { SkillDocumentNativeAPI } from '../../skills/skillDocument';

import type { ExtensionStripNativeAPI } from '../../integrations/extensions/stripContract';
import type { RepoStoreNativeAPI } from './repoStore';
import type { LauncherNativeAPI } from './launcher';
import type { ConnectorNativeAPI } from '../../packages/adapter/connectorSetup';
import type { BlenderDataFolderNativeAPI } from '../../integrations/connectors/blenderDataFolder';
import type { RealtimeContentNativeAPI } from './realtimeContent';
import type { HookSettingsNativeAPI } from '../../integrations/hooks/hookSettings';

import type { FileViewerNativeAPI, LibraryNativeAPI } from '../../integrations/library/libraryContracts';
import type { AccountLibraryNativeAPI } from '../../packages/libraryContract';

import type {
  PackageIdentity,
  PackageListing,
  PackageAppGroupCreateRequest,
  PackageAppGroupDocument,
  PackageAppGroupReadRequest,
  PackageAppGroupRemoveRequest,
  PackageCapabilityLease,
  PackageCapabilityLeaseRequest,
  PackageCapabilityReceipt,
  PackageCapabilityResult,
  PackageCapabilitySyscall,
  PackageCapabilityErrorCode,
  PackageAppGroupRenameRequest,
  PackageAppGroupReorderRequest,
  PackageMutationConsentGrant,
  PackageMutationConsentRequest,
  PackageMutationExecuteRequest,
  GoalSurfacePlan,
  PackageUpdatePermissionConsentApproveRequest,
  PackageUpdatePermissionConsentGrant,
  PackageUpdatePermissionConsentPreparation,
  PackageUpdatePermissionConsentPrepareRequest,
  DesignViuNativeAPI,
} from '../../packages';

export const DESIGN_VIU_NATIVE_CHANNELS = {
  create: 'design-viu.create',
  capture: 'design-viu.capture',
  analyzeImage: 'design-viu.analyze-image',
  persist: 'design-viu.persist',
  v2Inspect: 'design-viu.v2.inspect',
  v2Preview: 'design-viu.v2.preview',
  v2Commit: 'design-viu.v2.commit',
  v2Validate: 'design-viu.v2.validate',
  assetGrant: 'design-viu.asset.grant',
  assetList: 'design-viu.asset.list',
} as const;

// WebUI ???? / WebUI status interface
export interface WebUIStatus {
  running: boolean;
  port: number;
  allowRemote: boolean;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  adminUsername: string;
  initialPassword?: string;
}

export const CREATOR_PREVIEW_NATIVE_CHANNELS = {
  open: 'creator-preview.open',
  suspend: 'creator-preview.suspend',
  snapshot: 'creator-preview.snapshot',
  reset: 'creator-preview.reset',
  remove: 'creator-preview.remove',
  cancel: 'creator-preview.cancel',
  getState: 'creator-preview.get-state',
  event: 'creator-preview.event',
} as const;

export type CreatorPreviewNativeAPI = {
  open(payload: unknown): Promise<unknown>;
  suspend(payload: unknown): Promise<unknown>;
  snapshot(payload: unknown): Promise<unknown>;
  reset(payload: unknown): Promise<unknown>;
  remove(payload: unknown): Promise<unknown>;
  cancel(payload: unknown): Promise<unknown>;
  getState(payload: unknown): Promise<unknown>;
  onEvent(callback: (payload: unknown) => void): () => void;
};

export const PACKAGE_MUTATION_NATIVE_CHANNELS = {
  requestConsent: 'package-platform.mutation.request-consent',
  preparePermissionConsent: 'package-platform.mutation.prepare-permission-consent',
  approvePermissionConsent: 'package-platform.mutation.approve-permission-consent',
  execute: 'package-platform.mutation.execute',
} as const;

/** Account status is secret-free. OAuth tokens are never visible to preload or renderer code. */
export const ACCOUNT_SESSION_NATIVE_CHANNELS = {
  getStatus: 'account-session.get-status',
  beginSignIn: 'account-session.begin-sign-in',
  admitSupabaseSession: 'account-session.admit-supabase-session',
  signOut: 'account-session.sign-out',
    localAgentEnable: 'account-session.local-agent-enable',
  localAgentDisable: 'account-session.local-agent-disable',
  cloudDeviceStatus: 'account-session.cloud-device-status',
  cloudDeviceEnable: 'account-session.cloud-device-enable',
    cloudDeviceDisable: 'account-session.cloud-device-disable',
  cloudDeviceInbox: 'account-session.cloud-device-inbox',
    cloudDeviceDecide: 'account-session.cloud-device-decide',
  cloudWorkspaceList: 'account-session.cloud-workspace-list',
  cloudWorkspaceSave: 'account-session.cloud-workspace-save',
    cloudWorkspaceDelete: 'account-session.cloud-workspace-delete',
    cloudHeadless: 'account-session.cloud-headless',
  brokerConnectors: 'account-session.broker-connectors',
  getDiagnosticsConsent: 'account-session.get-diagnostics-consent',
  setDiagnosticsConsent: 'account-session.set-diagnostics-consent',
} as const;

/** Account-bound Hub model selection; credentials and account IDs stay in Main. */
export const HUB_MODEL_SELECTION_NATIVE_CHANNELS = {
  get: 'hub-model-selection.get',
  list: 'hub-model-selection.list',
  set: 'hub-model-selection.set',
} as const;

export type HubModelSelectionNativeRecord = Readonly<{
  targetId: string;
  modelKey: string;
  updatedAt: string;
}>;

export type HubModelSelectionNativeResult =
  | Readonly<{ ok: true; selection?: HubModelSelectionNativeRecord }>
  | Readonly<{
      ok: false;
      code:
        | 'HUB_MODEL_SELECTION_SENDER_UNTRUSTED'
        | 'HUB_MODEL_SELECTION_ACCOUNT_REQUIRED'
        | 'HUB_MODEL_SELECTION_REQUEST_INVALID'
        | 'HUB_MODEL_SELECTION_UNAVAILABLE'
        | 'HUB_MODEL_SELECTION_STORAGE_FAILED';
    }>;

export type HubModelSelectionNativeTarget = Readonly<{
  targetId: string;
  modelKeys: readonly string[];
}>;

export type HubModelSelectionCatalogResult =
  | Readonly<{ ok: true; targets: readonly HubModelSelectionNativeTarget[] }>
  | Exclude<HubModelSelectionNativeResult, Readonly<{ ok: true }>>;

export type HubModelSelectionNativeAPI = {
  get(): Promise<HubModelSelectionNativeResult>;
  list(): Promise<HubModelSelectionCatalogResult>;
  set(payload: Readonly<{ targetId: string; modelKey: string }>): Promise<HubModelSelectionNativeResult>;
};

/** Account-bound provider discovery; provider keys never cross the preload boundary. */
export const PROVIDER_DISCOVERY_NATIVE_CHANNELS = {
  fetchModels: 'provider-discovery.fetch-models',
} as const;

export type ProviderDiscoveryNativeResult =
  | Readonly<{ ok: true; models: readonly string[] }>
  | Readonly<{
      ok: false;
      code:
        | 'PROVIDER_DISCOVERY_SENDER_UNTRUSTED'
        | 'PROVIDER_DISCOVERY_ACCOUNT_REQUIRED'
        | 'PROVIDER_DISCOVERY_REQUEST_INVALID'
        | 'PROVIDER_DISCOVERY_PROVIDER_UNAVAILABLE'
        | 'PROVIDER_DISCOVERY_AUTH_FAILED'
        | 'PROVIDER_DISCOVERY_ENDPOINT_NOT_FOUND'
        | 'PROVIDER_DISCOVERY_RATE_LIMITED'
        | 'PROVIDER_DISCOVERY_UPSTREAM_FAILED'
        | 'PROVIDER_DISCOVERY_TIMEOUT'
        | 'PROVIDER_DISCOVERY_NETWORK_FAILED'
        | 'PROVIDER_DISCOVERY_RESPONSE_INVALID'
        | 'PROVIDER_DISCOVERY_DESTINATION_REJECTED'
        | 'PROVIDER_DISCOVERY_UNSUPPORTED'
        | 'PROVIDER_DISCOVERY_EGRESS_FAILED';
    }>;

export const PROVIDER_MODEL_TEST_NATIVE_CHANNEL = 'provider-discovery.test-model';
export type ProviderModelTestNativeResult =
  | Readonly<{ ok: true; latencyMs: number }>
  | Readonly<{
      ok: false;
            upstreamStatus?:number;
      code:
        | 'MODEL_TEST_UNTRUSTED'
        | 'MODEL_TEST_ACCOUNT_REQUIRED'
        | 'MODEL_TEST_INVALID_REQUEST'
        | 'MODEL_TEST_BUSY'
        | 'MODEL_TEST_CANCELLED'
        | 'MODEL_TEST_IPC_TIMEOUT'
        | 'MODEL_TEST_IPC_UNAVAILABLE'
        | 'MODEL_TEST_NO_RESPONSE'
        | 'MODEL_TEST_DENIED'
        | 'MODEL_TEST_UNAVAILABLE'
                | 'MODEL_TEST_FAILED'
        | Extract<import('../../models/providerExecutionError').PublicProviderFailure,`PROVIDER_EXECUTION_${string}`>;
    }>;
export type ProviderDiscoveryNativeAPI = {
  testModel(
    payload: Readonly<{ providerId: string; model: string; confirmed: true }>
  ): Promise<ProviderModelTestNativeResult>;
  fetchModels(payload: Readonly<{ providerId: string }>): Promise<ProviderDiscoveryNativeResult>;
};

/** The Hub may ask Main to derive a plan, never a target, model, install, or purchase. */
export const HUB_GOAL_SURFACE_PLANNING_NATIVE_CHANNELS = {
  plan: 'hub-goal-surface.plan',
} as const;

export type HubGoalSurfacePlanningNativeResult =
  | Readonly<{ ok: true; plan: GoalSurfacePlan }>
  | Readonly<{
      ok: false;
      code:
        | 'HUB_GOAL_SURFACE_SENDER_UNTRUSTED'
        | 'HUB_GOAL_SURFACE_ACCOUNT_REQUIRED'
        | 'HUB_GOAL_SURFACE_REQUEST_INVALID'
        | 'HUB_GOAL_SURFACE_UNAVAILABLE';
    }>;

export type HubGoalSurfacePlanningNativeAPI = {
  plan(payload: Readonly<{ goal: string }>): Promise<HubGoalSurfacePlanningNativeResult>;
};

/** C4 action calls carry opaque Main-issued IDs only; no target/runtime/goal is accepted. */
export const HUB_GOAL_SURFACE_ACTION_NATIVE_CHANNELS = {
  prepare: 'hub-goal-surface.prepare-local-action',
  execute: 'hub-goal-surface.execute-local-action',
  cancel: 'hub-goal-surface.cancel-local-action',
  listRestartCancelled: 'hub-goal-surface.list-restart-cancelled',
} as const;

export type HubGoalSurfaceActionNativeResult =
  | Readonly<{
      ok: true;
      actionId: string;
      consent: Readonly<{ packageId: string; operationId: string }>;
    }>
  | Readonly<{ ok: true; cancelled: true }>
  | Readonly<{
      ok: true;
      receipt: Readonly<{
        receiptId: string;
        runId: string;
        status: 'verified' | 'failed' | 'cancelled' | 'timed_out' | 'approval_required';
        createdAt: number;
        targetId?: string;
        evidenceRefs: readonly string[];
      }>;
    }>
  | Readonly<{
      ok: false;
      code:
        | 'HUB_GOAL_SURFACE_ACTION_SENDER_UNTRUSTED'
        | 'HUB_GOAL_SURFACE_ACTION_ACCOUNT_REQUIRED'
        | 'HUB_GOAL_SURFACE_ACTION_REQUEST_INVALID'
        | 'HUB_GOAL_SURFACE_ACTION_UNAVAILABLE';
    }>;

/** Redacted terminal recovery evidence for one authenticated account only. */
export type HubGoalSurfaceRestartCancelledNativeObservation = Readonly<{
  runId: string;
  invocationId: string;
  operationId: string;
  state: 'cancelled';
  createdAt: number;
  updatedAt: number;
  progress: readonly Readonly<{
    sequence: number;
    phase: string;
    completed: number;
    total: number;
    observedAt: number;
  }>[];
  artifactRefs: readonly string[];
  evidenceRefs: readonly string[];
  cancellation: Readonly<{ reason: 'restart-recovery'; observedAt: number }>;
}>;

export type HubGoalSurfaceActionRecoveryNativeResult =
  | Readonly<{ ok: true; observations: readonly HubGoalSurfaceRestartCancelledNativeObservation[] }>
  | Exclude<HubGoalSurfaceActionNativeResult, Readonly<{ ok: true }>>;

export type HubGoalSurfaceActionNativeAPI = {
  prepare(payload: Readonly<{ planId: string; stepIndex: number }>): Promise<HubGoalSurfaceActionNativeResult>;
  execute(payload: Readonly<{ actionId: string; consentId: string }>): Promise<HubGoalSurfaceActionNativeResult>;
  cancel(payload: Readonly<{ actionId: string }>): Promise<HubGoalSurfaceActionNativeResult>;
  listRestartCancelled(): Promise<HubGoalSurfaceActionRecoveryNativeResult>;
};

export type AccountSessionNativeSnapshot = Readonly<{
  phase: 'authenticated' | 'unauthenticated';
  accountId?: string;
  displayName?: string;
  expiresAt?: string;
  verifiedAt?: string;
  offlineLocalOnly?: boolean;
}>;

export type AccountSessionNativeSignInResult = Readonly<{
  started: boolean;
  code?: 'ACCOUNT_SIGN_IN_NOT_CONFIGURED' | 'ACCOUNT_SIGN_IN_UNAVAILABLE';
}>;

/** Main validates this short-lived Supabase token handoff and never returns it to the renderer. */
export type AccountSessionNativeSupabaseSession = Readonly<{
  accessToken: string;
  refreshToken?: string;
}>;

export type AccountSessionNativeSupabaseSessionResult =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      code: 'ACCOUNT_SUPABASE_SESSION_INVALID' | 'ACCOUNT_SUPABASE_NOT_CONFIGURED';
      message: string;
    }>;

/** Secret-free result for the account-gated, device-local diagnostics choice. */
export type AccountDiagnosticsConsentNativeResult =
  | Readonly<{ ok: true; granted: boolean }>
  | Readonly<{
      ok: false;
      code:
        | 'ACCOUNT_DIAGNOSTICS_CONSENT_SENDER_UNTRUSTED'
        | 'ACCOUNT_DIAGNOSTICS_CONSENT_ACCOUNT_REQUIRED'
        | 'ACCOUNT_DIAGNOSTICS_CONSENT_REQUEST_INVALID'
        | 'ACCOUNT_DIAGNOSTICS_CONSENT_UNAVAILABLE';
    }>;

export type CloudDeviceAssignment = Readonly<{id:string;title:string;state:'queued'|'accepted'}>;
export type CloudDeviceDecision = Readonly<{id:string;action:'accept'|'decline'|'complete';result?:string}>;
export type CloudRecordKind = 'note'|'memory'|'knowledge'|'chat'|'settings'|'harness'|'skill';
export type CloudWorkspaceRecord = Readonly<{kind:CloudRecordKind;id:string;revision:number;content:string}>;
export type CloudWorkspaceMutation = Readonly<{kind:CloudRecordKind;id?:string;revision:number;content:string}>;
export type CloudWorkspaceDelete = Readonly<{kind:CloudRecordKind;id:string;revision:number}>;
export type CloudHeadlessJob=Readonly<{id:string;prompt:string;state:string;result:string|null;model:string|null;createdAt:string}>;
export type CloudHeadlessRequest={conversationId:string}&({action:'status'|'list'}|{action:'submit';requestId:string;prompt:string;confirm:true}|{action:'cancel';jobId:string});
export type CloudHeadlessResponse=Readonly<{configured?:boolean;items?:CloudHeadlessJob[];id?:string;ok?:boolean;state?:string}>;
export type CloudDeviceNativeStatus = Readonly<{ localAgentEnabled?: boolean; configured: boolean; enabled: boolean; online: boolean }>;
export type BrokerConnectorId='asana'|'asana-api'|'slack'|'hubspot-mcp'|'discord'|'trello'|'telegram'|'outlook'|'onedrive'|'dropbox'|'notion'|'zoom'|'figma'|'canva'|'shopify';
export type BrokerConnectorRequest={action:'status'}|{action:'start'|'verify'|'disconnect';id:BrokerConnectorId;acknowledgeAsanaMcpScope?:true};
export type BrokerConnectorStatus={id:BrokerConnectorId;configured:boolean;connected:boolean;ready:boolean;expiresAt:string|null;callbackReady?:boolean};
export type BrokerConnectorResponse={items:BrokerConnectorStatus[];error?:string};
export type AccountSessionNativeAPI = {
  brokerConnectors?(input:BrokerConnectorRequest):Promise<BrokerConnectorResponse>;
    cloudDeviceInbox?():Promise<CloudDeviceAssignment[]>;
    cloudDeviceDecide?(input:CloudDeviceDecision):Promise<{ok:true}>;
    cloudHeadless?(input:CloudHeadlessRequest):Promise<CloudHeadlessResponse>;
  cloudWorkspaceList?(kind:CloudRecordKind):Promise<CloudWorkspaceRecord[]>;
  cloudWorkspaceSave?(input:CloudWorkspaceMutation):Promise<{id:string;revision:number}>;
  cloudWorkspaceDelete?(input:CloudWorkspaceDelete):Promise<{ok:true}>;
    localAgentEnable?(): Promise<CloudDeviceNativeStatus>;
  localAgentDisable?(): Promise<CloudDeviceNativeStatus>;
  cloudDeviceStatus?(): Promise<CloudDeviceNativeStatus>;
  cloudDeviceEnable?(): Promise<CloudDeviceNativeStatus>;
  cloudDeviceDisable?(): Promise<CloudDeviceNativeStatus>;
  getStatus(): Promise<AccountSessionNativeSnapshot>;
  beginSignIn(): Promise<AccountSessionNativeSignInResult>;
  admitSupabaseSession(
    payload: AccountSessionNativeSupabaseSession
  ): Promise<AccountSessionNativeSupabaseSessionResult>;
  signOut(): Promise<void>;
  getDiagnosticsConsent(): Promise<AccountDiagnosticsConsentNativeResult>;
  setDiagnosticsConsent(payload: Readonly<{ granted: boolean }>): Promise<AccountDiagnosticsConsentNativeResult>;
};

export type PackageMutationNativeAPI = {
  requestConsent(payload: PackageMutationConsentRequest): Promise<PackageMutationConsentGrant>;
  preparePermissionConsent(
    payload: PackageUpdatePermissionConsentPrepareRequest
  ): Promise<PackageUpdatePermissionConsentPreparation>;
  approvePermissionConsent(
    payload: PackageUpdatePermissionConsentApproveRequest
  ): Promise<PackageUpdatePermissionConsentGrant>;
  execute(payload: PackageMutationExecuteRequest): Promise<PackageListing>;
};

export const PUBLISHER_SUBMISSION_NATIVE_CHANNELS = {
  pickAndSubmit: 'package-platform.publisher-submission.pick-and-submit',
} as const;

/** The renderer can request a Main-owned picker only; it never supplies an archive path or bytes. */
export type PublisherSubmissionPickAndSubmitRequest = Readonly<{
  idempotencyKey: string;
}>;

/** Intentionally bounded: no local filename, signing key, token, archive, or raw verification evidence is exposed. */
export type PublisherSubmissionNativeReviewFinding = Readonly<{
  code: string;
  severity: 'warning';
  evidence: string;
  remediation: string;
}>;

export type PublisherSubmissionNativeReceipt = Readonly<{
  submissionId: string;
  packageId: string;
  version: string;
  status: 'auto-approved' | 'human-review-required';
  review: Readonly<{
    disposition: 'auto-approved' | 'human-review-required';
    findings: readonly PublisherSubmissionNativeReviewFinding[];
  }>;
  submittedAt: string;
}>;

export type PublisherSubmissionNativeResult =
  | Readonly<{ ok: true; receipt: PublisherSubmissionNativeReceipt }>
  | Readonly<{
      ok: false;
      code:
        | 'PUBLISHER_SUBMISSION_SENDER_UNTRUSTED'
        | 'PUBLISHER_SUBMISSION_ACCOUNT_REQUIRED'
        | 'PUBLISHER_SUBMISSION_UNAVAILABLE'
        | 'PUBLISHER_SUBMISSION_REQUEST_INVALID'
        | 'PUBLISHER_SUBMISSION_CANCELLED'
        | 'PUBLISHER_SUBMISSION_FAILED';
    }>;

export type PublisherSubmissionNativeAPI = {
  pickAndSubmit(payload: PublisherSubmissionPickAndSubmitRequest): Promise<PublisherSubmissionNativeResult>;
};

export const PACKAGE_RUNTIME_NATIVE_CHANNELS = {
  open: 'package-platform.runtime.open',
  close: 'package-platform.runtime.close',
} as const;

/** Dedicated one-way delivery channel for a Main-owned Surface AI MessagePort. */
export const PACKAGE_SURFACE_AI_RUNTIME_NATIVE_CHANNELS = {
  requestPortHandoff: 'package-platform.surface-ai.request-port-handoff',
  portHandoff: 'package-platform.surface-ai.port-handoff',
} as const;

/**
 * Renderer-supplied identity claim for a local Package App Surface. Main always
 * compares this claim to its currently installed, reviewed package record before
 * registering a sandbox runtime.
 */
export type PackageRuntimeSurfaceIdentity = {
  packageVersion: string;
  publisherId: string;
  moduleId: string;
};

export type PackageRuntimeOpenRequest = {
  packageId: string;
  runtimeId: string;
} & PackageRuntimeSurfaceIdentity;

/** Closing needs only the Main-owned package/runtime binding created on open. */
export type PackageRuntimeCloseRequest = Pick<PackageRuntimeOpenRequest, 'packageId' | 'runtimeId'>;

/** Sender-aware lifecycle API for sandboxed package runtimes. */
export type PackageRuntimeNativeAPI = {
  open(payload: PackageRuntimeOpenRequest): Promise<void>;
  close(payload: PackageRuntimeCloseRequest): Promise<void>;
};

/** Renderer claim only. Main derives the owner identity and verifies every field. */
export type PackageSurfaceAiRuntimePortBindingClaim = Readonly<{
  packageId: string;
  packageVersion: string;
  publisherId: string;
  runtimeId: string;
  moduleId: string;
  artifactIntegrity: string;
}>;

/** The complete binding is emitted by Main only after its exact runtime check. */
export type PackageSurfaceAiRuntimePortBinding = Readonly<{
  surface: PackageIdentity;
  ownerId: string;
  runtimeId: string;
  moduleId: string;
  artifactIntegrity: string;
}>;

export type PackageSurfaceAiRuntimePortHandoffRequest = Readonly<{
  requestId: string;
  binding: PackageSurfaceAiRuntimePortBindingClaim;
}>;

export type PackageSurfaceAiRuntimePortHandoff = Readonly<{
  requestId: string;
  connectionId: string;
  binding: PackageSurfaceAiRuntimePortBinding;
  port: MessagePort;
}>;

/**
 * This API deliberately has no package-controlled invoke operation. The renderer
 * host can request an authenticated handoff and must accept it synchronously for
 * its currently mounted iframe; rejected deliveries are closed in preload.
 */
export type PackageSurfaceAiRuntimeNativeAPI = {
  requestPortHandoff(payload: PackageSurfaceAiRuntimePortHandoffRequest): Promise<void>;
  onPortHandoff(listener: (handoff: PackageSurfaceAiRuntimePortHandoff) => boolean): () => void;
};

/**
 * Explicit per-operation consent for an installed local Package App Surface.
 * Main derives the identity, declaration, destinations, and resource bounds
 * from the reviewed installed manifest; the renderer can only identify the
 * package operation to display and approve a one-time challenge.
 */
export const PACKAGE_SURFACE_AI_ACCESS_NATIVE_CHANNELS = {
  requestChallenge: 'package-platform.surface-ai.request-challenge',
  confirmChallenge: 'package-platform.surface-ai.confirm-challenge',
  revokeConsent: 'package-platform.surface-ai.revoke-consent',
  listConsents: 'package-platform.surface-ai.list-consents',
} as const;

export type PackageSurfaceAiAccessChallengeRequest = Readonly<{
  packageId: string;
  operationId: string;
}>;

export type PackageSurfaceAiAccessChallengeDisplay = Readonly<{
  challengeId: string;
  packageId: string;
  packageVersion: string;
  publisherId: string;
  operationId: string;
  capability: string;
  dataClasses: readonly string[];
  destinationIds: readonly string[];
  secretUse: boolean;
  expiresAt: string;
}>;

export type PackageSurfaceAiAccessConsentResult =
  | Readonly<{ ok: true; challenge: PackageSurfaceAiAccessChallengeDisplay }>
  | Readonly<{ ok: true; approved: boolean; consentId?: string; expiresAt?: string }>
  | Readonly<{ ok: true; revoked: boolean }>
  | Readonly<{
      ok: false;
      code:
        | 'PACKAGE_SURFACE_AI_ACCESS_SENDER_UNTRUSTED'
        | 'PACKAGE_SURFACE_AI_ACCESS_ACCOUNT_REQUIRED'
        | 'PACKAGE_SURFACE_AI_ACCESS_REQUEST_INVALID'
        | 'PACKAGE_SURFACE_AI_ACCESS_SURFACE_UNAVAILABLE'
        | 'PACKAGE_SURFACE_AI_ACCESS_OPERATION_UNDECLARED'
        | 'PACKAGE_SURFACE_AI_ACCESS_CHALLENGE_INVALID'
        | 'PACKAGE_SURFACE_AI_ACCESS_CHALLENGE_EXPIRED'
        | 'PACKAGE_SURFACE_AI_ACCESS_CONSENT_UNAVAILABLE';
    }>;

export type PackageSurfaceAiAccessConsentDisplay = Readonly<{
  consentId: string;
  packageId: string;
  packageVersion: string;
  operationId: string;
  expiresAt: string;
}>;

export type PackageSurfaceAiAccessConsentListResult =
  | Readonly<{ ok: true; consents: readonly PackageSurfaceAiAccessConsentDisplay[] }>
  | Exclude<PackageSurfaceAiAccessConsentResult, Readonly<{ ok: true }>>;

export type PackageSurfaceAiAccessNativeAPI = {
  requestChallenge(payload: PackageSurfaceAiAccessChallengeRequest): Promise<PackageSurfaceAiAccessConsentResult>;
  confirmChallenge(
    payload: Readonly<{ challengeId: string; approved: boolean }>
  ): Promise<PackageSurfaceAiAccessConsentResult>;
  revokeConsent(payload: Readonly<{ consentId: string }>): Promise<PackageSurfaceAiAccessConsentResult>;
  listConsents(payload: Readonly<{ packageId: string }>): Promise<PackageSurfaceAiAccessConsentListResult>;
};

export const PACKAGE_CAPABILITY_NATIVE_CHANNELS = {
  activate: 'package-platform.capability.activate',
  invoke: 'package-platform.capability.invoke',
  cancel: 'package-platform.capability.cancel',
} as const;

export type PackageCapabilityCancelRequest = Pick<PackageCapabilityLease, 'leaseId' | 'packageId' | 'runtimeId'>;

/** Main-owned native capability ABI available only through the package host gateway. */
export type PackageCapabilityNativeAPI = {
  activate(payload: PackageCapabilityLeaseRequest): Promise<PackageCapabilityLease>;
  invoke(payload: PackageCapabilitySyscall): Promise<PackageCapabilityResult>;
  cancel(payload: PackageCapabilityCancelRequest): Promise<boolean>;
};

export const PACKAGE_MODEL_INVOKE_NATIVE_CHANNELS = {
  invoke: 'package-platform.model-invoke.invoke',
  cancel: 'package-platform.model-invoke.cancel',
} as const;

export type PackageModelInvokeNativeRequest = Readonly<{
  version: 1;
  packageId: string;
  runtimeId: string;
  requestId: string;
  contract: 'ai-challenge.turn.v1';
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  leaseId?: string;
}>;

export type PackageModelInvokeNativeCancelRequest = Readonly<{
  packageId: string;
  runtimeId: string;
  requestId: string;
}>;

export type PackageModelInvokeNativeResult =
  | Readonly<{
      ok: true;
      requestId: string;
      data: {
        schemaVersion: 1;
        contract: 'ai-challenge.turn.v1';
        text: string;
        elapsedMs: number;
        model?: string;
      };
      receipt: PackageCapabilityReceipt;
    }>
  | Readonly<{
      ok: false;
      requestId: string;
      code: PackageCapabilityErrorCode;
    }>;

export type PackageModelInvokeNativeAPI = {
  invoke(payload: PackageModelInvokeNativeRequest): Promise<PackageModelInvokeNativeResult>;
  cancel(payload: PackageModelInvokeNativeCancelRequest): Promise<boolean>;
};

export const MICROSOFT_STORE_NATIVE_CHANNELS = {
  requestConsent: 'package-platform.microsoft-store.request-consent',
  execute: 'package-platform.microsoft-store.execute',
  openStorePage: 'package-platform.microsoft-store.open-store-page',
} as const;

export type MicrosoftStoreNativeAction = 'install' | 'launch';

export type MicrosoftStoreNativeConsentRequest = {
  action: MicrosoftStoreNativeAction;
  linkedAppId: string;
  region: string;
  idempotencyKey: string;
};

export type MicrosoftStoreNativeExecuteRequest = MicrosoftStoreNativeConsentRequest & {
  consentId: string;
};

export type MicrosoftStoreNativeOpenPageRequest = {
  productId: string;
};

export type MicrosoftStoreNativeOpenPageReceipt = {
  productId: string;
};

export type MicrosoftStoreNativeIdentity = {
  packageFamilyName: string;
  publisherIdentity: string;
  version: string;
};

export type MicrosoftStoreNativeExecutionReceipt = {
  receiptId: string;
  action: MicrosoftStoreNativeAction;
  linkedAppId: string;
  identity: MicrosoftStoreNativeIdentity;
};

export type MicrosoftStoreNativeErrorCode =
  | 'MICROSOFT_STORE_SENDER_UNTRUSTED'
  | 'MICROSOFT_STORE_OWNER_UNAVAILABLE'
  | 'MICROSOFT_STORE_REQUEST_INVALID'
  | 'MICROSOFT_STORE_CONSENT_DENIED'
  | 'MICROSOFT_STORE_ACTION_FAILED'
  | 'MICROSOFT_STORE_BRIDGE_FAILURE';

export type MicrosoftStoreNativeResult<T> = { ok: true; data: T } | { ok: false; code: MicrosoftStoreNativeErrorCode };

export type MicrosoftStoreNativeConsentGrant = {
  consentId: string;
  expiresAt: string;
};

/** Sender-aware, consent-gated Microsoft Store API. Uninstall is intentionally absent. */
export type MicrosoftStoreNativeAPI = {
  requestConsent(
    payload: MicrosoftStoreNativeConsentRequest
  ): Promise<MicrosoftStoreNativeResult<MicrosoftStoreNativeConsentGrant>>;
  execute(
    payload: MicrosoftStoreNativeExecuteRequest
  ): Promise<MicrosoftStoreNativeResult<MicrosoftStoreNativeExecutionReceipt>>;
  openStorePage(
    payload: MicrosoftStoreNativeOpenPageRequest
  ): Promise<MicrosoftStoreNativeResult<MicrosoftStoreNativeOpenPageReceipt>>;
};

export const PACKAGE_APP_GROUP_NATIVE_CHANNELS = {
  read: 'package-platform.app-groups.read',
  create: 'package-platform.app-groups.create',
  rename: 'package-platform.app-groups.rename',
  reorder: 'package-platform.app-groups.reorder',
  remove: 'package-platform.app-groups.remove',
} as const;

export type PackageAppGroupNativeResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code:
        | 'APP_GROUP_BRIDGE_UNAUTHORIZED'
        | 'APP_GROUP_REQUEST_INVALID'
        | 'APP_GROUP_NOT_FOUND'
        | 'APP_GROUP_ORDER_INVALID'
        | 'APP_GROUP_ID_CONFLICT'
        | 'APP_GROUP_SCOPE_LIMIT'
        | 'APP_GROUP_BRIDGE_FAILURE';
    };

/** Native sender-aware API for user/workspace app-group state. */
export type PackageAppGroupNativeAPI = {
  read(payload: PackageAppGroupReadRequest): Promise<PackageAppGroupNativeResult<PackageAppGroupDocument>>;
  create(payload: PackageAppGroupCreateRequest): Promise<PackageAppGroupNativeResult<PackageAppGroupDocument>>;
  rename(payload: PackageAppGroupRenameRequest): Promise<PackageAppGroupNativeResult<PackageAppGroupDocument>>;
  reorder(payload: PackageAppGroupReorderRequest): Promise<PackageAppGroupNativeResult<PackageAppGroupDocument>>;
  remove(payload: PackageAppGroupRemoveRequest): Promise<PackageAppGroupNativeResult<PackageAppGroupDocument>>;
};

export type E2ENativeConversationCapture = Readonly<{
  requests: readonly Readonly<{
    conversationId: string;
    files: readonly string[];
    workspaceReferences: readonly Readonly<{ relativePath: string; kind: 'file' | 'folder' }>[];
    prompt: string;
  }>[];
}>;

export type E2ENativeConversationAPI = {
  resetNativeConversationCapture(): Promise<boolean>;
  getNativeConversationCapture(): Promise<E2ENativeConversationCapture>;
};

/** Dedicated, Main-bounded temporary image staging for user clipboard pastes. */
export const CLIPBOARD_IMAGE_STAGE_CHANNEL = 'chat.clipboard-image.stage' as const;
export type ClipboardImageAttachment = Readonly<{
  /** Opaque capability for the Main-generated, bounded image preview. */
  attachmentId: string;
  name: string;
  path: string;
  size: number;
  type: 'image/png';
  lastModified: number;
}>;

export interface ElectronBridgeAPI {
  emit: (name: string, data: unknown) => Promise<unknown> | void;
  on: (callback: (event: { value: string }) => void) => void;
  // ??????/??????? / Get absolute path for dragged file/directory
  getPathForFile?: (file: File) => string;
  clipboardImage?: { stage: (bytes?: Uint8Array) => Promise<ClipboardImageAttachment | null> };
  // Feedback log collection / ??????
  collectFeedbackLogs?: () => Promise<{ filename: string; data: number[] } | null>;
  // Feedback screenshot capture / ????
  captureFeedbackScreenshot?: () => Promise<{ filename: string; data: number[] } | null>;
  explorer?: ExplorerNativeAPI;
  realtimeContent?: RealtimeContentNativeAPI;
    sessionMemory?: SessionMemoryNativeAPI;
  desktopMonitor?: import('./desktopMonitor').DesktopMonitorNativeAPI;
  sessionSecrets?: SessionSecretsNativeAPI;
  companySecrets?: CompanySecretsNativeAPI;
  packageSecrets?: PackageSecretsNativeAPI;
  skillDocuments?: SkillDocumentNativeAPI;

  packageConnections?: PackageConnectionsNativeAPI;
  extensionStrip?: ExtensionStripNativeAPI;
  repoStore?: RepoStoreNativeAPI;
  /** Revokes this machine's local signing key; Main confirms first (packages.revokeLocalKey). */
  localKeys?: LocalKeyNativeAPI;
  launcher?: LauncherNativeAPI;
  connectors?: ConnectorNativeAPI;
  blenderDataFolder?: BlenderDataFolderNativeAPI;
  hookSettings?: HookSettingsNativeAPI;

  fileViewer?: FileViewerNativeAPI;
  library?: LibraryNativeAPI;
  accountLibrary?: AccountLibraryNativeAPI;
  /** Confirms or cancels a held send (AP-16). Main checks the sender and the choice; no value crosses this call. */
    appPermission?: import('../../security/appPermissionContract').AppPermissionNativeAPI;
    securityAudit?: { summary: () => Promise<{allow:number;rewrite:number;block:number;sampleSize:number;truncated:boolean}> };
  securityConfirm?: { confirm: (request: SecurityConfirmRequest) => Promise<SecurityConfirmResult> };
  /** Chat placeholders of one conversation: metadata, rename and forget. No value crosses this bridge. */
  sessionPlaceholders?: SessionPlaceholderNativeAPI;
  accountSession?: AccountSessionNativeAPI;
  hubModelSelection?: HubModelSelectionNativeAPI;
  providerDiscovery?: ProviderDiscoveryNativeAPI;
  hubGoalSurfacePlanning?: HubGoalSurfacePlanningNativeAPI;
  hubGoalSurfaceAction?: HubGoalSurfaceActionNativeAPI;
  creatorPreview?: CreatorPreviewNativeAPI;
  packageMutation?: PackageMutationNativeAPI;
  publisherSubmission?: PublisherSubmissionNativeAPI;
  packageRuntime?: PackageRuntimeNativeAPI;
  packageSurfaceAiRuntime?: PackageSurfaceAiRuntimeNativeAPI;
  packageSurfaceAiAccess?: PackageSurfaceAiAccessNativeAPI;
  packageCapability?: PackageCapabilityNativeAPI;
  packageModelInvoke?: PackageModelInvokeNativeAPI;
  microsoftStore?: MicrosoftStoreNativeAPI;
  packageAppGroups?: PackageAppGroupNativeAPI;
  designViu?: DesignViuNativeAPI;
  e2e?: E2ENativeConversationAPI;
}

export type BackendStartupFailureReason =
  | 'backend_incompatible_runtime'
  | 'backend_incomplete_installation'
  | 'backend_startup_failed';

export interface BackendStartupFailureInfo {
  reason: BackendStartupFailureReason;
  runtime?: 'glibc';
  requiredVersions?: string[];
  missingResources?: string[];
}

declare global {
  interface Window {
    electronAPI?: ElectronBridgeAPI;
    __backendStartupFailed?: boolean;
    __backendStartupFailure?: BackendStartupFailureInfo | null;
    __studioSplitRouteRedirectEnabled?: boolean;
  }
}
