/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Types of the Blender operator policy (design 5.3, task T5). The signed file is
 * `packages/package-apps/connector-blender/source/policy/ops-policy.json`. Main (this module family) and the add-on
 * (`source/contract/ops_policy.py`, vendored into `tomni_bridge`) read the same file and enforce it independently;
 * `source/contract/ops-policy-vectors.json` holds the shared test vectors both must pass.
 */

import type { PathAction } from './pathGate';

/**
 * Policy classes, lowest to highest. A class can only be raised by a later step, never lowered. `write-files` maps to
 * the connector class `write` plus the path gate; `destructive` asks every time; `code-exec` is reserved for a future
 * `py_eval` and is empty in the shipped file; `blocked` is refused without a question.
 */
export const POLICY_CLASSES = ['read', 'write', 'write-files', 'destructive', 'code-exec', 'blocked'] as const;
export type PolicyClass = (typeof POLICY_CLASSES)[number];

export const POLICY_CLASS_RANK: Readonly<Record<PolicyClass, number>> = {
  read: 0,
  write: 1,
  'write-files': 2,
  destructive: 3,
  'code-exec': 4,
  blocked: 5,
};

/** The four connector classes of `common/packages/adapter/connector.ts` plus the gate's fixed refusal. */
export type PolicyConnectorClass = 'read' | 'write' | 'destructive' | 'code-execution' | 'deny';

export const POLICY_CONNECTOR_CLASS: Readonly<Record<PolicyClass, PolicyConnectorClass>> = {
  read: 'read',
  write: 'write',
  'write-files': 'write',
  destructive: 'destructive',
  'code-exec': 'code-execution',
  blocked: 'deny',
};

/** Error codes a refused classification carries (a subset of the bridge error codes, design 4.8). */
export type PolicyDecisionCode = 'OP_NOT_FOUND' | 'POLICY_BLOCKED' | 'POLICY_UNCLASSIFIED' | 'MODAL_NOT_SUPPORTED';

/** Which step produced the final class. `escalations` lists every step that raised it. */
export type DecisionSource =
  | 'policy-unavailable'
  | 'invalid-id'
  | 'invalid-params'
  | 'invalid-index'
  | 'not-found'
  | 'blocked-exact'
  | 'blocked-prefix'
  | 'override'
  | 'namespace'
  | 'unclassified'
  | 'raise-prefix'
  | 'rna-path'
  | 'rna-code'
  | 'param-rule'
  | 'modal';

export type DecisionPathParam = Readonly<{ name: string; action: PathAction }>;

export type OperatorDecision = Readonly<{
  policyClass: PolicyClass;
  source: DecisionSource;
  /** Null unless the class is `blocked`. */
  code: PolicyDecisionCode | null;
  reason: string;
  connectorClass: PolicyConnectorClass;
  /** Supplied parameters that carry a path. The gate checks each with `checkPath` and the listed action. */
  pathParams: readonly DecisionPathParam[];
  /** RNA paths (for example `scene.render.filepath`) the executor must path-check before it runs the operator. */
  implicitPaths: readonly string[];
  /** One label per step that raised the class, in order, for example `raise-prefix:mesh.delete`. */
  escalations: readonly string[];
  /** The operator loads a `.blend`; the bridge refuses it while script auto-run is on (threat TM11). */
  autorunSensitive: boolean;
}>;

/** A scalar a rule compares a parameter to. */
export type RuleScalar = string | number | boolean;

export type RuleCondition =
  | Readonly<{ kind: 'equals'; value: RuleScalar }>
  | Readonly<{ kind: 'in'; values: readonly RuleScalar[] }>
  | Readonly<{ kind: 'not_falsy' }>
  | Readonly<{ kind: 'missing' }>;

export type ParamRule = Readonly<{
  id: string;
  ops: ReadonlySet<string>;
  prefixes: readonly string[];
  param: string;
  when: RuleCondition;
  raiseTo: PolicyClass;
  /** Only for `raiseTo: 'blocked'`; defaults to `POLICY_BLOCKED`. */
  code: PolicyDecisionCode | null;
  implicitPaths: readonly string[];
  reason: string;
}>;

/** The validated, indexed policy. Build it with `parseOpsPolicy`; never construct it by hand outside tests. */
export type OpsPolicy = Readonly<{
  policyVersion: number;
  blockedExact: ReadonlySet<string>;
  /** Sorted. */
  blockedPrefixes: readonly string[];
  overrides: ReadonlyMap<string, PolicyClass>;
  namespaces: ReadonlyMap<string, PolicyClass>;
  /** Sorted by prefix. */
  raisePrefixes: readonly (readonly [string, PolicyClass])[];
  modalExact: ReadonlySet<string>;
  modalPrefixes: readonly string[];
  pathSubtypes: ReadonlySet<string>;
  pathParamNames: ReadonlySet<string>;
  pathParamSuffixes: readonly string[];
  codeParamNames: ReadonlySet<string>;
  pathMinClass: PolicyClass;
  pathActionDefault: PathAction;
  pathActionsExact: ReadonlyMap<string, PathAction>;
  /** Longest prefix first. */
  pathActionsPrefix: readonly (readonly [string, PathAction])[];
  paramRules: readonly ParamRule[];
  autorunSensitive: ReadonlySet<string>;
}>;

/** What the operator index of the running Blender says about one operator (design 4.1). All fields are optional. */
export type OperatorIndexEntry = Readonly<{
  /** False when the running Blender has no such operator (`OP_NOT_FOUND`). */
  found: boolean;
  /** The operator is modal. */
  modal?: boolean;
  /** The operator can run at `EXEC_DEFAULT`. A modal operator without it is refused. */
  has_exec?: boolean;
  /** RNA properties by identifier. `type` is the RNA type (for example `STRING`), `subtype` the RNA subtype. */
  props?: Readonly<Record<string, Readonly<{ type?: string; subtype?: string }>>>;
}>;

export type ClassifyRequest = Readonly<{
  /** The operator id, `module.name`. Anything else is refused. */
  op: unknown;
  /** The properties the caller passes. A missing value means none. */
  params?: unknown;
  /** The index entry; absent when no index was consulted (Main before the bridge answered). */
  index?: unknown;
}>;
