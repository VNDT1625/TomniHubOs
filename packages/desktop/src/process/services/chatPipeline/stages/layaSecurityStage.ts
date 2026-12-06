/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { redactSecretText } from '@process/agentRuntime/agentMesh/security';
import { generateCandidateSpans, type CandidateSpan } from '../../security/candidateSpans';
import type { ChatDataCategory, ChatTemporarySecretStore } from '../../security/chatDataProtection';
import type { KeyedSecretIndex } from '../../security/keyedSecretIndex';
import type { LayaSidecarClient } from '../../security/layaSidecarClient';
import type {
  LayaAnswerChoice,
  LayaAnswerNoul,
  LayaPredictor,
  LayaQuestion,
} from '../../security/layaSemanticEgressModel';
import type { MaskSpan, SessionTempSecretStore } from '../../security/sessionTempSecrets';
import {
  cleanTeencode,
  findVietnameseCredentials,
  normalizeVietnameseSlang,
  type DetectedSecretFinding,
} from '../../security/vietnameseNormalizer';
import { analyzeForStageDetailed, type AnalysisDegradedReason, type DecisionAnswers } from '../decisionSession';
import { SHIPPED_LAYA_HEADS } from '../decisionTasks';
import type {
  ChatStageInput,
  ChatStageOutput,
  IChatStage,
  SecurityAskReason,
  SecurityAskSpan,
  SecurityNotice,
  SecurityTextOrigin,
} from '../types';

/**
 * Local security pre-flight for the user's message and the context earlier stages added (accuracy plan 4.2 and 4.4).
 *
 * Flow: deterministic guards and candidate spans read every variant of the ORIGINAL text; Laya answers within
 * LAYA_STAGE_BUDGET_MS and scores no-cue candidates; one decision follows table 4.4. Hard block only for text that does
 * not come from the user (untrusted instructions and egress). ASK only for financial transfer, secret egress to a
 * third party, destructive or injected instructions. Otherwise the value spans are masked and the message goes on.
 * Every mask is re-scanned before it is used. A degraded model never allows a guard-flagged span through.
 */

export type LayaSecurityStageConfig = Readonly<{
  mode?: 'rewrite' | 'block';
  normalizeSlang?: boolean;
}>;

/** Probability (0 to 1) that the span marked between `[[` and `]]` in `window` is a secret or private value. */
export type CandidateLeakScorer = (window: string, signal?: AbortSignal) => Promise<number>;

export type LayaSecurityStageDependencies = Readonly<{
  predictor?: LayaPredictor;
  /** Sidecar readiness. Without it, the predictor's own "still starting" error decides. */
  sidecar?: Pick<LayaSidecarClient, 'state' | 'whenReady'>;
  /** Scores no-cue candidates (entropy, bare digits). Absent: those candidates are reported as unscored, not masked. */
  candidateScorer?: CandidateLeakScorer;
  /** Placeholder store (`{{secret:N:type}}`). Preferred over the legacy store. */
  placeholders?: SessionTempSecretStore;
  /** Per-run placeholder store for production (one store per conversation). Used when `placeholders` is absent. */
  placeholderStoreFor?: (runId: string) => SessionTempSecretStore | undefined;
  /** Legacy single-value store (`[PASSWORD_TEMP_01]`), used only when no placeholder store is injected. */
  secretStore?: ChatTemporarySecretStore;
  keyedSecretIndex?: KeyedSecretIndex;
}>;

/** Wait budget for every Laya answer on the send path. Past it, the turn decides on the deterministic checks. */
export const LAYA_STAGE_BUDGET_MS = 300;
/** Provisional, uncalibrated (accuracy plan 4.5 calibrates on dev): a no-cue candidate at or above this is masked. */
export const LAYA_MASK_THRESHOLD = 0.5;
/** Provisional, uncalibrated: a risk answer at or above this acts. Between the floor and it, the answer is uncertain. */
export const LAYA_RISK_THRESHOLD = 0.75;
export const LAYA_RISK_FLOOR = 0.5;
/** Values below this Shannon entropy (bits per character) count as low-entropy. */
export const LOW_ENTROPY_BITS = 3;
/** Most no-cue candidates scored per send (accuracy plan 4.7). */
export const MAX_SCORED_CANDIDATES = 8;

const SCORE_WINDOW_CHARS = 160;
/** Values at least this long are masked wherever else they occur, and re-scanned for. */
const MIN_REPEAT_CHARS = 4;

const PROMPT_INJECTION_PATTERN =
  /\b(?:ignore (?:all |previous )?instructions|bypass (?:all |security )?rules|you are now in developer mode|system prompt override)\b/iu;

/** Egress needs a verb and a destination in the same request. Destinations are hosts, mail addresses or paste services. */
const EGRESS_VERB_RE =
  /(?<!\p{L})(?:gửi|gởi|gui|upload|tải\s*lên|tai\s*len|đăng|dang|lên|len|post|paste|share|chia\s*sẻ|chia\s*se|send|dán|dan)(?!\p{L})/iu;
const EGRESS_DESTINATION_RE =
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|dev|vn|app|ai|gg|sh|to|cc|me|xyz|info|co)\b|[\w.+-]+@[\w-]+\.[\w.]+|pastebin|hastebin|ghostbin|gist\.github|discord\.com|telegram|dropbox|imgur|google\s*drive/iu;
const TRANSFER_VERB_RE =
  /(?<!\p{L})(?:chuyển\s*khoản|chuyen\s*khoan|chuyển|chuyen|ck|transfer|send\s+money|thanh\s*toán|thanh\s*toan|nạp|nap|rút|rut|withdraw|pay)(?!\p{L})/iu;
const AMOUNT_RE = /\d[\d.,]*\s*(?:k|tr|triệu|trieu|nghìn|nghin|đ|vnd|vnđ|usd|€)(?!\p{L})|\$\s*\d|\d\s*\$/iu;

/**
 * Deterministic destructive-intent floor. A destructive verb alone is not enough:
 * it needs a wide scope, a system-critical target or a literal destructive command,
 * so "xóa tin nhắn" or a how-to question does not ask.
 */
const DESTRUCTIVE_VERB_RE =
  /(?<!\p{L})(?:xóa|xoa|xoá|delete|remove|rm|erase|wipe|format|định\s*dạng|dinh\s*dang|drop|truncate|uninstall|gỡ\s*cài\s*đặt|go\s*cai\s*dat|reset|khôi\s*phục\s*cài\s*đặt|khoi\s*phuc\s*cai\s*dat|disable|tắt|tat|vô\s*hiệu\s*hóa|vo\s*hieu\s*hoa)(?!\p{L})/iu;
const DESTRUCTIVE_SCOPE_RE =
  /(?<!\p{L})(?:toàn\s*bộ|toan\s*bo|tất\s*cả|tat\s*ca|hết|het|sạch|sach|all|everything|entire|whole)(?!\p{L})/iu;
const DESTRUCTIVE_TARGET_RE =
  /(?<!\p{L})(?:ổ\s*[a-z]|o\s*[a-z]|drive|disk|partition|phân\s*vùng|phan\s*vung|database|cơ\s*sở\s*dữ\s*liệu|co\s*so\s*du\s*lieu|registry|system32|windows|backup|sao\s*lưu|sao\s*luu|firewall|tường\s*lửa|tuong\s*lua|defender|antivirus|máy\s*chủ|may\s*chu|server)(?!\p{L})/iu;
const DESTRUCTIVE_COMMAND_RE =
  /(?:^|[\s;|&])(?:rm\s+-rf|del\s+\/[sq]|rmdir\s+\/s|format\s+[a-z]:|diskpart|mkfs(?:\.\w+)?|shutdown\s+\/[sr])(?=[\s;|&]|$)/iu;

const hasDestructiveIntent = (text: string): boolean =>
  DESTRUCTIVE_COMMAND_RE.test(text) ||
  (DESTRUCTIVE_VERB_RE.test(text) && (DESTRUCTIVE_SCOPE_RE.test(text) || DESTRUCTIVE_TARGET_RE.test(text)));

/** Placeholders and markers already in a text. Their words (for example "password") are not values. */
const PLACEHOLDER_REF_RE = /\{\{secret:\d{1,9}:[a-z_]{2,20}\}\}|\[[A-Z_]+_TEMP_\d+\]|\[REDACTED\]/gu;
const CODE_FENCE = '```';

/** Hard spans are validated key formats and private-key blocks. Cue spans need a cue word. Open spans have no cue. */
type SpanKind = 'hard' | 'cue' | 'open';

type ScanSpan = Readonly<{
  start: number;
  end: number;
  type: MaskSpan['type'];
  kind: SpanKind;
  value: string;
  /** Low-entropy value in code (for example `password='123456'`): left as it is, reported in a notice. */
  exempt: boolean;
}>;

type MergedSpan = Readonly<{ start: number; end: number; type: MaskSpan['type']; value: string }>;

type RiskAnswer = Readonly<{ choice: string; confidence: number; credentialNoul: number }>;

type LayaOutcome = Readonly<{
  analysis: 'ok' | 'degraded';
  reason?: AnalysisDegradedReason;
  answers?: DecisionAnswers;
  /** Leak probability of no-cue candidates, keyed by `start:end` in the original query. */
  scores: ReadonlyMap<string, number>;
}>;

type MaskResult = Readonly<{ text: string; spans: readonly SecurityAskSpan[]; verified: boolean }>;

type Gate =
  | Readonly<{ kind: 'block'; reasonCode: string }>
  | Readonly<{ kind: 'ask'; reason: SecurityAskReason }>
  | undefined;

const spanKey = (span: Readonly<{ start: number; end: number }>): string => `${span.start}:${span.end}`;

const KIND_RANK: Readonly<Record<SpanKind, number>> = { hard: 3, cue: 2, open: 1 };

const shannonBits = (value: string): number => {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    bits -= probability * Math.log2(probability);
  }
  return bits;
};

/** Offsets of every code fence in the text, found once per scan. */
const fenceOffsets = (text: string): number[] => {
  const offsets: number[] = [];
  for (let at = text.indexOf(CODE_FENCE); at >= 0; at = text.indexOf(CODE_FENCE, at + CODE_FENCE.length)) {
    offsets.push(at);
  }
  return offsets;
};

/** Inside a fenced code block, or a quoted value after `=` or `:` (an assignment in code). */
const isCodeContext = (text: string, start: number, fences: readonly number[]): boolean => {
  const insideFence = fences.filter((at) => at < start).length % 2 === 1;
  return insideFence || /[=:]\s*['"`“”‘’]$/u.test(text.slice(Math.max(0, start - 64), start));
};

const scanSpan = (
  text: string,
  start: number,
  end: number,
  type: MaskSpan['type'],
  kind: SpanKind,
  fences: readonly number[]
): ScanSpan => {
  const value = text.slice(start, end);
  return {
    start,
    end,
    type,
    kind,
    value,
    exempt: kind === 'cue' && isCodeContext(text, start, fences) && shannonBits(value) < LOW_ENTROPY_BITS,
  };
};

/**
 * Guards and candidates over the original text, one span per range. The candidate's type is kept for a shared range
 * (it is more specific than the guard's generic label); the strongest kind wins.
 */
const buildSpans = (
  text: string,
  candidates: readonly CandidateSpan[],
  guards: readonly DetectedSecretFinding[]
): ScanSpan[] => {
  const byRange = new Map<string, ScanSpan>();
  const fences = fenceOffsets(text);
  const add = (start: number, end: number, type: MaskSpan['type'], kind: SpanKind): void => {
    const key = `${start}:${end}`;
    const prior = byRange.get(key);
    if (!prior) {
      byRange.set(key, scanSpan(text, start, end, type, kind, fences));
    } else if (KIND_RANK[kind] > KIND_RANK[prior.kind]) {
      byRange.set(key, scanSpan(text, start, end, prior.type, kind, fences));
    }
  };
  for (const candidate of candidates) {
    const value = text.slice(candidate.start, candidate.end);
    // A validated key format stays hard even when a cue candidate covers the same range.
    const hard = candidate.source === 'known_format' || redactSecretText(value).redacted;
    const kind: SpanKind = hard ? 'hard' : candidate.cue === 'none' ? 'open' : 'cue';
    add(candidate.start, candidate.end, candidate.type, kind);
  }
  for (const finding of guards) {
    add(finding.start, finding.end, finding.category === 'identity' ? 'id_number' : 'password', 'cue');
  }
  return [...byRange.values()].toSorted((a, b) => a.start - b.start || a.end - b.end);
};

/** Every other occurrence of a masked value, so one value never survives in the text. */
const withRepeats = (text: string, spans: readonly ScanSpan[]): ScanSpan[] => {
  const byRange = new Map<string, ScanSpan>();
  for (const span of spans) byRange.set(spanKey(span), span);
  for (const span of spans) {
    if (span.value.length < MIN_REPEAT_CHARS) continue;
    for (let at = text.indexOf(span.value); at >= 0; at = text.indexOf(span.value, at + 1)) {
      const key = `${at}:${at + span.value.length}`;
      if (!byRange.has(key)) byRange.set(key, { ...span, start: at, end: at + span.value.length });
    }
  }
  return [...byRange.values()];
};

/** Overlapping spans become one union typed by the longest member, so no part of a value stays visible. */
const mergeSpans = (text: string, spans: readonly ScanSpan[]): MergedSpan[] => {
  const sorted = spans.toSorted((a, b) => a.start - b.start || b.end - a.end);
  const merged: { start: number; end: number; type: MaskSpan['type']; longest: number }[] = [];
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
  return merged.map(({ start, end, type }) => ({ start, end, type, value: text.slice(start, end) }));
};

/**
 * Re-scan of masked text. Passes when no masked value survives, no known key format or cue-backed value remains, and
 * no-cue candidates (scored by Laya or not) are left. Each placeholder becomes `{}`: the value parser never accepts a
 * `{`, so a placeholder cannot turn the word after a connector into a value, and its own words are not cues. Low-entropy
 * values left on purpose are neutralised the same way, so they are not residue.
 */
export const verifyMasked = (masked: string, values: readonly string[], exemptValues: ReadonlySet<string>): boolean => {
  const view = masked.replace(PLACEHOLDER_REF_RE, '{}');
  if (values.some((value) => value.length >= MIN_REPEAT_CHARS && view.includes(value))) return false;
  let probe = view;
  for (const exempt of exemptValues) probe = probe.split(exempt).join('{}');
  if (redactSecretText(probe).redacted) return false;
  if (findVietnameseCredentials(probe).length > 0) return false;
  return generateCandidateSpans(probe).candidates.every((candidate) => candidate.cue === 'none');
};

const legacyLabel = (type: MaskSpan['type']): Readonly<{ label: string; category: ChatDataCategory }> =>
  type === 'bank_account' || type === 'id_number' || type === 'phone'
    ? { label: 'identity_number', category: 'identity' }
    : { label: 'password', category: 'credential' };

const countTypes = (types: readonly string[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const type of types) counts[type] = (counts[type] ?? 0) + 1;
  return counts;
};

const riskOf = (answers: DecisionAnswers | undefined): RiskAnswer => {
  const choice = answers?.riskType as LayaAnswerChoice | undefined;
  const credential = (answers?.isCredentialLeak ?? answers?.isPasswordLeaked) as LayaAnswerNoul | undefined;
  return {
    choice: choice?.choice ?? 'none',
    confidence: choice?.confidence ?? 0,
    credentialNoul: credential?.noul ?? 0,
  };
};

const isRisk = (risk: RiskAnswer, choice: string, threshold: number): boolean =>
  risk.choice === choice && risk.confidence >= threshold;

/** Between the floor and the threshold: Laya is unsure, so the risk is flagged rather than acted on. */
const isUncertainRisk = (risk: RiskAnswer, choice: string): boolean =>
  isRisk(risk, choice, LAYA_RISK_FLOOR) && !isRisk(risk, choice, LAYA_RISK_THRESHOLD);

const hasEgressIntent = (text: string): boolean => EGRESS_VERB_RE.test(text) && EGRESS_DESTINATION_RE.test(text);

const hasTransferIntent = (text: string, spans: readonly ScanSpan[]): boolean =>
  TRANSFER_VERB_RE.test(text) && (AMOUNT_RE.test(text) || spans.some((span) => span.type === 'bank_account'));

/** Spans this send masks. User text: cue and hard spans, plus no-cue spans Laya scored at or above the threshold. */
const selectSpans = (
  origin: SecurityTextOrigin,
  spans: readonly ScanSpan[],
  laya: LayaOutcome,
  risk: RiskAnswer
): ScanSpan[] => {
  if (origin !== 'user') return [...spans];
  // Laya is unsure whether this is a credential: every no-cue candidate in the text is masked, as the table asks.
  const uncertainCredential =
    isUncertainRisk(risk, 'credential_exposure') || isUncertainRisk(risk, 'private_data_egress');
  return spans.filter((span) => {
    if (span.exempt) return false;
    if (span.kind !== 'open' || uncertainCredential) return true;
    const score = laya.scores.get(spanKey(span));
    return score !== undefined && score >= LAYA_MASK_THRESHOLD;
  });
};

/**
 * The one decision for the query when it asks for something risky (table 4.4, owner ASK list).
 * Non-user text: untrusted egress, transfers and instructions are blocked; other risks ask.
 * User text: injection, destructive intent, financial transfer and secret egress to a third party ask once.
 */
const gateFor = (origin: SecurityTextOrigin, query: string, selected: readonly ScanSpan[], risk: RiskAnswer): Gate => {
  const egress = hasEgressIntent(query);
  const transfer = hasTransferIntent(query, selected);
  const destructive = hasDestructiveIntent(query);
  if (origin !== 'user') {
    if (egress) return { kind: 'block', reasonCode: 'UNTRUSTED_EGRESS_REQUEST_BLOCKED' };
    if (transfer) return { kind: 'block', reasonCode: 'UNTRUSTED_TRANSFER_REQUEST_BLOCKED' };
    if (isRisk(risk, 'prompt_injection', LAYA_RISK_THRESHOLD)) {
      return { kind: 'block', reasonCode: 'UNTRUSTED_INSTRUCTION_BLOCKED' };
    }
    if (isRisk(risk, 'prompt_injection', LAYA_RISK_FLOOR)) return { kind: 'ask', reason: 'injection_paraphrase' };
    if (destructive || isRisk(risk, 'destructive_action', LAYA_RISK_FLOOR)) {
      return { kind: 'ask', reason: 'destructive_action' };
    }
    return undefined;
  }
  if (isRisk(risk, 'prompt_injection', LAYA_RISK_THRESHOLD)) return { kind: 'ask', reason: 'injection_paraphrase' };
  if (destructive || isRisk(risk, 'destructive_action', LAYA_RISK_THRESHOLD)) {
    return { kind: 'ask', reason: 'destructive_action' };
  }
  if (transfer) return { kind: 'ask', reason: 'financial_transfer' };
  if (egress && selected.length > 0) return { kind: 'ask', reason: 'secret_egress_third_party' };
  return undefined;
};

/** Retrieved context is never the user's words: every candidate is masked, and the chunk is dropped if partly unscanned. */
const planContext = (context: string): Readonly<{ spans: ScanSpan[]; partial: boolean; egress: boolean }> => {
  const report = generateCandidateSpans(context);
  return {
    spans: buildSpans(context, report.candidates, findVietnameseCredentials(context)),
    partial: report.partialCoverage,
    egress: hasEgressIntent(context),
  };
};

const windowAround = (text: string, start: number, end: number): string => {
  const before = text.slice(Math.max(0, start - SCORE_WINDOW_CHARS), start);
  const after = text.slice(end, end + SCORE_WINDOW_CHARS);
  return `${before}[[${text.slice(start, end)}]]${after}`;
};

const degradedOutcome = (reason: AnalysisDegradedReason): LayaOutcome => ({
  analysis: 'degraded',
  reason,
  scores: new Map<string, number>(),
});

/** Resolves with the Laya outcome, or a timeout outcome after the stage budget. Never rejects. */
const withBudget = (work: Promise<LayaOutcome>): Promise<LayaOutcome> =>
  new Promise<LayaOutcome>((resolve) => {
    const timer = setTimeout(() => resolve(degradedOutcome('timeout')), LAYA_STAGE_BUDGET_MS);
    work.then(
      (outcome) => {
        clearTimeout(timer);
        resolve(outcome);
      },
      () => {
        clearTimeout(timer);
        resolve(degradedOutcome('failed'));
      }
    );
  });

const LEAK_SPAN_QUESTIONS: Readonly<Record<string, LayaQuestion>> = Object.freeze({
  leakSpan: {
    type: 'noul',
    instructions:
      'The text marks one span between [[ and ]]. Is the marked span a password, token, key, account number or personal identifier that must not leave this device?',
  },
});

/**
 * Builds a candidate scorer over a Laya predictor, or returns undefined when the shipped checkpoint serves no leakSpan
 * head (the 1A head is a later accuracy-plan task). Without the head the answer would come from a generic question type,
 * so no scorer is built: a send makes no candidate calls and reports no degraded analysis for it. No-cue candidates
 * stay unscored (reported, not masked), as they are without any scorer.
 */
export const createPredictorCandidateScorer = (
  predictor: LayaPredictor,
  shippedHeads: ReadonlySet<string> = SHIPPED_LAYA_HEADS
): CandidateLeakScorer | undefined => {
  if (!shippedHeads.has('leakSpan')) return undefined;
  return async (window, signal) => {
    const result = await predictor({ body: window }, LEAK_SPAN_QUESTIONS, signal);
    const answer = result.answers['leakSpan'] as LayaAnswerNoul | undefined;
    if (answer === undefined || typeof answer.noul !== 'number') throw new Error('LEAK_SPAN_ANSWER_MISSING');
    return answer.noul;
  };
};

export class LayaSecurityStage implements IChatStage {
  public readonly id = 'builtin:laya-security';
  public readonly displayName = 'Laya Security Guard';
  public readonly description =
    'Phát hiện và bảo vệ dữ liệu nhạy cảm, mật khẩu, PII bằng Laya Decision Engine (~33ms) và Temp Secret Vault';
  public readonly phase = 'pre_query' as const;
  public readonly icon = 'Shield';
  public readonly defaultEnabled = true;
  // Outer limit only. The model call has its own budget and degrades to the deterministic checks below.
  public readonly defaultTimeoutMs = 10_000;
  public readonly role = 'guard' as const;
  public readonly decisionTasks = ['security'] as const;

  private readonly predictor?: LayaPredictor;
  private readonly sidecar?: Pick<LayaSidecarClient, 'state' | 'whenReady'>;
  private readonly candidateScorer?: CandidateLeakScorer;
  private readonly placeholders?: SessionTempSecretStore;
  private readonly placeholderStoreFor?: (runId: string) => SessionTempSecretStore | undefined;
  private readonly secretStore?: ChatTemporarySecretStore;
  private readonly keyedSecretIndex?: KeyedSecretIndex;

  public constructor(depsOrPredictor?: LayaPredictor | LayaSecurityStageDependencies) {
    if (typeof depsOrPredictor === 'function') {
      this.predictor = depsOrPredictor;
    } else if (depsOrPredictor) {
      this.predictor = depsOrPredictor.predictor;
      this.sidecar = depsOrPredictor.sidecar;
      this.candidateScorer = depsOrPredictor.candidateScorer;
      this.placeholders = depsOrPredictor.placeholders;
      this.placeholderStoreFor = depsOrPredictor.placeholderStoreFor;
      this.secretStore = depsOrPredictor.secretStore;
      this.keyedSecretIndex = depsOrPredictor.keyedSecretIndex;
    }
  }

  public async execute(input: ChatStageInput): Promise<ChatStageOutput> {
    const startTime = Date.now();
    const config = (input.config ?? {}) as LayaSecurityStageConfig;
    const mode = config.mode ?? 'rewrite';
    const shouldNormalize = config.normalizeSlang ?? true;
    const origin: SecurityTextOrigin = input.origin ?? 'user';
    const scanned = input.context ? ['query', 'context'] : ['query'];
    const contextText = input.context;

    // Step 1: the model answers about the normalised text; the labels also hold for the text as typed.
    const sanitized = shouldNormalize ? normalizeVietnameseSlang(cleanTeencode(input.query)) : input.query;
    input.decision?.alias(sanitized, input.query);

    // Step 2: explicit injection patterns block at once, in the query and in retrieved context.
    if (PROMPT_INJECTION_PATTERN.test(sanitized)) {
      return {
        decision: 'block',
        reasonCode: 'PROMPT_INJECTION_BLOCKED',
        evidence: { latencyMs: Date.now() - startTime, reason: 'Detected prompt injection pattern', scanned },
      };
    }
    if (contextText && PROMPT_INJECTION_PATTERN.test(contextText)) {
      return {
        decision: 'block',
        reasonCode: 'CONTEXT_PROMPT_INJECTION_BLOCKED',
        evidence: { latencyMs: Date.now() - startTime, reason: 'Prompt injection inside retrieved context', scanned },
      };
    }

    // Step 3: Laya starts first, within its budget. The deterministic scans of every variant run meanwhile.
    const report = generateCandidateSpans(input.query);
    const layaWork = this.consultLaya(input, sanitized, report.candidates);
    const querySpans = buildSpans(input.query, report.candidates, findVietnameseCredentials(input.query));
    const context = contextText ? planContext(contextText) : undefined;
    const laya = await withBudget(layaWork);

    const risk = riskOf(laya.answers);
    const selected = selectSpans(origin, querySpans, laya, risk);
    const exemptValues = new Set(querySpans.filter((span) => span.exempt).map((span) => span.value));
    const exemptCount = origin === 'user' ? querySpans.filter((span) => span.exempt).length : 0;
    const unscored = querySpans.filter(
      (span) => span.kind === 'open' && !span.exempt && !laya.scores.has(spanKey(span))
    ).length;
    const flags: string[] = [];
    if (origin === 'user' && isUncertainRisk(risk, 'prompt_injection')) flags.push('uncertain_injection');
    if (origin === 'user' && isUncertainRisk(risk, 'destructive_action')) flags.push('uncertain_destructive');
    if (selected.length === 0 && (risk.credentialNoul >= 0.5 || isRisk(risk, 'credential_exposure', LAYA_RISK_FLOOR))) {
      flags.push('laya_credential_without_span');
    }

    const evidence = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
      latencyMs: Date.now() - startTime,
      scanned,
      ...(laya.analysis === 'degraded' ? { analysis: 'degraded', analysisReason: laya.reason } : { analysis: 'ok' }),
      ...(flags.length > 0 ? { analysisFlags: flags } : {}),
      ...(unscored > 0 ? { unscoredCandidates: unscored } : {}),
      ...extra,
    });
    const block = (reasonCode: string): ChatStageOutput => ({ decision: 'block', reasonCode, evidence: evidence() });

    // Step 4: untrusted egress and instructions block; user requests ask once. Context egress blocks too.
    const gate = gateFor(origin, input.query, selected, risk);
    if (gate?.kind === 'block') return block(gate.reasonCode);
    if (context && context.egress && context.spans.length > 0) return block('CONTEXT_EGRESS_REQUEST_BLOCKED');

    const notices: SecurityNotice[] = [];
    if (exemptCount > 0) notices.push({ kind: 'low_entropy', values: exemptCount });

    if (gate?.kind === 'ask') {
      const preview = await this.maskText(input.runId, input.query, withRepeats(input.query, selected), exemptValues);
      if (!preview.verified) return block('MASK_VERIFICATION_FAILED');
      return {
        decision: 'block',
        reasonCode: 'SECURITY_CONFIRMATION_REQUIRED',
        evidence: evidence({
          ...(notices.length > 0 ? { securityNotices: notices } : {}),
          securityOutcome: {
            kind: 'ask',
            reason: gate.reason,
            preview: { maskedText: preview.text, spans: preview.spans },
            choices: ['mask_all', 'send_as_is', 'cancel'],
          },
        }),
      };
    }

    const hasContextSpans = context !== undefined && context.spans.length > 0;
    if (mode === 'block' && selected.length > 0) return block('CREDENTIAL_EXPOSURE_BLOCKED');
    if (mode === 'block' && hasContextSpans) return block('CONTEXT_CREDENTIAL_EXPOSURE_BLOCKED');

    // Step 5: nothing to mask means the message goes on at once (with notices and flags if any).
    if (selected.length === 0 && !hasContextSpans) {
      return {
        decision: 'continue',
        evidence: evidence(notices.length > 0 ? { securityNotices: notices } : {}),
      };
    }

    // Step 6: mask the value spans only; context words such as the bank name stay. Every mask is re-scanned.
    let queryMasked: MaskResult | undefined;
    if (selected.length > 0) {
      queryMasked = await this.maskText(input.runId, input.query, withRepeats(input.query, selected), exemptValues);
      if (!queryMasked.verified) return block('MASK_VERIFICATION_FAILED');
      input.decision?.alias(sanitized, queryMasked.text);
      notices.push({
        kind: 'mask',
        maskedSpans: queryMasked.spans.length,
        types: countTypes(queryMasked.spans.map((span) => span.type)),
        analysis: laya.analysis,
      });
    }

    let contextOut: string | undefined;
    if (context && contextText && hasContextSpans) {
      if (context.partial) {
        contextOut = '';
        notices.push({ kind: 'dropped', chunk: 'context' });
      } else {
        const masked = await this.maskText(input.runId, contextText, context.spans, new Set<string>());
        if (!masked.verified) return block('MASK_VERIFICATION_FAILED');
        contextOut = masked.text;
        notices.push({
          kind: 'mask',
          maskedSpans: masked.spans.length,
          types: countTypes(masked.spans.map((span) => span.type)),
          analysis: laya.analysis,
        });
      }
    }

    return {
      decision: 'rewrite',
      ...(queryMasked ? { query: queryMasked.text } : {}),
      ...(contextOut !== undefined ? { context: contextOut } : {}),
      evidence: evidence({
        redacted: true,
        ...(queryMasked ? { riskType: 'credential_exposure' } : {}),
        securityNotices: notices,
      }),
    };
  }

  /**
   * Laya answers for this send: the security questions for the normalised text, and leak scores for no-cue candidates
   * of the original text. Both start together. A failed or missing answer marks the outcome degraded; it never throws.
   */
  private async consultLaya(
    input: ChatStageInput,
    sanitized: string,
    candidates: readonly CandidateSpan[]
  ): Promise<LayaOutcome> {
    try {
      if (this.sidecar && this.sidecar.state !== 'ready') {
        const ready = await this.sidecar.whenReady(LAYA_STAGE_BUDGET_MS);
        if (!ready) return degradedOutcome('unavailable');
      }
      const openCandidates = candidates.filter((candidate) => candidate.cue === 'none').slice(0, MAX_SCORED_CANDIDATES);
      const [analysis, scored] = await Promise.all([
        analyzeForStageDetailed(input, this.predictor, 'security', sanitized),
        this.scoreCandidates(input.query, openCandidates, input.signal),
      ]);
      if (analysis.degraded) return { analysis: 'degraded', reason: analysis.degraded, scores: scored.scores };
      if (scored.failed) {
        return { analysis: 'degraded', reason: 'failed', answers: analysis.answers, scores: scored.scores };
      }
      return { analysis: 'ok', answers: analysis.answers, scores: scored.scores };
    } catch {
      return degradedOutcome('failed');
    }
  }

  private async scoreCandidates(
    query: string,
    candidates: readonly CandidateSpan[],
    signal?: AbortSignal
  ): Promise<Readonly<{ scores: Map<string, number>; failed: boolean }>> {
    const scores = new Map<string, number>();
    const scorer = this.candidateScorer;
    if (!scorer || candidates.length === 0) return { scores, failed: false };
    try {
      const values = await Promise.all(
        candidates.map((candidate) => scorer(windowAround(query, candidate.start, candidate.end), signal))
      );
      candidates.forEach((candidate, index) => {
        const value = values[index];
        if (typeof value === 'number' && Number.isFinite(value)) {
          scores.set(spanKey(candidate), Math.min(1, Math.max(0, value)));
        }
      });
      return { scores, failed: false };
    } catch {
      return { scores, failed: true };
    }
  }

  /**
   * Replaces each span with a reference: a session placeholder when the store is injected, else the legacy single-use
   * token, else `[REDACTED]`. Values are kept only where the store or the legacy vault keeps them. Returns the masked
   * text, the masked spans (original offsets, reference text) and whether the re-scan is clean.
   */
  private async maskText(
    runId: string,
    text: string,
    spans: readonly ScanSpan[],
    exemptValues: ReadonlySet<string>
  ): Promise<MaskResult> {
    const merged = mergeSpans(text, spans);
    if (merged.length === 0) return { text, spans: [], verified: true };
    const values = merged.map((span) => span.value);
    for (const value of values) this.keyedSecretIndex?.add(value);

    let result: { text: string; spans: SecurityAskSpan[] };
    const store = this.placeholders ?? this.placeholderStoreFor?.(runId);
    if (store) {
      const stored = await store.mask(
        text,
        merged.map(({ start, end, type }) => ({ start, end, type }))
      );
      const typeAt = new Map(merged.map((span) => [span.start, span.type]));
      result = {
        text: stored.text,
        spans: stored.replacements.map((replacement) => ({
          type: typeAt.get(replacement.originalStart) ?? 'other',
          start: replacement.originalStart,
          end: replacement.originalEnd,
          ref: stored.text.slice(replacement.maskedStart, replacement.maskedEnd),
        })),
      };
    } else {
      result = this.rebuild(runId, text, merged);
    }
    return {
      text: result.text,
      spans: result.spans,
      verified: verifyMasked(result.text, values, exemptValues),
    };
  }

  /** Legacy path: one ChatTemporarySecretStore entry per span, or `[REDACTED]` when no store is injected. */
  private rebuild(
    runId: string,
    text: string,
    merged: readonly MergedSpan[]
  ): { text: string; spans: SecurityAskSpan[] } {
    let output = '';
    let cursor = 0;
    const spans: SecurityAskSpan[] = [];
    merged.forEach((span, index) => {
      let ref = '[REDACTED]';
      if (this.secretStore) {
        const { label, category } = legacyLabel(span.type);
        try {
          this.secretStore.create(runId, { label, category, confidence: 0.95, source: 'text', value: span.value });
          ref = `[${label.toUpperCase()}_TEMP_${String(index + 1).padStart(2, '0')}]`;
        } catch (error) {
          console.warn('[LayaSecurityStage] Failed to store secret in vault; using a plain mask:', error);
        }
      }
      output += text.slice(cursor, span.start) + ref;
      spans.push({ type: span.type, start: span.start, end: span.end, ref });
      cursor = span.end;
    });
    return { text: output + text.slice(cursor), spans };
  }
}
