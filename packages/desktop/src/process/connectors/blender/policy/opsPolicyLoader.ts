/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Reads and validates `ops-policy.json` (design 5.3, task T5). Validation is strict and total: an unknown key, a bad
 * class, a malformed operator id, a duplicate, or an entry that contradicts the blocked list rejects the whole file.
 * A caller that gets `ok: false` must treat every operator as blocked (`classifyOperator(undefined, ...)` does).
 *
 * The Python mirror (`source/contract/ops_policy.py`) applies the same rules; `ops-policy-vectors.json` lists invalid
 * policies both must reject. The hash is the SHA-256 of the file bytes exactly as signed, so the approval can pin it.
 */

import { createHash } from 'node:crypto';
import type { PathAction } from './pathGate';
import {
  POLICY_CLASSES,
  type OpsPolicy,
  type ParamRule,
  type PolicyClass,
  type PolicyDecisionCode,
  type RuleCondition,
  type RuleScalar,
} from './opsPolicyTypes';

/** Largest policy file accepted. The shipped file is a few kilobytes. */
export const MAX_POLICY_BYTES = 1024 * 1024;
const MAX_ENTRIES = 4096;
const MAX_RULES = 256;

export const OP_ID_PATTERN = /^[a-z][a-z0-9_]{0,63}\.[a-z][a-z0-9_]{0,63}$/u;
export const PARAM_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/u;
const MODULE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/u;
const PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,63}\.[a-z0-9_]{0,64}$/u;
const SUFFIX_PATTERN = /^_[a-z0-9_]{1,32}$/u;
const RULE_ID_PATTERN = /^[a-z][a-z0-9-]{0,47}$/u;
const SUBTYPE_PATTERN = /^[A-Z][A-Z0-9_]{0,31}$/u;
const RNA_PATH_PATTERN = /^[A-Za-z_][A-Za-z0-9_.]{0,127}$/u;

const POLICY_ACTIONS: readonly PathAction[] = ['read', 'write', 'overwrite', 'link'];
const RULE_CODES: readonly PolicyDecisionCode[] = ['POLICY_BLOCKED', 'MODAL_NOT_SUPPORTED'];

const TOP_LEVEL_KEYS = new Set([
  'schema',
  'policy_version',
  'status',
  'blocked',
  'overrides',
  'namespaces',
  'raise_prefixes',
  'modal',
  'rna',
  'path_actions',
  'param_rules',
  'autorun_sensitive',
]);

/** Used when the file has no `rna` section or leaves one of its lists out: the safe default is the shipped list. */
export const DEFAULT_RNA = {
  path_subtypes: ['FILE_PATH', 'DIR_PATH', 'FILE_NAME'],
  path_param_names: ['filepath', 'directory', 'filename', 'files', 'path'],
  path_param_suffixes: ['_filepath', '_path', '_dir', '_directory', '_filename'],
  code_param_names: ['expression', 'script', 'code', 'command', 'python', 'python_code', 'source_code'],
  path_min_class: 'write-files',
} as const;

export type PolicyParseResult =
  | Readonly<{ ok: true; policy: OpsPolicy }>
  | Readonly<{ ok: false; errors: readonly string[] }>;

export type PolicyLoadResult =
  | Readonly<{ ok: true; policy: OpsPolicy; sha256: string }>
  | Readonly<{ ok: false; errors: readonly string[] }>;

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);

const isPolicyClass = (value: unknown): value is PolicyClass =>
  typeof value === 'string' && (POLICY_CLASSES as readonly string[]).includes(value);

const isAction = (value: unknown): value is PathAction =>
  typeof value === 'string' && (POLICY_ACTIONS as readonly string[]).includes(value);

const isScalar = (value: unknown): value is RuleScalar =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

/** SHA-256 of the signed bytes, lowercase hex. */
export const hashPolicyBytes = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/**
 * Validates a parsed policy document and builds the indexed form. Never throws; every problem becomes an error string
 * (at most 50 are kept).
 */
export const parseOpsPolicy = (raw: unknown): PolicyParseResult => {
  const errors: string[] = [];
  const fail = (message: string): void => {
    if (errors.length < 50) errors.push(message);
  };

  if (!isRecord(raw)) return { ok: false, errors: ['policy is not an object'] };
  for (const key of Object.keys(raw)) if (!TOP_LEVEL_KEYS.has(key)) fail(`unknown key: ${key}`);
  if (raw.schema !== 1) fail('schema must be 1');
  const version = raw.policy_version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > 1_000_000) {
    fail('policy_version must be a positive integer');
  }
  if (raw.status !== undefined && !isRecord(raw.status)) fail('status must be an object');

  const stringList = (value: unknown, pattern: RegExp, where: string): string[] => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_ENTRIES) {
      fail(`${where} must be a list of at most ${MAX_ENTRIES}`);
      return [];
    }
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of value) {
      if (typeof item !== 'string' || !pattern.test(item)) {
        fail(`${where} has an invalid entry`);
        continue;
      }
      if (seen.has(item)) fail(`${where} repeats ${item}`);
      seen.add(item);
      out.push(item);
    }
    return out;
  };

  const classMap = (value: unknown, keyPattern: RegExp, where: string): Map<string, PolicyClass> => {
    const out = new Map<string, PolicyClass>();
    if (value === undefined) return out;
    if (!isRecord(value) || Object.keys(value).length > MAX_ENTRIES) {
      fail(`${where} must be an object of at most ${MAX_ENTRIES} entries`);
      return out;
    }
    for (const [key, cls] of Object.entries(value)) {
      if (!keyPattern.test(key)) fail(`${where} has an invalid key`);
      else if (!isPolicyClass(cls)) fail(`${where}.${key} has an unknown class`);
      else out.set(key, cls);
    }
    return out;
  };

  const sectionKeys = (value: unknown, allowed: readonly string[], where: string): Raw => {
    if (value === undefined) return {};
    if (!isRecord(value)) {
      fail(`${where} must be an object`);
      return {};
    }
    for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${where} has unknown key ${key}`);
    return value;
  };

  const blockedSection = sectionKeys(raw.blocked, ['exact', 'prefix'], 'blocked');
  const blockedExact = stringList(blockedSection.exact, OP_ID_PATTERN, 'blocked.exact');
  const blockedPrefixes = stringList(blockedSection.prefix, PREFIX_PATTERN, 'blocked.prefix');

  const overrides = classMap(raw.overrides, OP_ID_PATTERN, 'overrides');
  const namespaces = classMap(raw.namespaces, MODULE_PATTERN, 'namespaces');
  const raiseMap = classMap(raw.raise_prefixes, PREFIX_PATTERN, 'raise_prefixes');

  // An override of something the blocked list already catches is dead text at best and a mistake at worst.
  for (const id of overrides.keys()) {
    if (blockedExact.includes(id) || blockedPrefixes.some((prefix) => id.startsWith(prefix))) {
      fail(`overrides.${id} is already blocked`);
    }
  }

  const modalSection = sectionKeys(raw.modal, ['exact', 'prefix'], 'modal');
  const modalExact = stringList(modalSection.exact, OP_ID_PATTERN, 'modal.exact');
  const modalPrefixes = stringList(modalSection.prefix, PREFIX_PATTERN, 'modal.prefix');

  const rnaSection = sectionKeys(
    raw.rna,
    ['path_subtypes', 'path_param_names', 'path_param_suffixes', 'code_param_names', 'path_min_class'],
    'rna'
  );
  const pathSubtypes =
    rnaSection.path_subtypes === undefined
      ? [...DEFAULT_RNA.path_subtypes]
      : stringList(rnaSection.path_subtypes, SUBTYPE_PATTERN, 'rna.path_subtypes');
  const pathParamNames =
    rnaSection.path_param_names === undefined
      ? [...DEFAULT_RNA.path_param_names]
      : stringList(rnaSection.path_param_names, PARAM_NAME_PATTERN, 'rna.path_param_names');
  const pathParamSuffixes =
    rnaSection.path_param_suffixes === undefined
      ? [...DEFAULT_RNA.path_param_suffixes]
      : stringList(rnaSection.path_param_suffixes, SUFFIX_PATTERN, 'rna.path_param_suffixes');
  const codeParamNames =
    rnaSection.code_param_names === undefined
      ? [...DEFAULT_RNA.code_param_names]
      : stringList(rnaSection.code_param_names, PARAM_NAME_PATTERN, 'rna.code_param_names');
  let pathMinClass: PolicyClass = DEFAULT_RNA.path_min_class;
  if (rnaSection.path_min_class !== undefined) {
    const candidate = rnaSection.path_min_class;
    // Below `write` a path would not even reach the consent gate, so the floor starts at `write`.
    if (!isPolicyClass(candidate) || candidate === 'read') fail('rna.path_min_class must be write or higher');
    else pathMinClass = candidate;
  }

  const pathSection = sectionKeys(raw.path_actions, ['default', 'exact', 'prefix'], 'path_actions');
  let pathActionDefault: PathAction = 'write';
  if (pathSection.default !== undefined) {
    if (isAction(pathSection.default)) pathActionDefault = pathSection.default;
    else fail('path_actions.default is not an action');
  }
  const actionMap = (value: unknown, keyPattern: RegExp, where: string): Map<string, PathAction> => {
    const out = new Map<string, PathAction>();
    if (value === undefined) return out;
    if (!isRecord(value) || Object.keys(value).length > MAX_ENTRIES) {
      fail(`${where} must be an object of at most ${MAX_ENTRIES} entries`);
      return out;
    }
    for (const [key, action] of Object.entries(value)) {
      if (!keyPattern.test(key)) fail(`${where} has an invalid key`);
      else if (!isAction(action)) fail(`${where}.${key} is not an action`);
      else out.set(key, action);
    }
    return out;
  };
  const pathActionsExact = actionMap(pathSection.exact, OP_ID_PATTERN, 'path_actions.exact');
  const pathActionsPrefix = actionMap(pathSection.prefix, PREFIX_PATTERN, 'path_actions.prefix');

  const autorunSensitive = stringList(raw.autorun_sensitive, OP_ID_PATTERN, 'autorun_sensitive');

  const parseCondition = (value: unknown, where: string): RuleCondition | undefined => {
    if (!isRecord(value) || Object.keys(value).length !== 1) {
      fail(`${where}.when must have exactly one condition`);
      return undefined;
    }
    const [key] = Object.keys(value);
    const operand = value[key];
    if (key === 'equals' && isScalar(operand)) return { kind: 'equals', value: operand };
    if (
      key === 'in' &&
      Array.isArray(operand) &&
      operand.length >= 1 &&
      operand.length <= 32 &&
      operand.every(isScalar)
    ) {
      return { kind: 'in', values: operand as RuleScalar[] };
    }
    if (key === 'not_falsy' && operand === true) return { kind: 'not_falsy' };
    if (key === 'missing' && operand === true) return { kind: 'missing' };
    fail(`${where}.when is not a valid condition`);
    return undefined;
  };

  const paramRules: ParamRule[] = [];
  if (raw.param_rules !== undefined) {
    if (!Array.isArray(raw.param_rules) || raw.param_rules.length > MAX_RULES) {
      fail(`param_rules must be a list of at most ${MAX_RULES}`);
    } else {
      const ids = new Set<string>();
      raw.param_rules.forEach((entry: unknown, index: number) => {
        const where = `param_rules[${index}]`;
        if (!isRecord(entry)) {
          fail(`${where} must be an object`);
          return;
        }
        for (const key of Object.keys(entry)) {
          if (
            !['id', 'ops', 'prefixes', 'param', 'when', 'raise_to', 'code', 'implicit_paths', 'reason'].includes(key)
          ) {
            fail(`${where} has unknown key ${key}`);
          }
        }
        const id = entry.id;
        if (typeof id !== 'string' || !RULE_ID_PATTERN.test(id)) fail(`${where}.id is invalid`);
        else if (ids.has(id)) fail(`${where}.id repeats ${id}`);
        else ids.add(id);
        const ops = stringList(entry.ops, OP_ID_PATTERN, `${where}.ops`);
        const prefixes = stringList(entry.prefixes, PREFIX_PATTERN, `${where}.prefixes`);
        if (ops.length === 0 && prefixes.length === 0) fail(`${where} names no operator`);
        if (typeof entry.param !== 'string' || !PARAM_NAME_PATTERN.test(entry.param)) fail(`${where}.param is invalid`);
        const when = parseCondition(entry.when, where);
        const raiseTo = entry.raise_to;
        if (!isPolicyClass(raiseTo)) fail(`${where}.raise_to is not a class`);
        let code: PolicyDecisionCode | null = null;
        if (entry.code !== undefined) {
          if (raiseTo !== 'blocked') fail(`${where}.code needs raise_to blocked`);
          else if (typeof entry.code === 'string' && (RULE_CODES as readonly string[]).includes(entry.code)) {
            code = entry.code as PolicyDecisionCode;
          } else fail(`${where}.code is not allowed`);
        }
        const implicitPaths = stringList(entry.implicit_paths, RNA_PATH_PATTERN, `${where}.implicit_paths`);
        if (typeof entry.reason !== 'string' || entry.reason.length === 0 || entry.reason.length > 200) {
          fail(`${where}.reason must be 1 to 200 characters`);
        }
        if (typeof id === 'string' && when !== undefined && isPolicyClass(raiseTo) && typeof entry.param === 'string') {
          paramRules.push({
            id,
            ops: new Set(ops),
            prefixes: [...prefixes].sort(),
            param: entry.param,
            when,
            raiseTo,
            code,
            implicitPaths,
            reason: typeof entry.reason === 'string' ? entry.reason : '',
          });
        }
      });
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const byLengthThenName = (left: readonly [string, unknown], right: readonly [string, unknown]): number =>
    right[0].length - left[0].length || (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0);
  const byName = (left: readonly [string, unknown], right: readonly [string, unknown]): number =>
    left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0;

  const policy: OpsPolicy = {
    policyVersion: version as number,
    blockedExact: new Set(blockedExact),
    blockedPrefixes: [...blockedPrefixes].sort(),
    overrides,
    namespaces,
    raisePrefixes: [...raiseMap.entries()].sort(byName),
    modalExact: new Set(modalExact),
    modalPrefixes: [...modalPrefixes].sort(),
    pathSubtypes: new Set(pathSubtypes),
    pathParamNames: new Set(pathParamNames),
    pathParamSuffixes,
    codeParamNames: new Set(codeParamNames),
    pathMinClass,
    pathActionDefault,
    pathActionsExact,
    pathActionsPrefix: [...pathActionsPrefix.entries()].sort(byLengthThenName),
    paramRules,
    autorunSensitive: new Set(autorunSensitive),
  };
  return { ok: true, policy };
};

/**
 * Decodes (strict UTF-8, no byte order mark), parses and validates the signed file, and returns its SHA-256. The caller
 * compares the hash with the one pinned in the approval before trusting the policy.
 */
export const loadOpsPolicy = (input: string | Uint8Array): PolicyLoadResult => {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  if (bytes.length === 0 || bytes.length > MAX_POLICY_BYTES)
    return { ok: false, errors: ['policy size is not accepted'] };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { ok: false, errors: ['policy is not valid UTF-8'] };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['policy is not valid JSON'] };
  }
  const parsed = parseOpsPolicy(json);
  if (parsed.ok === false) return { ok: false, errors: parsed.errors };
  return { ok: true, policy: parsed.policy, sha256: hashPolicyBytes(bytes) };
};
