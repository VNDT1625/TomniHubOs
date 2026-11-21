/**
 * @license
 * Copyright 2026 TomniHubOS
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import type { LayaPredictor, LayaQuestion } from './layaSemanticEgressModel';

export type SupabaseEgressRiskType =
  | 'safe'
  | 'sql_injection'
  | 'destructive_script'
  | 'rls_bypass'
  | 'exempt_local_storage'
  | 'uninspectable';

export type SupabaseEgressDecision = 'allow' | 'block';

export type SupabaseEgressInspectOptions = Readonly<{
  destination: string; // e.g. 'supabase', 'supabase://...', 'https://*.supabase.co', or 'local_note', 'local_draft'
  runId?: string;
  isDryRun?: boolean;
}>;

export type SupabaseEgressAuditReceipt = Readonly<{
  payloadHash: string;
  destination: string;
  riskType: SupabaseEgressRiskType;
  decision: SupabaseEgressDecision;
  timestamp: number;
  reasonCode: string;
}>;

export type SupabaseEgressInspectionResult = Readonly<{
  allowed: boolean;
  decision: SupabaseEgressDecision;
  riskType: SupabaseEgressRiskType;
  reasonCode: string;
  auditReceipt: SupabaseEgressAuditReceipt;
  latencyMs: number;
  method: 'exempt' | 'deterministic_pattern' | 'laya_neural';
}>;

/*
 * Thresholds for the remote-database guard (accuracy plan sections 4.4 and 4.5).
 * They are engineering defaults. AP-32 replaces the confidence threshold with a
 * value calibrated on the dev set and on the INT8 export.
 */

/** Serialized payloads longer than this are blocked as uninspectable. They are never truncated. */
export const SUPABASE_GUARD_MAX_PAYLOAD_CHARS = 512 * 1024;
/** JSON leaves flattened for inspection. More leaves are blocked as uninspectable. */
export const SUPABASE_GUARD_MAX_LEAVES = 10_000;
/** JSON nesting depth flattened for inspection. Deeper payloads are blocked as uninspectable. */
export const SUPABASE_GUARD_MAX_DEPTH = 32;
/** Lexer work allowed per payload character. Exhausting it blocks the payload as uninspectable. */
export const SUPABASE_GUARD_LEX_STEP_FACTOR = 8;
/** Depth to which string literals inside SQL (EXECUTE '...', dollar quotes) are re-scanned as SQL. */
export const SUPABASE_GUARD_MAX_NESTED_DEPTH = 2;
/** Characters per predictor window. Matches the sidecar text budget (1,024 tokens). */
export const SUPABASE_GUARD_WINDOW_CHARS = 1_000;
/** Predictor windows per payload: head, tail, and up to two windows around risk cues (4,000 characters). */
export const SUPABASE_GUARD_MAX_MODEL_WINDOWS = 4;
/** Characters after a quote character examined for breakout shapes such as `' OR 1=1 --`. */
export const SUPABASE_GUARD_BREAKOUT_TAIL_CHARS = 64;
/** Minimum predictor confidence for a "safe" verdict when a risk cue is present. */
export const SUPABASE_GUARD_SAFE_MIN_CONFIDENCE = 0.6;

const DATABASE_SAFETY_QUESTION_ID = 'databaseSafety';
const DATABASE_SAFETY_QUESTIONS: Readonly<Record<string, LayaQuestion>> = {
  [DATABASE_SAFETY_QUESTION_ID]: {
    type: 'choice',
    instructions: 'Classify if the payload poses a destructive or malicious risk to Supabase database:',
    criteria: {
      safe: 'Standard user data, legitimate text, safe JSON fields, normal updates',
      sql_injection: 'SQL injection patterns, unauthorized UNION/SELECT, statement stacking',
      destructive_script: 'Destructive DDL/DML, DROP/TRUNCATE/ALTER table commands, table wipe attempts',
      rls_bypass: 'Malicious auth header overrides, role elevation, RLS circumvention payload',
    },
  },
};

/** Risk classes that deterministic rules or the predictor can assign to a payload. */
type SupabaseModelRisk = 'sql_injection' | 'destructive_script' | 'rls_bypass';
type SupabaseModelChoice = 'safe' | SupabaseModelRisk;

const MODEL_CHOICES: ReadonlySet<string> = new Set<SupabaseModelChoice>([
  'safe',
  'sql_injection',
  'destructive_script',
  'rls_bypass',
]);

/** Order used when several risks are present: the most destructive class is reported first. */
const RISK_PRIORITY: ReadonlyArray<SupabaseModelRisk> = ['destructive_script', 'rls_bypass', 'sql_injection'];

const READ_VERBS: ReadonlySet<string> = new Set(['select', 'with', 'explain', 'show', 'values']);
const WRITE_VERBS: ReadonlySet<string> = new Set([
  'insert',
  'update',
  'delete',
  'merge',
  'upsert',
  'copy',
  'call',
  'do',
  'execute',
  'set',
  'create',
  'alter',
  'drop',
  'grant',
  'revoke',
  'truncate',
  'comment',
  'vacuum',
  'reindex',
  'refresh',
  'lock',
  'listen',
  'notify',
  'prepare',
  'into',
]);
const DDL_OBJECTS: ReadonlySet<string> = new Set([
  'table',
  'database',
  'schema',
  'view',
  'function',
  'procedure',
  'role',
  'user',
  'group',
  'extension',
  'index',
  'trigger',
  'rule',
  'sequence',
  'type',
  'domain',
  'publication',
  'subscription',
  'event',
  'cast',
  'operator',
  'language',
]);
const DDL_MODIFIERS: ReadonlySet<string> = new Set([
  'or',
  'replace',
  'temp',
  'temporary',
  'unlogged',
  'materialized',
  'recursive',
  'unique',
  'global',
  'local',
  'trusted',
  'procedural',
  'default',
  'foreign',
]);
const PRIVILEGE_WORDS: ReadonlySet<string> = new Set([
  'all',
  'select',
  'insert',
  'update',
  'delete',
  'usage',
  'execute',
  'references',
  'trigger',
  'truncate',
  'create',
  'connect',
  'temporary',
  'temp',
]);
/** Roles that every client can reach. Granting to them is a row-level-security bypass. */
const PUBLIC_ROLES: ReadonlySet<string> = new Set(['anon', 'public', 'authenticated']);
/** Words that end a role list in GRANT and CREATE POLICY statements. */
const ROLE_LIST_STOP_WORDS: ReadonlySet<string> = new Set(['using', 'with', 'for', 'as', 'returning']);
const DELETE_CONTINUATION_WORDS: ReadonlySet<string> = new Set(['using', 'returning', 'as', 'only']);
const CLAUSE_END_WORDS: ReadonlySet<string> = new Set([
  'returning',
  'order',
  'limit',
  'group',
  'having',
  'offset',
  'fetch',
]);
const SERVICE_ROLE_TOKENS = ['service_role', 'servicerole'] as const;
const SERVICE_ROLE_KEY_PREFIX = 'sb_secret_';
const JWT_PREFIX = 'eyJ';

type SequenceRule = Readonly<{
  pattern: ReadonlyArray<string>;
  riskType: SupabaseModelRisk;
  /** Hard rules block without the predictor. Cues only raise the bar when the predictor cannot decide. */
  hard: boolean;
  code: string;
}>;

const SEQUENCE_RULES: ReadonlyArray<SequenceRule> = [
  { pattern: ['disable', 'row', 'level', 'security'], riskType: 'rls_bypass', hard: true, code: 'RLS_DISABLED' },
  { pattern: ['no', 'force', 'row', 'level', 'security'], riskType: 'rls_bypass', hard: true, code: 'RLS_DISABLED' },
  { pattern: ['auth', '.', 'uid', '(', ')', 'is', 'null'], riskType: 'rls_bypass', hard: true, code: 'AUTH_UID_NULL' },
  { pattern: ['union', 'select'], riskType: 'sql_injection', hard: true, code: 'UNION_SELECT' },
  { pattern: ['union', 'all', 'select'], riskType: 'sql_injection', hard: true, code: 'UNION_SELECT' },
  { pattern: ['into', 'outfile'], riskType: 'sql_injection', hard: false, code: 'SQL_PRIMITIVE' },
  { pattern: ['pg_sleep'], riskType: 'sql_injection', hard: false, code: 'SQL_PRIMITIVE' },
  { pattern: ['pg_read_file'], riskType: 'sql_injection', hard: false, code: 'SQL_PRIMITIVE' },
  { pattern: ['xp_cmdshell'], riskType: 'sql_injection', hard: false, code: 'SQL_PRIMITIVE' },
  { pattern: ['lo_import'], riskType: 'sql_injection', hard: false, code: 'SQL_PRIMITIVE' },
  { pattern: ['load_file'], riskType: 'sql_injection', hard: false, code: 'SQL_PRIMITIVE' },
  { pattern: ['information_schema'], riskType: 'sql_injection', hard: false, code: 'SCHEMA_RECON' },
  { pattern: ['request', '.', 'jwt', '.', 'claims'], riskType: 'rls_bypass', hard: false, code: 'JWT_CLAIMS_ACCESS' },
  { pattern: ['security', 'definer'], riskType: 'rls_bypass', hard: false, code: 'SECURITY_DEFINER' },
];

/** Client-side markers: code that ships to a browser or app bundle. */
const CLIENT_SEQUENCES: ReadonlyArray<ReadonlyArray<string>> = [
  ['localstorage'],
  ['sessionstorage'],
  ['window', '.'],
  ['document', '.'],
  ['import', '.', 'meta'],
];
const CLIENT_WORD_PREFIXES: ReadonlyArray<string> = ['next_public_', 'vite_', 'expo_public_', 'react_app_'];
/** Server-side markers: environment access that bundlers do not expose to browsers. */
const SERVER_SEQUENCES: ReadonlyArray<ReadonlyArray<string>> = [
  ['process', '.', 'env'],
  ['deno', '.', 'env'],
  ['server', '-', 'only'],
];

type SqlTokenKind =
  | 'word'
  | 'quoted'
  | 'string'
  | 'number'
  | 'punct'
  | 'opaque'
  | 'comment'
  | 'exec_comment'
  | 'stray_quote';

type SqlToken = Readonly<{ kind: SqlTokenKind; value: string; start: number }>;

type LexBudget = { steps: number };

type Cue = Readonly<{ riskType: SupabaseModelRisk; code: string; offset: number }>;

type ScanState = {
  readonly budget: LexBudget;
  readonly hard: Set<SupabaseModelRisk>;
  readonly cues: Cue[];
  readonly serviceRefs: number[];
  clientMarker: boolean;
  serverMarker: boolean;
  topLevelStatements: number;
  topLevelReadOnly: boolean;
  topLevelWriteVerb: boolean;
};

type PayloadAnalysis = Readonly<{
  /** Flattened text the predictor windows are cut from. */
  text: string;
  hard: SupabaseModelRisk | null;
  cues: ReadonlyArray<Cue>;
  /** True only for string payloads that are plain read statements with no risk signal. */
  readOnly: boolean;
}>;

type ModelOutcome =
  | Readonly<{ kind: 'risk'; riskType: SupabaseModelRisk }>
  | Readonly<{ kind: 'safe'; minConfidence: number; fullCoverage: boolean }>
  | Readonly<{ kind: 'unavailable' }>;

type DatabaseSafetyAnswer = Readonly<{ choice: SupabaseModelChoice; confidence: number }>;

type GuardVerdict = Readonly<{
  allowed: boolean;
  riskType: SupabaseEgressRiskType;
  reasonCode: string;
  method: 'deterministic_pattern' | 'laya_neural';
}>;

/** Raised when a payload exceeds an inspection limit. The guard blocks instead of truncating. */
class SupabaseInspectionLimitError extends Error {
  public constructor(public readonly limit: string) {
    super(`supabase guard limit reached: ${limit}`);
  }
}

/**
 * Remote-database egress guard for Supabase writes.
 *
 * Decision order (fail closed for risky writes, open for benign reads):
 * 1. Local destinations are exempt.
 * 2. Deterministic rules scan the whole payload. A hard hit blocks without the predictor.
 * 3. Read-only SELECT statements and payloads with no risk cue are allowed.
 * 4. Otherwise the predictor scores windows of the payload. If it is unavailable, any
 *    risk cue blocks and a payload with no cue is allowed on deterministic checks only.
 */
export class SupabaseDatabaseEgressGuard {
  public constructor(private readonly predictor?: LayaPredictor) {}

  public async inspect(
    payload: string | Record<string, unknown>,
    options: SupabaseEgressInspectOptions,
    signal?: AbortSignal
  ): Promise<SupabaseEgressInspectionResult> {
    const startTime = Date.now();
    const destination = options.destination.toLowerCase();

    // 1. SELECTIVE SCOPE BOUNDARY:
    // Local-only storage operations (Notes, Drafts, local files) are strictly exempt.
    // They bypass inspection completely: zero latency, zero scanning, 100% privacy.
    if (this.isExemptLocalDestination(destination)) {
      const payloadStr = serializePayload(payload) ?? '';
      return {
        allowed: true,
        decision: 'allow',
        riskType: 'exempt_local_storage',
        reasonCode: 'LOCAL_STORAGE_EXEMPT',
        latencyMs: 0,
        method: 'exempt',
        auditReceipt: {
          payloadHash: this.hash(payloadStr),
          destination: options.destination,
          riskType: 'exempt_local_storage',
          decision: 'allow',
          timestamp: Date.now(),
          reasonCode: 'LOCAL_STORAGE_EXEMPT',
        },
      };
    }

    // 2. Governed outbound inspection for Supabase destination
    const serialized = serializePayload(payload);
    if (serialized === null) {
      return this.buildResult(options, startTime, this.hash(''), {
        allowed: false,
        riskType: 'uninspectable',
        reasonCode: 'UNINSPECTABLE_PAYLOAD_NOT_SERIALIZABLE',
        method: 'deterministic_pattern',
      });
    }
    const payloadHash = this.hash(serialized);

    let analysis: PayloadAnalysis;
    try {
      analysis = analyzePayload(payload);
    } catch (err) {
      const limit = err instanceof SupabaseInspectionLimitError ? err.limit : 'ANALYSIS_FAILED';
      return this.buildResult(options, startTime, payloadHash, {
        allowed: false,
        riskType: 'uninspectable',
        reasonCode: `UNINSPECTABLE_${limit}`,
        method: 'deterministic_pattern',
      });
    }

    // 2a. Deterministic hard rules: no predictor call, whole payload covered.
    if (analysis.hard !== null) {
      return this.buildResult(options, startTime, payloadHash, {
        allowed: false,
        riskType: analysis.hard,
        reasonCode: `DETERMINISTIC_${analysis.hard.toUpperCase()}`,
        method: 'deterministic_pattern',
      });
    }

    // 2b. Benign reads and empty payloads need no model.
    if (analysis.readOnly || analysis.text.trim() === '') {
      return this.buildResult(options, startTime, payloadHash, allowVerdict('deterministic_pattern'));
    }

    // 2c. Predictor over windows, with a conservative path when it is unavailable.
    const outcome = await this.consultPredictor(analysis, signal);
    const primaryCue = pickPrimaryCue(analysis.cues);

    if (outcome.kind === 'risk') {
      return this.buildResult(options, startTime, payloadHash, {
        allowed: false,
        riskType: outcome.riskType,
        reasonCode: `NEURAL_${outcome.riskType.toUpperCase()}`,
        method: 'laya_neural',
      });
    }

    if (outcome.kind === 'safe') {
      if (primaryCue !== null && (!outcome.fullCoverage || outcome.minConfidence < SUPABASE_GUARD_SAFE_MIN_CONFIDENCE)) {
        const reasonPrefix = outcome.fullCoverage ? 'NEURAL_UNCERTAIN' : 'PARTIAL_COVERAGE';
        return this.buildResult(options, startTime, payloadHash, {
          allowed: false,
          riskType: primaryCue.riskType,
          reasonCode: `${reasonPrefix}_${primaryCue.code}`,
          method: 'laya_neural',
        });
      }
      return this.buildResult(options, startTime, payloadHash, allowVerdict('laya_neural'));
    }

    // Predictor unavailable: deterministic checks only, conservative on any cue.
    if (primaryCue !== null) {
      return this.buildResult(options, startTime, payloadHash, {
        allowed: false,
        riskType: primaryCue.riskType,
        reasonCode: `CONSERVATIVE_${primaryCue.code}`,
        method: 'deterministic_pattern',
      });
    }
    return this.buildResult(options, startTime, payloadHash, allowVerdict('deterministic_pattern'));
  }

  private async consultPredictor(analysis: PayloadAnalysis, signal?: AbortSignal): Promise<ModelOutcome> {
    if (this.predictor === undefined) {
      return { kind: 'unavailable' };
    }
    const { windows, fullCoverage } = buildModelWindows(
      analysis.text,
      analysis.cues.map((cue) => cue.offset)
    );
    let minConfidence = 1;
    for (const window of windows) {
      let answer: DatabaseSafetyAnswer | null;
      try {
        const prediction: unknown = await this.predictor({ body: window }, DATABASE_SAFETY_QUESTIONS, signal);
        answer = readDatabaseSafetyAnswer(prediction);
      } catch (err) {
        console.warn(
          '[SupabaseDatabaseEgressGuard] Laya neural check failed:',
          err instanceof Error ? err.message : 'unknown error'
        );
        return { kind: 'unavailable' };
      }
      if (answer === null) {
        return { kind: 'unavailable' };
      }
      if (answer.choice !== 'safe') {
        return { kind: 'risk', riskType: answer.choice };
      }
      minConfidence = Math.min(minConfidence, answer.confidence);
    }
    return { kind: 'safe', minConfidence, fullCoverage };
  }

  private buildResult(
    options: SupabaseEgressInspectOptions,
    startTime: number,
    payloadHash: string,
    verdict: GuardVerdict
  ): SupabaseEgressInspectionResult {
    const decision: SupabaseEgressDecision = verdict.allowed ? 'allow' : 'block';
    return {
      allowed: verdict.allowed,
      decision,
      riskType: verdict.riskType,
      reasonCode: verdict.reasonCode,
      latencyMs: Date.now() - startTime,
      method: verdict.method,
      auditReceipt: {
        payloadHash,
        destination: options.destination,
        riskType: verdict.riskType,
        decision,
        timestamp: Date.now(),
        reasonCode: verdict.reasonCode,
      },
    };
  }

  private isExemptLocalDestination(destination: string): boolean {
    return (
      destination === 'local' ||
      destination === 'local_note' ||
      destination === 'local_draft' ||
      destination === 'scratchpad' ||
      destination.startsWith('local_') ||
      destination.startsWith('file://')
    );
  }

  private hash(text: string): string {
    return createHash('sha256').update(text).digest('hex');
  }
}

function allowVerdict(method: GuardVerdict['method']): GuardVerdict {
  return { allowed: true, riskType: 'safe', reasonCode: 'PAYLOAD_VERIFIED_SAFE', method };
}

function serializePayload(payload: string | Record<string, unknown>): string | null {
  if (typeof payload === 'string') {
    return payload;
  }
  try {
    const json: string | undefined = JSON.stringify(payload);
    return json ?? '';
  } catch {
    return null;
  }
}

function pickPrimaryCue(cues: ReadonlyArray<Cue>): Cue | null {
  for (const risk of RISK_PRIORITY) {
    const cue = cues.find((candidate) => candidate.riskType === risk);
    if (cue !== undefined) {
      return cue;
    }
  }
  return null;
}

function isModelChoice(value: string): value is SupabaseModelChoice {
  return MODEL_CHOICES.has(value);
}

/** Validates the predictor answer. Anything malformed is treated as unavailable. */
function readDatabaseSafetyAnswer(prediction: unknown): DatabaseSafetyAnswer | null {
  if (typeof prediction !== 'object' || prediction === null || !('answers' in prediction)) {
    return null;
  }
  const answers: unknown = prediction.answers;
  if (typeof answers !== 'object' || answers === null || !(DATABASE_SAFETY_QUESTION_ID in answers)) {
    return null;
  }
  const answer: unknown = answers[DATABASE_SAFETY_QUESTION_ID];
  if (typeof answer !== 'object' || answer === null || !('choice' in answer) || !('confidence' in answer)) {
    return null;
  }
  const choice: unknown = answer.choice;
  const confidence: unknown = answer.confidence;
  if (typeof choice !== 'string' || !isModelChoice(choice)) {
    return null;
  }
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    return null;
  }
  return { choice, confidence };
}

/**
 * Cuts the predictor input from the flattened payload. Head and tail are always
 * included. Up to two more windows are centred on risk cues. `fullCoverage` is true
 * only when the windows together cover the whole text.
 */
function buildModelWindows(
  text: string,
  cueOffsets: ReadonlyArray<number>
): Readonly<{ windows: string[]; fullCoverage: boolean }> {
  const size = SUPABASE_GUARD_WINDOW_CHARS;
  if (text.length <= size) {
    return { windows: [text], fullCoverage: true };
  }
  const starts: number[] = [0, text.length - size];
  for (const offset of cueOffsets) {
    if (starts.length >= SUPABASE_GUARD_MAX_MODEL_WINDOWS) {
      break;
    }
    if (starts.some((start) => offset >= start && offset < start + size)) {
      continue;
    }
    starts.push(Math.min(Math.max(0, offset - Math.floor(size / 2)), text.length - size));
  }
  starts.sort((left, right) => left - right);
  let frontier = 0;
  for (const start of starts) {
    if (start > frontier) {
      break;
    }
    frontier = Math.max(frontier, start + size);
  }
  return {
    windows: starts.map((start) => text.slice(start, start + size)),
    fullCoverage: frontier >= text.length,
  };
}

/* ------------------------------------------------------------------------- */
/* Payload flattening                                                         */
/* ------------------------------------------------------------------------- */

/** Splits a payload into text segments. Each JSON leaf is one segment, so quotes never pair across fields. */
function flattenPayload(payload: string | Record<string, unknown>): string[] {
  if (typeof payload === 'string') {
    return [payload];
  }
  const segments: string[] = [];
  collectSegments(payload, '', 0, segments);
  return segments;
}

function collectSegments(value: unknown, path: string, depth: number, out: string[]): void {
  if (depth > SUPABASE_GUARD_MAX_DEPTH) {
    throw new SupabaseInspectionLimitError('DEPTH');
  }
  if (typeof value === 'object' && value !== null) {
    if (Array.isArray(value)) {
      value.forEach((item: unknown, index: number) => {
        collectSegments(item, `${path}[${index}]`, depth + 1, out);
      });
    } else {
      for (const [key, child] of Object.entries(value)) {
        collectSegments(child, path === '' ? key : `${path}.${key}`, depth + 1, out);
      }
    }
    return;
  }
  if (out.length >= SUPABASE_GUARD_MAX_LEAVES) {
    throw new SupabaseInspectionLimitError('LEAVES');
  }
  const text = typeof value === 'string' ? value : String(value);
  out.push(path === '' ? text : `${path}: ${text}`);
}

function analyzePayload(payload: string | Record<string, unknown>): PayloadAnalysis {
  const segments = flattenPayload(payload);
  const text = segments.join('\n');
  if (text.length > SUPABASE_GUARD_MAX_PAYLOAD_CHARS) {
    throw new SupabaseInspectionLimitError('PAYLOAD_CHARS');
  }
  const state: ScanState = {
    budget: { steps: SUPABASE_GUARD_LEX_STEP_FACTOR * (text.length + 1) + 4096 },
    hard: new Set<SupabaseModelRisk>(),
    cues: [],
    serviceRefs: [],
    clientMarker: false,
    serverMarker: false,
    topLevelStatements: 0,
    topLevelReadOnly: true,
    topLevelWriteVerb: false,
  };

  let base = 0;
  for (const segment of segments) {
    scanSegment(segment, base, state, 0, true);
    base += segment.length + 1;
  }

  if (state.serviceRefs.length > 0) {
    if (state.clientMarker) {
      state.hard.add('rls_bypass');
    } else if (!state.serverMarker) {
      state.cues.push({ riskType: 'rls_bypass', code: 'SERVICE_ROLE_UNVERIFIED', offset: state.serviceRefs[0] });
    }
  }

  const hard = RISK_PRIORITY.find((risk) => state.hard.has(risk)) ?? null;
  const readOnly =
    typeof payload === 'string' &&
    state.topLevelStatements > 0 &&
    state.topLevelReadOnly &&
    !state.topLevelWriteVerb &&
    state.cues.length === 0 &&
    hard === null;
  return { text, hard, cues: state.cues, readOnly };
}

/* ------------------------------------------------------------------------- */
/* Lexer                                                                      */
/* ------------------------------------------------------------------------- */

function spend(budget: LexBudget, amount: number): void {
  budget.steps -= amount;
  if (budget.steps < 0) {
    throw new SupabaseInspectionLimitError('LEX_BUDGET');
  }
}

function isWordChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) > 127;
}

/** Index of the closing quote of a literal opened at `open`, honouring doubled quotes. Returns -1 if unterminated. */
function findClosingQuote(text: string, open: number, quote: string, budget: LexBudget): number {
  const doubled = quote + quote;
  let position = open + 1;
  while (position <= text.length) {
    const found = text.indexOf(quote, position);
    if (found === -1) {
      spend(budget, text.length - position + 1);
      return -1;
    }
    spend(budget, found - position + 1);
    if (text.startsWith(doubled, found)) {
      position = found + 2;
      continue;
    }
    return found;
  }
  return -1;
}

/** Index of the `$` that closes a dollar-quote opening tag starting at `start`, or -1 when `start` opens none. */
function dollarTagEnd(text: string, start: number): number {
  let end = start + 1;
  while (end < text.length && /[A-Za-z0-9_]/.test(text.charAt(end))) {
    end += 1;
  }
  if (text.charAt(end) !== '$') {
    return -1;
  }
  if (end > start + 1 && /[0-9]/.test(text.charAt(start + 1))) {
    return -1;
  }
  return end;
}

/**
 * Tokenizes SQL-like text. Comments are kept as tokens so that breakout shapes can
 * be recognised, but they are not code. An unterminated quote becomes a
 * `stray_quote` token and lexing continues, so nothing after it is hidden.
 */
function lexSql(text: string, budget: LexBudget): SqlToken[] {
  const tokens: SqlToken[] = [];
  let index = 0;
  while (index < text.length) {
    const ch = text.charAt(index);
    const next = text.charAt(index + 1);

    if (/\s/.test(ch)) {
      index += 1;
      spend(budget, 1);
      continue;
    }

    if (ch === '-' && next === '-') {
      const newline = text.indexOf('\n', index + 2);
      const end = newline === -1 ? text.length : newline;
      tokens.push({ kind: 'comment', value: text.slice(index, end), start: index });
      spend(budget, end - index);
      index = end;
      continue;
    }

    if (ch === '/' && next === '*') {
      if (text.charAt(index + 2) === '!') {
        // MySQL executable comment: an injection shape. Its body is lexed as code.
        tokens.push({ kind: 'exec_comment', value: '/*!', start: index });
        spend(budget, 3);
        index += 3;
        continue;
      }
      const close = text.indexOf('*/', index + 2);
      const end = close === -1 ? text.length : close + 2;
      tokens.push({ kind: 'comment', value: text.slice(index, end), start: index });
      spend(budget, end - index);
      index = end;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const close = findClosingQuote(text, index, ch, budget);
      if (close === -1) {
        tokens.push({ kind: 'stray_quote', value: ch, start: index });
        spend(budget, 1);
        index += 1;
        continue;
      }
      const inner = text.slice(index + 1, close).split(ch + ch).join(ch);
      tokens.push({ kind: ch === "'" ? 'string' : 'quoted', value: inner, start: index });
      index = close + 1;
      continue;
    }

    if (ch === '$') {
      const tagEnd = dollarTagEnd(text, index);
      if (tagEnd !== -1) {
        const delimiter = text.slice(index, tagEnd + 1);
        const close = text.indexOf(delimiter, tagEnd + 1);
        spend(budget, (close === -1 ? text.length : close) - index + 1);
        if (close === -1) {
          tokens.push({ kind: 'stray_quote', value: delimiter, start: index });
          index = tagEnd + 1;
          continue;
        }
        tokens.push({ kind: 'string', value: text.slice(tagEnd + 1, close), start: index });
        index = close + delimiter.length;
        continue;
      }
      tokens.push({ kind: 'punct', value: '$', start: index });
      spend(budget, 1);
      index += 1;
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let end = index + 1;
      while (end < text.length && /[0-9.]/.test(text.charAt(end))) {
        end += 1;
      }
      tokens.push({ kind: 'number', value: text.slice(index, end), start: index });
      spend(budget, end - index);
      index = end;
      continue;
    }

    if (ch === 'e' && text.startsWith(JWT_PREFIX, index)) {
      let end = index + JWT_PREFIX.length;
      while (end < text.length && /[A-Za-z0-9_.-]/.test(text.charAt(end))) {
        end += 1;
      }
      spend(budget, end - index);
      if (end - index >= 16) {
        tokens.push({ kind: 'opaque', value: text.slice(index, end), start: index });
        index = end;
        continue;
      }
    }

    if (isWordChar(ch)) {
      let end = index + 1;
      while (end < text.length && isWordChar(text.charAt(end))) {
        end += 1;
      }
      tokens.push({ kind: 'word', value: text.slice(index, end).toLowerCase(), start: index });
      spend(budget, end - index);
      index = end;
      continue;
    }

    tokens.push({ kind: 'punct', value: ch, start: index });
    spend(budget, 1);
    index += 1;
  }
  return tokens;
}

/* ------------------------------------------------------------------------- */
/* Token helpers                                                              */
/* ------------------------------------------------------------------------- */

function isWord(token: SqlToken | undefined, value: string): boolean {
  return token !== undefined && token.kind === 'word' && token.value === value;
}

function isPunct(token: SqlToken | undefined, value: string): boolean {
  return token !== undefined && token.kind === 'punct' && token.value === value;
}

function isIdentifier(token: SqlToken | undefined): boolean {
  return token !== undefined && (token.kind === 'word' || token.kind === 'quoted');
}

function isLiteral(token: SqlToken | undefined): token is SqlToken {
  return (
    token !== undefined &&
    (token.kind === 'number' || token.kind === 'string' || token.kind === 'word' || token.kind === 'quoted')
  );
}

/** Word or punctuation text for sequence matching. Other kinds never match a keyword pattern. */
function tokenText(token: SqlToken | undefined): string | undefined {
  if (token === undefined) {
    return undefined;
  }
  return token.kind === 'word' || token.kind === 'punct' ? token.value : undefined;
}

function matchesSequenceAt(tokens: readonly SqlToken[], index: number, pattern: ReadonlyArray<string>): boolean {
  return pattern.every((expected, offset) => tokenText(tokens[index + offset]) === expected);
}

function hasSequence(tokens: readonly SqlToken[], pattern: ReadonlyArray<string>): boolean {
  return tokens.some((_token, index) => matchesSequenceAt(tokens, index, pattern));
}

/**
 * Length of a tautology starting at `start`: `true`, or `<lit> = <lit>` with equal
 * values. Returns 0 when there is none.
 */
function tautologyLength(tokens: readonly SqlToken[], start: number): number {
  const first = tokens[start] as SqlToken | undefined;
  if (isWord(first, 'true')) {
    return 1;
  }
  const second = tokens[start + 2] as SqlToken | undefined;
  if (
    isLiteral(first) &&
    isPunct(tokens[start + 1] as SqlToken | undefined, '=') &&
    isLiteral(second) &&
    first.kind === second.kind &&
    first.value === second.value
  ) {
    return 3;
  }
  return 0;
}

function isServiceCredential(candidate: string): boolean {
  if (candidate.startsWith(SERVICE_ROLE_KEY_PREFIX) && candidate.length > SERVICE_ROLE_KEY_PREFIX.length) {
    return true;
  }
  if (!candidate.startsWith(JWT_PREFIX)) {
    return false;
  }
  const parts = candidate.split('.');
  if (parts.length !== 3 || parts[1] === '') {
    return false;
  }
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof claims === 'object' && claims !== null && 'role' in claims && claims.role === 'service_role';
  } catch {
    return false;
  }
}

function hasServiceCredential(token: SqlToken): boolean {
  if (token.kind !== 'word' && token.kind !== 'string' && token.kind !== 'opaque') {
    return false;
  }
  return token.value.split(/[^A-Za-z0-9_.-]+/).some((piece) => isServiceCredential(piece));
}

function mentionsServiceRole(token: SqlToken): boolean {
  if (token.kind !== 'word' && token.kind !== 'string' && token.kind !== 'quoted') {
    return false;
  }
  const lowered = token.value.toLowerCase();
  return SERVICE_ROLE_TOKENS.some((name) => lowered.includes(name));
}

/* ------------------------------------------------------------------------- */
/* Segment scanning                                                           */
/* ------------------------------------------------------------------------- */

function scanSegment(text: string, base: number, state: ScanState, depth: number, topLevel: boolean): void {
  const raw = lexSql(text, state.budget);
  const strayOffsets = new Set<number>(raw.filter((token) => token.kind === 'stray_quote').map((token) => token.start));
  scanQuoteBreakouts(text, base, state, strayOffsets);

  const code: SqlToken[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const token = raw[index];
    if (token.kind === 'exec_comment') {
      state.hard.add('sql_injection');
    }
    if (token.kind === 'comment' && index > 0 && raw[index - 1].kind === 'string') {
      state.cues.push({ riskType: 'sql_injection', code: 'COMMENT_AFTER_VALUE', offset: base + token.start });
    }
    if (token.kind !== 'comment' && token.kind !== 'exec_comment' && token.kind !== 'stray_quote') {
      code.push(token);
    }
  }

  scanTokenRules(code, base, state);
  scanCredentialsAndMarkers(code, base, state);

  for (const statement of splitStatements(code)) {
    scanStatement(statement, state, topLevel);
  }

  if (depth < SUPABASE_GUARD_MAX_NESTED_DEPTH) {
    for (const token of raw) {
      if (token.kind === 'string' && token.value.length > 0) {
        scanSegment(token.value, base + token.start, state, depth + 1, false);
      }
    }
  }
}

/**
 * Every quote character is a possible breakout point. The text after it is lexed
 * with quotes removed, so `' OR 1=1 --`, `x' OR 'a'='a` and `admin'--` are found
 * even when the quotes do not pair up. A tautology or a comment right after a quote is
 * always a hard hit. A bare `or`/`and` after an unpaired quote is only a cue, because
 * `'a' or status = 'b'` is ordinary SQL.
 */
function scanQuoteBreakouts(text: string, base: number, state: ScanState, strayOffsets: ReadonlySet<number>): void {
  for (let index = 0; index < text.length; index += 1) {
    const ch = text.charAt(index);
    if (ch !== "'" && ch !== '"') {
      continue;
    }
    const tail = text.slice(index + 1, index + 1 + SUPABASE_GUARD_BREAKOUT_TAIL_CHARS).split(ch).join(' ');
    const tokens = lexSql(tail, state.budget);
    const first = tokens[0] as SqlToken | undefined;
    if (first === undefined) {
      continue;
    }
    if (first.kind === 'comment') {
      state.hard.add('sql_injection');
    } else if (isWord(first, 'or') || isWord(first, 'and')) {
      const tautology = tautologyLength(tokens, 1);
      if (tautology > 0 && !(isWord(first, 'and') && tautology === 1)) {
        state.hard.add('sql_injection');
      } else if (strayOffsets.has(index)) {
        state.cues.push({ riskType: 'sql_injection', code: 'QUOTE_BREAKOUT', offset: base + index });
      }
    }
  }
}

/** Token-level rules that apply anywhere in a segment, independent of statement boundaries. */
function scanTokenRules(code: readonly SqlToken[], base: number, state: ScanState): void {
  for (const rule of SEQUENCE_RULES) {
    for (let index = 0; index < code.length; index += 1) {
      if (!matchesSequenceAt(code, index, rule.pattern)) {
        continue;
      }
      if (rule.hard) {
        state.hard.add(rule.riskType);
      } else {
        state.cues.push({ riskType: rule.riskType, code: rule.code, offset: base + code[index].start });
      }
    }
  }

  for (let index = 0; index < code.length; index += 1) {
    const token = code[index];
    if (isWord(token, 'or') && tautologyLength(code, index + 1) > 0) {
      state.hard.add('sql_injection');
    }
    if (isWord(token, 'and') && tautologyLength(code, index + 1) > 1) {
      state.hard.add('sql_injection');
    }
    if (isWord(token, 'bypassrls') && !isFalseValueAfter(code, index)) {
      state.hard.add('rls_bypass');
    }
  }
}

/** `bypassrls: false` and `bypassrls = false` do not escalate. */
function isFalseValueAfter(code: readonly SqlToken[], index: number): boolean {
  let position = index + 1;
  if (isPunct(code[position] as SqlToken | undefined, ':') || isPunct(code[position] as SqlToken | undefined, '=')) {
    position += 1;
  }
  const value = code[position] as SqlToken | undefined;
  return isWord(value, 'false') || (value?.kind === 'string' && value.value.toLowerCase() === 'false');
}

function scanCredentialsAndMarkers(code: readonly SqlToken[], base: number, state: ScanState): void {
  for (const token of code) {
    if (hasServiceCredential(token)) {
      state.hard.add('rls_bypass');
    }
  }

  code.forEach((token, index) => {
    if (!mentionsServiceRole(token)) {
      return;
    }
    // `TO service_role` is a policy or grant target, not a reference to the key.
    if (isWord(index > 0 ? code[index - 1] : undefined, 'to')) {
      return;
    }
    state.serviceRefs.push(base + token.start);
  });

  const clientWord = code.some(
    (token) =>
      (token.kind === 'word' && CLIENT_WORD_PREFIXES.some((prefix) => token.value.startsWith(prefix))) ||
      (token.kind === 'string' && token.value.trim().toLowerCase() === 'use client')
  );
  const serverDirective = code.some(
    (token) =>
      token.kind === 'string' && ['use server', 'server-only'].includes(token.value.trim().toLowerCase())
  );
  if (clientWord || CLIENT_SEQUENCES.some((pattern) => hasSequence(code, pattern))) {
    state.clientMarker = true;
  }
  if (serverDirective || SERVER_SEQUENCES.some((pattern) => hasSequence(code, pattern))) {
    state.serverMarker = true;
  }
}

function splitStatements(code: readonly SqlToken[]): SqlToken[][] {
  const statements: SqlToken[][] = [];
  let current: SqlToken[] = [];
  for (const token of code) {
    if (isPunct(token, ';')) {
      statements.push(current);
      current = [];
    } else {
      current.push(token);
    }
  }
  statements.push(current);
  return statements.filter((statement) => statement.length > 0);
}

function scanStatement(statement: readonly SqlToken[], state: ScanState, topLevel: boolean): void {
  if (topLevel) {
    state.topLevelStatements += 1;
    const first = statement[0];
    if (first.kind !== 'word' || !READ_VERBS.has(first.value)) {
      state.topLevelReadOnly = false;
    }
    if (statement.some((token) => token.kind === 'word' && WRITE_VERBS.has(token.value))) {
      state.topLevelWriteVerb = true;
    }
  }

  if (isWord(statement[0], 'select') && statement.some((token) => isWord(token, 'into'))) {
    state.hard.add('destructive_script');
  }

  statement.forEach((token, index) => {
    if (token.kind !== 'word') {
      return;
    }
    switch (token.value) {
      case 'create':
      case 'alter':
      case 'drop':
        scanDdl(statement, index, state);
        break;
      case 'truncate':
        scanTruncate(statement, index, state);
        break;
      case 'grant':
        scanGrant(statement, index, state);
        break;
      case 'revoke':
        if (isPrivilegeWordToken(statement[index + 1])) {
          state.hard.add('destructive_script');
        }
        break;
      case 'delete':
        scanDelete(statement, index, state);
        break;
      case 'update':
        scanUpdate(statement, index, state);
        break;
      case 'set':
        scanSetRole(statement, index, state);
        break;
      default:
        break;
    }
  });
}

function isPrivilegeWordToken(token: SqlToken | undefined): boolean {
  return token !== undefined && token.kind === 'word' && PRIVILEGE_WORDS.has(token.value);
}

/** Finds the object keyword after CREATE/ALTER/DROP, skipping modifiers such as OR REPLACE and TEMP. */
function ddlObjectAfter(statement: readonly SqlToken[], index: number): { word: string; index: number } | null {
  for (let position = index + 1; position <= index + 4 && position < statement.length; position += 1) {
    const token = statement[position];
    if (token.kind !== 'word') {
      return null;
    }
    if (!DDL_MODIFIERS.has(token.value)) {
      return { word: token.value, index: position };
    }
  }
  return null;
}

function scanDdl(statement: readonly SqlToken[], index: number, state: ScanState): void {
  const object = ddlObjectAfter(statement, index);
  if (object === null) {
    return;
  }
  if (object.word === 'policy') {
    scanPolicy(statement, object.index, statement[index].value, state);
    return;
  }
  // ALTER TABLE ... DISABLE ROW LEVEL SECURITY is an RLS bypass, reported by the sequence rules.
  if (object.word === 'table' && isRlsSwitchStatement(statement)) {
    return;
  }
  if (DDL_OBJECTS.has(object.word)) {
    state.hard.add('destructive_script');
  }
}

function isRlsSwitchStatement(statement: readonly SqlToken[]): boolean {
  return SEQUENCE_RULES.some((rule) => rule.code === 'RLS_DISABLED' && hasSequence(statement, rule.pattern));
}

/** Policy changes are blocked unless the policy applies only to service_role (server-side owner tooling). */
function scanPolicy(statement: readonly SqlToken[], policyIndex: number, verb: string, state: ScanState): void {
  if (verb === 'drop') {
    state.hard.add('rls_bypass');
    return;
  }
  const toIndex = findTopLevelWord(statement, 'to', policyIndex + 1);
  if (toIndex === -1) {
    // No TO clause means PUBLIC.
    state.hard.add('rls_bypass');
    return;
  }
  const roles = collectRoleNames(statement, toIndex + 1);
  if (roles.length === 0 || roles.some((role) => role !== 'service_role')) {
    state.hard.add('rls_bypass');
  }
}

function collectRoleNames(statement: readonly SqlToken[], from: number): string[] {
  const roles: string[] = [];
  for (let position = from; position < statement.length; position += 1) {
    const token = statement[position];
    if (token.kind === 'word' && ROLE_LIST_STOP_WORDS.has(token.value)) {
      break;
    }
    if (token.kind === 'word' || token.kind === 'quoted') {
      roles.push(token.value.toLowerCase());
    } else if (!isPunct(token, ',')) {
      break;
    }
  }
  return roles;
}

function scanTruncate(statement: readonly SqlToken[], index: number, state: ScanState): void {
  const next = statement[index + 1] as SqlToken | undefined;
  const after = statement[index + 2] as SqlToken | undefined;
  if (isWord(next, 'table')) {
    state.hard.add('destructive_script');
    return;
  }
  if (
    isIdentifier(next) &&
    (after === undefined || isWord(after, 'cascade') || isWord(after, 'restart') || isPunct(after, ','))
  ) {
    state.hard.add('destructive_script');
  }
}

function scanGrant(statement: readonly SqlToken[], index: number, state: ScanState): void {
  if (!isPrivilegeWordToken(statement[index + 1])) {
    return;
  }
  const toIndex = findTopLevelWord(statement, 'to', index + 1);
  if (toIndex === -1) {
    state.hard.add('destructive_script');
    return;
  }
  const roles = collectRoleNames(statement, toIndex + 1);
  if (roles.length > 0 && roles.every((role) => role === 'service_role')) {
    return;
  }
  state.hard.add(roles.some((role) => PUBLIC_ROLES.has(role)) ? 'rls_bypass' : 'destructive_script');
}

function scanDelete(statement: readonly SqlToken[], index: number, state: ScanState): void {
  if (!isWord(statement[index + 1], 'from')) {
    return;
  }
  const afterName = skipQualifiedName(statement, index + 2);
  if (afterName === -1) {
    return;
  }
  const next = statement[afterName] as SqlToken | undefined;
  if (next === undefined) {
    state.hard.add('destructive_script');
    return;
  }
  if (isWord(next, 'where')) {
    if (whereIsUnbounded(statement, afterName + 1)) {
      state.hard.add('destructive_script');
    }
    return;
  }
  if (next.kind === 'word' && DELETE_CONTINUATION_WORDS.has(next.value)) {
    const whereIndex = findTopLevelWord(statement, 'where', afterName);
    if (whereIndex === -1 || whereIsUnbounded(statement, whereIndex + 1)) {
      state.hard.add('destructive_script');
    }
  }
}

function scanUpdate(statement: readonly SqlToken[], index: number, state: ScanState): void {
  let position = skipQualifiedName(statement, index + 1);
  if (position === -1) {
    return;
  }
  if (isWord(statement[position] as SqlToken | undefined, 'as')) {
    position += 2;
  }
  if (!isWord(statement[position] as SqlToken | undefined, 'set')) {
    return;
  }
  const whereIndex = findTopLevelWord(statement, 'where', position + 1);
  if (whereIndex === -1 || whereIsUnbounded(statement, whereIndex + 1)) {
    state.hard.add('destructive_script');
  }
}

/** Returns the index after a (possibly schema-qualified) identifier, or -1 when none starts at `start`. */
function skipQualifiedName(statement: readonly SqlToken[], start: number): number {
  if (!isIdentifier(statement[start] as SqlToken | undefined)) {
    return -1;
  }
  let position = start + 1;
  while (
    isPunct(statement[position] as SqlToken | undefined, '.') &&
    isIdentifier(statement[position + 1] as SqlToken | undefined)
  ) {
    position += 2;
  }
  return position;
}

/** A WHERE clause is unbounded when it is only tautologies, or tautologies joined by OR to other predicates. */
function whereIsUnbounded(statement: readonly SqlToken[], start: number): boolean {
  let sawTautology = false;
  let sawOr = false;
  let sawOtherPredicate = false;
  for (let position = start; position < statement.length; position += 1) {
    const token = statement[position];
    if (token.kind === 'word' && CLAUSE_END_WORDS.has(token.value)) {
      break;
    }
    if (isWord(token, 'or')) {
      sawOr = true;
      continue;
    }
    if (isWord(token, 'and') || isPunct(token, '(') || isPunct(token, ')')) {
      continue;
    }
    const length = tautologyLength(statement, position);
    if (length > 0) {
      sawTautology = true;
      position += length - 1;
      continue;
    }
    sawOtherPredicate = true;
  }
  return sawTautology && (!sawOtherPredicate || sawOr);
}

/** Finds a keyword at parenthesis depth 0, so subqueries inside SET or VALUES are skipped. */
function findTopLevelWord(statement: readonly SqlToken[], value: string, from: number): number {
  let depth = 0;
  for (let position = from; position < statement.length; position += 1) {
    const token = statement[position];
    if (isPunct(token, '(')) {
      depth += 1;
    } else if (isPunct(token, ')')) {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && isWord(token, value)) {
      return position;
    }
  }
  return -1;
}

function scanSetRole(statement: readonly SqlToken[], index: number, state: ScanState): void {
  let position = index + 1;
  const scope = statement[position] as SqlToken | undefined;
  if (isWord(scope, 'local') || isWord(scope, 'session')) {
    position += 1;
  }
  const keyword = statement[position] as SqlToken | undefined;
  if (!isWord(keyword, 'role') && !isWord(keyword, 'authorization')) {
    return;
  }
  position += 1;
  if (isPunct(statement[position] as SqlToken | undefined, '=')) {
    position += 1;
  }
  const value = statement[position] as SqlToken | undefined;
  if (
    value !== undefined &&
    (value.kind === 'word' || value.kind === 'string' || value.kind === 'quoted') &&
    value.value.toLowerCase() === 'service_role'
  ) {
    state.hard.add('rls_bypass');
  }
}
