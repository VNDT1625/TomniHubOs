/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * IPC contract of the connector setup and session consent (docs/platform/connectors-design.md sections 4.4 and 7).
 * The renderer names a package and a connection by id and nothing else: it never sends a path, a command, a URL, a
 * port or an environment variable, and it receives only states and names. Main derives everything from the
 * installed, signed package.
 */

import type { ConnectorSetupStep } from './connector';

export const CONNECTOR_CHANNELS = {
  list: 'core.connectors.list',
  status: 'core.connectors.status',
  revealAddon: 'core.connectors.revealAddon',
  setSessionScripts: 'core.connectors.setSessionScripts',
  getSessionScripts: 'core.connectors.getSessionScripts',
  connectCheck: 'core.connectors.connectCheck',
  connectStart: 'core.connectors.connectStart',
  connectProgress: 'core.connectors.connectProgress',
  connectCancel: 'core.connectors.connectCancel',
} as const;

export type ConnectorErrorCode =
  | 'DENIED'
  | 'INVALID_REQUEST'
  | 'NOT_FOUND'
  | 'NOT_CONNECTOR'
  | 'NOT_ENABLED'
  | 'NOT_AVAILABLE'
  | 'PLAN_EXPIRED'
  | 'BUSY'
  | 'RUN_NOT_FOUND'
  | 'FAILED';

export type ConnectorResult<T> = { ok: true; data: T } | { ok: false; error: ConnectorErrorCode };

/** Upper bound the renderer and Main both enforce on a conversation id. */
export const MAX_CONNECTOR_CONVERSATION_ID = 128;

export type ConnectorListItem = {
  packageId: string;
  connectionId: string;
  title: string;
  /** The connector declares a tool that runs code: the chat shows the "Allow scripts" switch. */
  hasCodeExecution: boolean;
};

export type ConnectorStepState = 'done' | 'todo' | 'blocked' | 'unknown';

export type ConnectorSetupStepStatus = {
  id: ConnectorSetupStep;
  state: ConnectorStepState;
  /** Stable code the renderer maps to text, for example `addon-hash-mismatch`. Never free text from the package. */
  code?: string;
};

export type ConnectorAddonStatus = {
  /** Path inside the installed package, shown so the person knows which file to pick in the app. */
  path: string;
  version: string;
  sha256: string;
  check: 'ok' | 'not-pinned' | 'missing' | 'too-large' | 'hash-mismatch';
};

export type ConnectorSetupStatus = {
  packageId: string;
  connectionId: string;
  title: string;
  /** The exact command Main will run when the connection is turned on. Never contains a secret. */
  command: string;
  /** Fixed non-secret variables the server is started with. */
  fixedEnv: { name: string; value: string }[];
  /** The loopback port the connector talks to, when it declares one. */
  localPort?: number;
  steps: ConnectorSetupStepStatus[];
  /** Installations of the target app found by the read-only probe; the person links one in the launcher control. */
  appCandidates: string[];
  appLinked: boolean;
  runnerFound: boolean;
  addon?: ConnectorAddonStatus;
  /** Result of the read-only loopback probe; absent when the probe was not asked for. */
  loopback?: { reachable: boolean; exposedOnNetwork: boolean };
  hasCodeExecution: boolean;
  enabled: boolean;
};

/* ---------------------------------------------------------------- connect flow (section 4.4) */

/**
 * Why a connect step cannot continue. The renderer maps each code to text (and to the manual fallback the person can
 * follow); the code never carries free text from a program, a package or the network.
 */
export type ConnectorFailureCode =
  | 'runner-missing'
  | 'blender-not-found'
  | 'blender-too-old'
  | 'blender-running'
  | 'addon-unverified'
  | 'download-failed'
  | 'install-failed'
  | 'enable-failed'
  | 'start-failed'
  | 'port-busy'
  | 'port-exposed'
  | 'identity-failed'
  | 'cancelled'
  | 'unexpected';

/** Visible steps of a connect run, in order. */
export const CONNECTOR_RUN_STEPS = [
  'check',
  'download',
  'install-addon',
  'enable-addon',
  'start-server',
  'verify',
] as const;
export type ConnectorRunStepId = (typeof CONNECTOR_RUN_STEPS)[number];

export type ConnectorRunStepState = 'pending' | 'running' | 'done' | 'skipped' | 'failed';

/**
 * What pressing Connect would do, as read by the environment check. Nothing here has been changed on the computer:
 * the check only reads. The renderer shows it in one confirmation dialog and passes `planId` back to start the run.
 */
export type ConnectorPlan = {
  /** Single-use token, valid for a few minutes; Main refuses a run that does not present a live one. */
  planId: string;
  packageId: string;
  connectionId: string;
  title: string;
  /** Reasons the person cannot continue. Empty means the dialog may offer Continue. */
  blockers: ConnectorFailureCode[];
  runner: { command: string; found: boolean };
  /** The exact pinned server package `uvx` will fetch from the package index, for example `mcp-for-blender@2.1.9`. */
  serverPackage: string;
  /** The installation that will be used. `version` is only set when it can be read from the install folder name. */
  blender?: { path: string; version?: string };
  blenderRunning: boolean;
  addon: {
    version: string;
    sha256: string;
    /** Folder of Blender's add-ons the file will be written to (where known before Blender runs). */
    folder: string;
    state: 'missing' | 'current' | 'different' | 'unknown';
  };
  /** `busy`: something already answers on this loopback port (it will be asked who it is, read only). */
  port: { number: number; busy: boolean };
};

export type ConnectorRunState = {
  runId: string;
  status: 'running' | 'succeeded' | 'failed' | 'cancelled';
  steps: { id: ConnectorRunStepId; state: ConnectorRunStepState }[];
  failure?: { step: ConnectorRunStepId; code: ConnectorFailureCode };
  /** Blender version reported by the verified add-on, on success. */
  blenderVersion?: string;
};

export type ConnectorNativeAPI = {
  list: () => Promise<ConnectorResult<ConnectorListItem[]>>;
  status: (request: {
    packageId: string;
    connectionId: string;
    probe?: boolean;
  }) => Promise<ConnectorResult<ConnectorSetupStatus>>;
  revealAddon: (request: { packageId: string; connectionId: string }) => Promise<ConnectorResult<null>>;
  setSessionScripts: (request: {
    conversationId: string;
    packageId: string;
    connectionId: string;
    allowed: boolean;
  }) => Promise<ConnectorResult<{ allowed: boolean }>>;
  getSessionScripts: (request: {
    conversationId: string;
    packageId: string;
    connectionId: string;
  }) => Promise<ConnectorResult<{ allowed: boolean }>>;
  /** Reads the environment and returns the plan to confirm. Changes nothing. */
  connectCheck: (request: { packageId: string; connectionId: string }) => Promise<ConnectorResult<ConnectorPlan>>;
  /** Starts the automatic run for a plan the person confirmed. Answers at once; follow it with `connectProgress`. */
  connectStart: (request: {
    packageId: string;
    connectionId: string;
    planId: string;
  }) => Promise<ConnectorResult<{ runId: string }>>;
  connectProgress: (request: { runId: string }) => Promise<ConnectorResult<ConnectorRunState>>;
  connectCancel: (request: { runId: string }) => Promise<ConnectorResult<null>>;
};
