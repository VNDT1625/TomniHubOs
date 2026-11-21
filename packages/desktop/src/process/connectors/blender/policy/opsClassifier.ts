/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Operator classification (design 5.3, task T5). One pure function turns `(policy, operator id, parameters, index entry)`
 * into a decision. The gate (T8) and the add-on call it independently; the Python mirror
 * `source/contract/ops_policy.py` must give the same answer for every case in `ops-policy-vectors.json`.
 *
 * Order, stopping at the first refusal:
 *   1. malformed id or parameters -> blocked
 *   2. the index says the operator does not exist -> `OP_NOT_FOUND`
 *   3. blocked list (exact, then prefix) -> blocked
 *   4. exact override, else the module's namespace, else blocked `POLICY_UNCLASSIFIED` (fail closed)
 *   5. raising steps, each only raising: raise prefixes, RNA code hints (blocked), path-typed properties (at least the
 *      path floor), parameter rules, then modal operators (blocked)
 * A class is never lowered after step 4, and a missing or unreadable policy blocks everything.
 */

import {
  POLICY_CLASS_RANK,
  POLICY_CONNECTOR_CLASS,
  type ClassifyRequest,
  type DecisionPathParam,
  type DecisionSource,
  type OperatorDecision,
  type OperatorIndexEntry,
  type OpsPolicy,
  type ParamRule,
  type PolicyClass,
  type PolicyDecisionCode,
  type RuleScalar,
} from './opsPolicyTypes';
import { OP_ID_PATTERN, PARAM_NAME_PATTERN } from './opsPolicyLoader';
import type { PathAction } from './pathGate';

const MAX_PARAMS = 256;
const MAX_INDEX_PROPS = 512;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const blockedDecision = (
  source: DecisionSource,
  code: PolicyDecisionCode,
  reason: string,
  autorunSensitive = false
): OperatorDecision => ({
  policyClass: 'blocked',
  source,
  code,
  reason,
  connectorClass: POLICY_CONNECTOR_CLASS.blocked,
  pathParams: [],
  implicitPaths: [],
  escalations: [],
  autorunSensitive,
});

type IndexRead = { ok: true; entry: OperatorIndexEntry | undefined } | { ok: false };

/** Validates the optional index entry. A malformed entry blocks: an index we cannot read proves nothing. */
const readIndex = (value: unknown): IndexRead => {
  if (value === undefined) return { ok: true, entry: undefined };
  if (!isRecord(value) || typeof value.found !== 'boolean') return { ok: false };
  for (const key of Object.keys(value)) if (!['found', 'modal', 'has_exec', 'props'].includes(key)) return { ok: false };
  if (value.modal !== undefined && typeof value.modal !== 'boolean') return { ok: false };
  if (value.has_exec !== undefined && typeof value.has_exec !== 'boolean') return { ok: false };
  let props: Record<string, { type?: string; subtype?: string }> | undefined;
  if (value.props !== undefined) {
    if (!isRecord(value.props) || Object.keys(value.props).length > MAX_INDEX_PROPS) return { ok: false };
    props = {};
    for (const [name, info] of Object.entries(value.props)) {
      if (!PARAM_NAME_PATTERN.test(name) || !isRecord(info)) return { ok: false };
      for (const key of Object.keys(info)) if (key !== 'type' && key !== 'subtype') return { ok: false };
      if (info.type !== undefined && typeof info.type !== 'string') return { ok: false };
      if (info.subtype !== undefined && typeof info.subtype !== 'string') return { ok: false };
      props[name] = { type: info.type as string | undefined, subtype: info.subtype as string | undefined };
    }
  }
  return {
    ok: true,
    entry: {
      found: value.found,
      modal: value.modal as boolean | undefined,
      has_exec: value.has_exec as boolean | undefined,
      props,
    },
  };
};

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Booleans only equal booleans; numbers equal numbers by value; strings equal strings. No coercion. */
const scalarEquals = (actual: unknown, wanted: RuleScalar): boolean => {
  if (typeof wanted === 'boolean') return actual === wanted;
  if (typeof wanted === 'string') return typeof actual === 'string' && actual === wanted;
  return isNumber(actual) && actual === wanted;
};

/** False, 0, null, the empty string and the empty list are "off"; everything else is "on". */
const isFalsy = (value: unknown): boolean =>
  value === false ||
  value === null ||
  value === '' ||
  (isNumber(value) && value === 0) ||
  (Array.isArray(value) && value.length === 0);

const hasParam = (params: Record<string, unknown>, name: string): boolean =>
  Object.prototype.hasOwnProperty.call(params, name);

const ruleMatchesOperator = (rule: ParamRule, op: string): boolean =>
  rule.ops.has(op) || rule.prefixes.some((prefix) => op.startsWith(prefix));

const ruleFires = (rule: ParamRule, params: Record<string, unknown>): boolean => {
  const present = hasParam(params, rule.param);
  const value = present ? params[rule.param] : undefined;
  switch (rule.when.kind) {
    case 'missing':
      return !present;
    case 'not_falsy':
      return present && !isFalsy(value);
    case 'equals':
      return present && scalarEquals(value, rule.when.value);
    case 'in': {
      const { values } = rule.when;
      return present && values.some((candidate) => scalarEquals(value, candidate));
    }
  }
};

const nameLooksLikePath = (policy: OpsPolicy, name: string): boolean =>
  policy.pathParamNames.has(name) || policy.pathParamSuffixes.some((suffix) => name.endsWith(suffix));

const actionFor = (policy: OpsPolicy, op: string): PathAction => {
  const exact = policy.pathActionsExact.get(op);
  if (exact !== undefined) return exact;
  for (const [prefix, action] of policy.pathActionsPrefix) if (op.startsWith(prefix)) return action;
  return policy.pathActionDefault;
};

/**
 * Classifies one operator call. `policy` is the validated policy, or `undefined` when it could not be loaded, in which
 * case everything is blocked. Never throws.
 */
export const classifyOperator = (policy: OpsPolicy | undefined, request: ClassifyRequest): OperatorDecision => {
  if (policy === undefined) {
    return blockedDecision('policy-unavailable', 'POLICY_BLOCKED', 'the operator policy is not loaded');
  }
  const { op } = request;
  if (typeof op !== 'string' || !OP_ID_PATTERN.test(op)) {
    return blockedDecision('invalid-id', 'POLICY_BLOCKED', 'the operator id is not module.name in lowercase');
  }
  const rawParams = request.params === undefined || request.params === null ? {} : request.params;
  if (!isRecord(rawParams) || Object.keys(rawParams).length > MAX_PARAMS) {
    return blockedDecision('invalid-params', 'POLICY_BLOCKED', 'the parameters are not an object');
  }
  const params = rawParams;
  const names = Object.keys(params).sort();
  if (names.some((name) => !PARAM_NAME_PATTERN.test(name))) {
    return blockedDecision('invalid-params', 'POLICY_BLOCKED', 'a parameter name is not lowercase snake_case');
  }
  const read = readIndex(request.index);
  if (read.ok === false) return blockedDecision('invalid-index', 'POLICY_BLOCKED', 'the operator index entry is malformed');
  const index = read.entry;
  const autorunSensitive = policy.autorunSensitive.has(op);

  if (index !== undefined && !index.found) {
    return blockedDecision('not-found', 'OP_NOT_FOUND', 'this Blender has no such operator', autorunSensitive);
  }
  if (policy.blockedExact.has(op)) {
    return blockedDecision('blocked-exact', 'POLICY_BLOCKED', 'the operator is on the blocked list', autorunSensitive);
  }
  if (policy.blockedPrefixes.some((prefix) => op.startsWith(prefix))) {
    return blockedDecision('blocked-prefix', 'POLICY_BLOCKED', 'the operator is in a blocked group', autorunSensitive);
  }

  let policyClass: PolicyClass;
  let source: DecisionSource;
  let reason: string;
  const override = policy.overrides.get(op);
  if (override !== undefined) {
    policyClass = override;
    source = 'override';
    reason = 'class set for this operator';
  } else {
    const namespace = policy.namespaces.get(op.slice(0, op.indexOf('.')));
    if (namespace === undefined) {
      return blockedDecision('unclassified', 'POLICY_UNCLASSIFIED', 'the operator is not classified', autorunSensitive);
    }
    policyClass = namespace;
    source = 'namespace';
    reason = 'class of the operator module';
  }
  let code: PolicyDecisionCode | null = null;
  const escalations: string[] = [];
  const implicitPaths: string[] = [];

  const raise = (to: PolicyClass, step: DecisionSource, label: string, why: string, withCode?: PolicyDecisionCode): void => {
    if (POLICY_CLASS_RANK[to] <= POLICY_CLASS_RANK[policyClass]) return;
    policyClass = to;
    source = step;
    reason = why;
    escalations.push(label);
    code = to === 'blocked' ? (withCode ?? 'POLICY_BLOCKED') : null;
  };

  for (const [prefix, to] of policy.raisePrefixes) {
    if (op.startsWith(prefix)) raise(to, 'raise-prefix', `raise-prefix:${prefix}`, 'the operator is in a raised group');
  }

  const props = index?.props;
  const hintedCode = names.some((name) => policy.codeParamNames.has(name));
  const indexedCode =
    props !== undefined &&
    Object.entries(props).some(([name, info]) => info.type === 'STRING' && policy.codeParamNames.has(name));
  if (hintedCode || indexedCode) {
    raise('blocked', 'rna-code', 'rna-code', 'a parameter looks like code to run');
  }

  const pathParams: DecisionPathParam[] = [];
  const action = actionFor(policy, op);
  for (const name of names) {
    const subtype = props?.[name]?.subtype;
    if (nameLooksLikePath(policy, name) || (subtype !== undefined && policy.pathSubtypes.has(subtype))) {
      pathParams.push({ name, action });
    }
  }
  const indexHasPathProp =
    props !== undefined && Object.values(props).some((info) => info.subtype !== undefined && policy.pathSubtypes.has(info.subtype));
  if (pathParams.length > 0 || indexHasPathProp) {
    raise(policy.pathMinClass, 'rna-path', 'rna-path', 'the operator takes a file path');
  }

  for (const rule of policy.paramRules) {
    if (!ruleMatchesOperator(rule, op) || !ruleFires(rule, params)) continue;
    for (const implicit of rule.implicitPaths) if (!implicitPaths.includes(implicit)) implicitPaths.push(implicit);
    raise(rule.raiseTo, 'param-rule', `param-rule:${rule.id}`, rule.reason, rule.code ?? undefined);
  }

  const staticModal = policy.modalExact.has(op) || policy.modalPrefixes.some((prefix) => op.startsWith(prefix));
  const indexModal = index?.modal === true && index.has_exec !== true;
  if (staticModal || indexModal) {
    raise('blocked', 'modal', 'modal', 'the operator is modal and has no instant form', 'MODAL_NOT_SUPPORTED');
  }

  if (policyClass === 'blocked') {
    return {
      policyClass,
      source,
      code: code ?? 'POLICY_BLOCKED',
      reason,
      connectorClass: POLICY_CONNECTOR_CLASS.blocked,
      pathParams: [],
      implicitPaths: [],
      escalations,
      autorunSensitive,
    };
  }
  return {
    policyClass,
    source,
    code: null,
    reason,
    connectorClass: POLICY_CONNECTOR_CLASS[policyClass],
    pathParams,
    implicitPaths,
    escalations,
    autorunSensitive,
  };
};
