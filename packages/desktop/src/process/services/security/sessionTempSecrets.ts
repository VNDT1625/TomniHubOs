/**
 * Session-scoped placeholders for secret spans (Laya accuracy plan sections 4.2 step 5 and 4.3; task AP-14).
 *
 * Each masked value is stored as one session-scope set in the secret vault (decision AP-14a, section 4.3). This module
 * keeps only the placeholder index in RAM: number, type, state, vault handle and a keyed fingerprint. The index has no
 * value field, and every output (toJSON, toString, util.inspect, error messages) is value-free. A value leaves the
 * vault only through `resolve` or `unmask` with a trusted purpose.
 *
 * Placeholders look like `{{secret:N:type}}`. Numbers are never reused within one store. While a value is masked, the
 * same value always gets the same placeholder. Every mask is verified by a re-scan of the masked text.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';

import { redactSecretText } from '@process/agentRuntime/agentMesh/security';
import type { SecretDescriptorInput, SessionSecretVault } from '@process/agentRuntime/secretVault';

import { generateCandidateSpans, type CandidateSecretType } from './candidateSpans';
import type { SpanRange, TextVariant } from './variantExpander';

export const SESSION_SECRET_TYPES = [
  'password',
  'api_key',
  'token',
  'bank_account',
  'id_number',
  'phone',
  'private_key',
  'connection_string',
  'other',
] as const;
export type SessionSecretType = (typeof SESSION_SECRET_TYPES)[number];

export type PlaceholderState = 'masked' | 'forgotten';

/** Purposes a trusted in-process caller may pass to `resolve` and `unmask`. */
export type TrustedPurpose = 'local-unmask' | 'tool-resolve';

/** Vault purposes bound to every placeholder set. `maintain` is internal: verification and rename only. */
const VAULT_PURPOSES = ['local-unmask', 'tool-resolve', 'maintain'] as const;
type VaultPurpose = (typeof VAULT_PURPOSES)[number];

const TRUSTED_PURPOSES: ReadonlySet<string> = new Set<string>(['local-unmask', 'tool-resolve']);
const SURFACE = 'chat-placeholder';
const MAX_TEXT_UNITS = 1_000_000;
const MAX_VALUE_UNITS = 4_096;
const MAX_SESSION_ID_UNITS = 256;
const PLACEHOLDER_PATTERN = /\{\{secret:([1-9][0-9]{0,8}):([a-z_]{2,20})\}\}/gu;
const LABEL_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,39}$/u;

/** Span types from candidateSpans.ts map onto placeholder types; the generic entropy class becomes `other`. */
const SPAN_TYPE_MAP: ReadonlyMap<string, SessionSecretType> = new Map<string, SessionSecretType>(
  [
    ['password', 'password'],
    ['api_key', 'api_key'],
    ['token', 'token'],
    ['bank_account', 'bank_account'],
    ['id_number', 'id_number'],
    ['phone', 'phone'],
    ['private_key', 'private_key'],
    ['connection_string', 'connection_string'],
    ['generic_high_entropy', 'other'],
    ['other', 'other'],
  ]
);

const VAULT_KIND: Readonly<Record<SessionSecretType, SecretDescriptorInput['kind']>> = {
  password: 'password',
  api_key: 'token',
  token: 'token',
  bank_account: 'other',
  id_number: 'other',
  phone: 'other',
  private_key: 'private-key',
  connection_string: 'credential',
  other: 'other',
};

/** Metadata only. Never contains a value, a vault handle or a fingerprint. */
export type PlaceholderMeta = Readonly<{
  n: number;
  ref: string;
  type: SessionSecretType;
  label: string;
  state: PlaceholderState;
  useCount: number;
  createdAt: number;
}>;

/** A span in ORIGINAL text offsets: `start` inclusive, `end` exclusive, in UTF-16 code units. */
export type MaskSpan = Readonly<{ start: number; end: number; type: SessionSecretType | CandidateSecretType }>;

export type MaskReplacement = Readonly<{
  n: number;
  originalStart: number;
  originalEnd: number;
  maskedStart: number;
  maskedEnd: number;
}>;

/** Counts only. `verified` is true when the re-scan found nothing outside placeholders. */
export type MaskVerification = Readonly<{
  verified: boolean;
  residualValues: number;
  residualKnownFormats: number;
  residualCandidates: number;
}>;

export type MaskResult = Readonly<{
  text: string;
  replacements: readonly MaskReplacement[];
  /** Spans that overlapped an existing placeholder and were therefore left alone. */
  ignoredSpans: number;
  verification: MaskVerification;
}>;

export type UnmaskResult = Readonly<{ text: string; restored: number; unresolved: number }>;

export type SessionTempSecretStore = Readonly<{
  mask(text: string, spans: readonly MaskSpan[]): Promise<MaskResult>;
  /** Restores live placeholders. The returned text contains plaintext: pass it only to trusted local consumers. */
  unmask(text: string, purpose: TrustedPurpose): Promise<UnmaskResult>;
  resolve(n: number, purpose: TrustedPurpose): Promise<string>;
  rename(n: number, label: string): Promise<PlaceholderMeta>;
  forget(n: number): Promise<boolean>;
  /** Placeholder token whose value equals the candidate (keyed fingerprint, no vault access), or undefined. */
  refForValue(candidate: string): string | undefined;
  list(): readonly PlaceholderMeta[];
  /** Removes every vault set of this session and locks the store. Returns how many vault sets were removed. */
  dispose(): Promise<number>;
  toJSON(): Readonly<{ kind: 'session-temp-secret-store'; placeholders: readonly PlaceholderMeta[] }>;
  toString(): string;
  [inspect.custom](): string;
}>;

export type SessionTempSecretStoreOptions = Readonly<{
  vault: SessionSecretVault;
  sessionId: string;
  now?: () => number;
}>;

type TextRange = Readonly<{ start: number; end: number }>;
type ValidSpan = Readonly<{ start: number; end: number; type: SessionSecretType }>;
type PendingSpan = { start: number; end: number; type: SessionSecretType; longest: number };

type PlaceholderRecord = {
  n: number;
  type: SessionSecretType;
  label: string;
  state: PlaceholderState;
  useCount: number;
  createdAt: number;
  handle?: string;
  fingerprint?: string;
};

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;
const splitsSurrogatePair = (text: string, index: number): boolean =>
  index > 0 &&
  index < text.length &&
  isHighSurrogate(text.charCodeAt(index - 1)) &&
  isLowSurrogate(text.charCodeAt(index));

const placeholderRef = (n: number, type: SessionSecretType): string => `{{secret:${n}:${type}}}`;

/** One `{{secret:N:type}}` token in a string. Holds a number and a type only, never a value. */
export type PlaceholderRef = Readonly<{ n: number; type: string; start: number; end: number }>;

/** Placeholder tokens found in a JSON-like value. `inKey` is true when an object key holds a token. */
export type PlaceholderScan = Readonly<{ refs: readonly PlaceholderRef[]; inKey: boolean }>;

export const MAX_SCAN_DEPTH = 64;

/** Every placeholder token in `text`, in order. */
export const findPlaceholderRefs = (text: string): PlaceholderRef[] => {
  const refs: PlaceholderRef[] = [];
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    const start = match.index ?? 0;
    refs.push({ n: Number(match[1]), type: match[2] ?? '', start, end: start + match[0].length });
  }
  return refs;
};

/**
 * Placeholder tokens anywhere in a JSON-like value, object keys included. Nodes deeper than the scan limit are not
 * inspected; a token there reaches a tool as plain text, which is harmless because it carries no value.
 */
export const scanPlaceholderRefs = (value: unknown): PlaceholderScan => {
  const refs: PlaceholderRef[] = [];
  let inKey = false;
  const visit = (node: unknown, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH) return;
    if (typeof node === 'string') {
      refs.push(...findPlaceholderRefs(node));
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (node !== null && typeof node === 'object') {
      for (const [key, child] of Object.entries(node)) {
        if (findPlaceholderRefs(key).length > 0) inKey = true;
        visit(child, depth + 1);
      }
    }
  };
  visit(value, 0);
  return { refs, inKey };
};

/** True when a JSON-like value contains any placeholder token, in a string or in a key. */
export const hasPlaceholderRef = (value: unknown): boolean => {
  const scan = scanPlaceholderRefs(value);
  return scan.inKey || scan.refs.length > 0;
};

const placeholderRanges = (text: string): TextRange[] => {
  const ranges: TextRange[] = [];
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    const start = match.index ?? 0;
    ranges.push({ start, end: start + match[0].length });
  }
  return ranges;
};

/** Same length, placeholders blanked, so offsets still line up and no placeholder can hide a value. */
const blankPlaceholders = (text: string): string =>
  text.replace(PLACEHOLDER_PATTERN, (token: string) => ' '.repeat(token.length));

const normalizeType = (type: unknown): SessionSecretType => {
  const mapped = typeof type === 'string' ? SPAN_TYPE_MAP.get(type) : undefined;
  if (!mapped) throw new RangeError('Unknown secret span type.');
  return mapped;
};

const validateSpan = (text: string, span: MaskSpan): ValidSpan => {
  const { start, end } = span;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end > text.length ||
    end <= start ||
    end - start > MAX_VALUE_UNITS ||
    splitsSurrogatePair(text, start) ||
    splitsSurrogatePair(text, end)
  ) {
    throw new RangeError('Secret span is out of range.');
  }
  return { start, end, type: normalizeType(span.type) };
};

/** Overlapping spans become one union, typed by the longest member, so no part of a secret stays visible. */
const mergeSpans = (spans: readonly ValidSpan[]): PendingSpan[] => {
  const sorted = spans.toSorted((left, right) => left.start - right.start || right.end - left.end);
  const merged: PendingSpan[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    const length = span.end - span.start;
    if (last && span.start < last.end) {
      last.end = Math.max(last.end, span.end);
      if (length > last.longest) {
        last.type = span.type;
        last.longest = length;
      }
    } else {
      merged.push({ start: span.start, end: span.end, type: span.type, longest: length });
    }
  }
  return merged;
};

const vaultKindFor = (type: SessionSecretType): SecretDescriptorInput['kind'] => VAULT_KIND[type];

/**
 * Maps a [start, end) range of a variant text back to the ORIGINAL input through the variant span map
 * (variantExpander.ts). Use it to turn a range found in a normalised variant into a mask span.
 */
export const mapVariantRange = (variant: TextVariant, start: number, end: number): SpanRange => {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
    throw new RangeError('Variant range is out of range.');
  }
  const first = variant.spanMap[start];
  const last = variant.spanMap[end - 1];
  if (end > variant.text.length || !first || !last) throw new RangeError('Variant range is out of range.');
  return { start: first.start, end: last.end };
};

/**
 * Creates the placeholder store for one conversation. The store is RAM only: values live in the session scope of
 * `vault` and the index lives in this closure. Nothing is written to disk.
 */
export const createSessionTempSecretStore = (options: SessionTempSecretStoreOptions): SessionTempSecretStore => {
  const { vault, sessionId } = options;
  if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > MAX_SESSION_ID_UNITS) {
    throw new Error('A chat session identifier is required.');
  }
  const now = options.now ?? Date.now;
  // Vault scope ids allow 128 characters; a hash keeps the raw conversation id out of the vault and fits the limit.
  const scopeId = `chat-${createHash('sha256').update(sessionId, 'utf8').digest('hex').slice(0, 32)}`;
  const fingerprintKey = randomBytes(32);
  const records = new Map<number, PlaceholderRecord>();
  const byFingerprint = new Map<string, number>();
  let nextN = 1;
  let disposed = false;
  let queue: Promise<unknown> = Promise.resolve();

  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const run = queue.then(operation);
    queue = run.then(
      (): void => undefined,
      (): void => undefined
    );
    return run;
  };
  const ensureLive = (): void => {
    if (disposed) throw new Error('Session placeholder store is disposed.');
  };
  const requireTrusted = (purpose: TrustedPurpose): void => {
    if (!TRUSTED_PURPOSES.has(purpose)) throw new Error('Placeholder purpose is not trusted.');
  };
  /** Vault failures are reduced to a fixed message so no vault detail or value can reach a caller. */
  const guard = async <T>(operation: string, action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch {
      throw new Error(`Session placeholder ${operation} failed.`);
    }
  };
  const vaultInput = (label: string, type: SessionSecretType): SecretDescriptorInput => ({
    label,
    kind: vaultKindFor(type),
    fields: ['value'],
    binding: { surfaces: [SURFACE], purposes: [...VAULT_PURPOSES] },
    scope: { kind: 'session', sessionId: scopeId },
  });
  const meta = (record: PlaceholderRecord): PlaceholderMeta => ({
    n: record.n,
    ref: placeholderRef(record.n, record.type),
    type: record.type,
    label: record.label,
    state: record.state,
    useCount: record.useCount,
    createdAt: record.createdAt,
  });
  const readValue = async (record: PlaceholderRecord, purpose: VaultPurpose): Promise<string> => {
    const handle = record.handle;
    if (record.state !== 'masked' || handle === undefined) {
      throw new Error(`Placeholder secret:${record.n} is not available.`);
    }
    const payload = await guard('read', () =>
      vault.resolve({ handle, surface: SURFACE, purpose, fields: ['value'], caller: { sessionId: scopeId } })
    );
    const value = payload.value;
    if (typeof value !== 'string' || value.length === 0) throw new Error('Placeholder value is unavailable.');
    return value;
  };
  /** Returns the live placeholder for this value, creating one (and its vault set) when the value is new. */
  const placeholderFor = async (value: string, type: SessionSecretType): Promise<PlaceholderRecord> => {
    const fingerprint = createHmac('sha256', fingerprintKey).update(value, 'utf8').digest('hex');
    const existing = byFingerprint.get(fingerprint);
    const current = existing === undefined ? undefined : records.get(existing);
    if (current?.state === 'masked') return current;
    const n = nextN;
    nextN += 1;
    const label = `secret_${n}`;
    const stored = await guard('save', () => vault.put(vaultInput(label, type), { value }));
    const record: PlaceholderRecord = {
      n,
      type,
      label,
      state: 'masked',
      useCount: 0,
      createdAt: now(),
      handle: stored.handle,
      fingerprint,
    };
    records.set(n, record);
    byFingerprint.set(fingerprint, n);
    return record;
  };
  /** Counts of residual values, known key formats and candidate spans outside placeholders. Never values. */
  const verify = async (text: string): Promise<MaskVerification> => {
    const view = blankPlaceholders(text);
    let residualValues = 0;
    for (const record of records.values()) {
      if (record.state !== 'masked') continue;
      const value = await readValue(record, 'maintain');
      if (view.includes(value)) residualValues += 1;
    }
    const known = redactSecretText(view);
    const residualKnownFormats = known.redacted ? known.findings.length : 0;
    const residualCandidates = generateCandidateSpans(view).candidates.length;
    return {
      verified: residualValues === 0 && residualKnownFormats === 0 && residualCandidates === 0,
      residualValues,
      residualKnownFormats,
      residualCandidates,
    };
  };

  const maskImpl = async (text: string, spans: readonly MaskSpan[]): Promise<MaskResult> => {
    ensureLive();
    if (typeof text !== 'string' || text.length > MAX_TEXT_UNITS) throw new RangeError('Text is too long to mask.');
    const existing = placeholderRanges(text);
    let ignoredSpans = 0;
    const kept: ValidSpan[] = [];
    for (const span of spans) {
      const valid = validateSpan(text, span);
      if (existing.some((range) => valid.start < range.end && range.start < valid.end)) {
        ignoredSpans += 1;
      } else {
        kept.push(valid);
      }
    }
    let output = '';
    let cursor = 0;
    const replacements: MaskReplacement[] = [];
    for (const span of mergeSpans(kept)) {
      output += text.slice(cursor, span.start);
      const record = await placeholderFor(text.slice(span.start, span.end), span.type);
      const token = placeholderRef(record.n, record.type);
      replacements.push({
        n: record.n,
        originalStart: span.start,
        originalEnd: span.end,
        maskedStart: output.length,
        maskedEnd: output.length + token.length,
      });
      output += token;
      cursor = span.end;
    }
    output += text.slice(cursor);
    return { text: output, replacements, ignoredSpans, verification: await verify(output) };
  };

  const unmaskImpl = async (text: string, purpose: TrustedPurpose): Promise<UnmaskResult> => {
    ensureLive();
    requireTrusted(purpose);
    let output = '';
    let cursor = 0;
    let restored = 0;
    let unresolved = 0;
    for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
      const index = match.index ?? 0;
      output += text.slice(cursor, index);
      cursor = index + match[0].length;
      const record = records.get(Number(match[1]));
      if (!record || record.state !== 'masked' || record.type !== match[2]) {
        output += match[0];
        unresolved += 1;
        continue;
      }
      output += await readValue(record, purpose);
      record.useCount += 1;
      restored += 1;
    }
    output += text.slice(cursor);
    return { text: output, restored, unresolved };
  };

  const resolveImpl = async (n: number, purpose: TrustedPurpose): Promise<string> => {
    ensureLive();
    requireTrusted(purpose);
    const record = records.get(n);
    if (!record) throw new Error(`Placeholder secret:${n} is not available.`);
    const value = await readValue(record, purpose);
    record.useCount += 1;
    return value;
  };

  const renameImpl = async (n: number, label: string): Promise<PlaceholderMeta> => {
    ensureLive();
    const clean = label.trim();
    if (!LABEL_PATTERN.test(clean)) throw new Error('Placeholder label is not valid.');
    const record = records.get(n);
    const handle = record?.handle;
    if (!record || record.state !== 'masked' || handle === undefined) {
      throw new Error(`Placeholder secret:${n} is not available.`);
    }
    const value = await readValue(record, 'maintain');
    await guard('rename', () => vault.replace(handle, vaultInput(clean, record.type), { value }));
    record.label = clean;
    return meta(record);
  };

  const forgetImpl = async (n: number): Promise<boolean> => {
    ensureLive();
    const record = records.get(n);
    if (!record || record.state !== 'masked') return false;
    const handle = record.handle;
    if (handle !== undefined) await guard('forget', () => vault.remove(handle));
    if (record.fingerprint !== undefined && byFingerprint.get(record.fingerprint) === n) {
      byFingerprint.delete(record.fingerprint);
    }
    record.state = 'forgotten';
    delete record.handle;
    delete record.fingerprint;
    return true;
  };

  const listImpl = (): PlaceholderMeta[] => [...records.values()].sort((a, b) => a.n - b.n).map(meta);

  const disposeImpl = async (): Promise<number> => {
    if (disposed) return 0;
    disposed = true;
    const removed = await guard('dispose', () => vault.removeSession(scopeId));
    for (const record of records.values()) {
      record.state = 'forgotten';
      delete record.handle;
      delete record.fingerprint;
    }
    records.clear();
    byFingerprint.clear();
    return removed;
  };

  /** Keyed fingerprint lookup only: no vault access, no value leaves this function. */
  const refForValueImpl = (candidate: string): string | undefined => {
    if (disposed || candidate.length === 0 || candidate.length > MAX_VALUE_UNITS) return undefined;
    const fingerprint = createHmac('sha256', fingerprintKey).update(candidate, 'utf8').digest('hex');
    const n = byFingerprint.get(fingerprint);
    const record = n === undefined ? undefined : records.get(n);
    return record?.state === 'masked' ? placeholderRef(record.n, record.type) : undefined;
  };

  const summary = (): string => `[SessionTempSecretStore placeholders=${records.size}]`;

  return Object.freeze({
    mask: (text: string, spans: readonly MaskSpan[]) => serial(() => maskImpl(text, spans)),
    unmask: (text: string, purpose: TrustedPurpose) => serial(() => unmaskImpl(text, purpose)),
    resolve: (n: number, purpose: TrustedPurpose) => serial(() => resolveImpl(n, purpose)),
    rename: (n: number, label: string) => serial(() => renameImpl(n, label)),
    forget: (n: number) => serial(() => forgetImpl(n)),
    refForValue: (candidate: string) => refForValueImpl(candidate),
    list: () => listImpl(),
    dispose: () => serial(() => disposeImpl()),
    toJSON: () => ({ kind: 'session-temp-secret-store' as const, placeholders: listImpl() }),
    toString: summary,
    [inspect.custom]: summary,
  });
};
