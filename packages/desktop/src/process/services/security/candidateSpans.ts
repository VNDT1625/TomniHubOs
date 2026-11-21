/**
 * Candidate secret-span generator for the local security pre-flight (Laya accuracy plan sections 4.1, 4.2 step 3
 * and 4.7; task AP-13).
 *
 * generateCandidateSpans proposes every span that may hold a secret or a private identifier. It is deterministic,
 * local and recall-oriented: Laya, or a later deterministic rule, decides which candidates to mask. Candidates carry
 * ORIGINAL UTF-16 offsets and a type hint, never the value text, so a report can be logged or serialised without
 * leaking a secret.
 *
 * Sources: a cue word followed by a value (every variant from expandVariants, mapped back to original offsets),
 * known key formats, digit runs near bank, identity or phone cues, and high-entropy unlabelled tokens. The whole text
 * is always scanned. The report also lists scan windows of about one Laya read (head, tail, and around candidates);
 * a candidate outside the window budget is reported as uncovered, never dropped.
 */
import { expandVariants, type TextVariant, type VariantId } from './variantExpander';

export type CandidateSecretType =
  | 'password'
  | 'api_key'
  | 'token'
  | 'bank_account'
  | 'id_number'
  | 'phone'
  | 'private_key'
  | 'connection_string'
  | 'generic_high_entropy';

/**
 * strong: an explicit cue word, a connector after an ambiguous cue, or a known key format.
 * weak: an ambiguous cue word with no connector, or a digit run near a weak cue.
 * none: no cue at all (digit shape or entropy only).
 */
export type CandidateCueStrength = 'strong' | 'weak' | 'none';

export type CandidateSource = 'cue_value' | 'known_format' | 'digit_run' | 'entropy';

/** One candidate. `start` is inclusive and `end` exclusive, both in original UTF-16 code units. No value text. */
export type CandidateSpan = Readonly<{
  start: number;
  end: number;
  type: CandidateSecretType;
  cue: CandidateCueStrength;
  /** The variant whose cue or pattern produced the candidate. Known formats, digit runs and entropy use 'original'. */
  variant: VariantId;
  source: CandidateSource;
}>;

/** A scan window over the original text. `candidateIndexes` refers to the candidates array of the report. */
export type CandidateWindow = Readonly<{
  start: number;
  end: number;
  candidateIndexes: readonly number[];
}>;

export type CandidateSpanOptions = Readonly<{
  /** Window size in UTF-16 code units. Default 1,024 (about one Laya read). */
  windowChars?: number;
  /** Maximum windows planned for one text. Default 4 (the interactive window budget in plan section 4.2). */
  maxWindows?: number;
}>;

export type CandidateSpanReport = Readonly<{
  candidates: readonly CandidateSpan[];
  windows: readonly CandidateWindow[];
  /** Candidates not fully inside any window. They still count for the deterministic floor. */
  uncoveredCandidateIndexes: readonly number[];
  partialCoverage: boolean;
}>;

export const DEFAULT_WINDOW_CHARS = 1024;
export const DEFAULT_MAX_WINDOWS = 4;
export const MIN_WINDOW_CHARS = 64;
export const MAX_WINDOW_CHARS = 8192;
export const MAX_WINDOWS_LIMIT = 16;

type CueFamily = Readonly<{ type: CandidateSecretType; explicit: boolean; pattern: RegExp }>;

type KnownFormat = Readonly<{ type: CandidateSecretType; pattern: RegExp }>;

type WindowRange = Readonly<{ start: number; end: number }>;

type ParsedValue = Readonly<{ start: number; end: number; value: string; hasConnector: boolean; glued: boolean }>;

type CueHit = Readonly<{ type: CandidateSecretType; explicit: boolean; distance: number }>;

type MutableWindow = { start: number; end: number; candidateIndexes: number[] };

type PlannedWindows = Readonly<{
  windows: readonly CandidateWindow[];
  uncoveredCandidateIndexes: readonly number[];
  partialCoverage: boolean;
}>;

const MAX_FILLER_WORDS = 5;
/** Optional whitespace, then an optional connector ("là", "is", ":", "=", ":=", "=>", "->", "→"), then whitespace. */
const CONNECTOR_RE = /\s*(?:(?:là|la|is)(?![\p{L}\p{N}])|:=|=>|->|→|:|=)\s*/iuy;
const LEAD_RE = /\s*/uy;
const QUOTE_RE = /["'`“”‘’]?/uy;
const VALUE_RE = /[^\s"'`“”‘’<>(){}\[\],;，。]{1,256}/uy;
const TRAILING_PUNCT_RE = /[.?:…]+$/u;
/** One digit group after a space: the continuation of a spaced number such as "0912 345 678". */
const DIGIT_GROUP_RE = / [0-9]{2,6}(?![\p{L}\p{N}])/uy;
const DIGIT_TAIL_RE = /(?:^|\s)\+?[0-9]+$/u;
const MAX_DIGIT_GROUPS = 4;

const MASK_RE = /^[*•·xX#?._-]{3,}$/u;
const TEMPLATE_RE = /^[<\[{$]/u;
const PLACEHOLDER_RE = /your|example|sample|placeholder|dummy|changeme|redacted|replace|điền|xxxx/iu;
const DIGIT_RE = /[0-9]/;
const NON_ALNUM_RE = /[^\p{L}\p{N}]/u;
const UPPER_RE = /\p{Lu}/u;
const LOWER_RE = /\p{Ll}/u;

/** Cue families. Explicit cue words are strong on their own; ambiguous ones need a connector or a value shape. */
const CUE_FAMILIES: readonly CueFamily[] = [
  {
    type: 'private_key',
    explicit: true,
    pattern: /(?<![\p{L}\p{N}])(?:private[\s_-]*key|khóa\s*riêng|khoa\s*rieng|ssh[\s_-]*key)(?!\p{L})/giu,
  },
  {
    type: 'api_key',
    explicit: true,
    pattern:
      /(?<![\p{L}\p{N}])(?:api[\s_-]*key|secret[\s_-]*key|access[\s_-]*key|client[\s_-]*secret|khóa\s*bí\s*mật|khoa\s*bi\s*mat)(?!\p{L})/giu,
  },
  { type: 'api_key', explicit: false, pattern: /(?<![\p{L}\p{N}])(?:key|secret|khóa|khoa)(?!\p{L})/giu },
  {
    type: 'connection_string',
    explicit: true,
    pattern:
      /(?<![\p{L}\p{N}])(?:connection[\s_-]*string|chuỗi\s*kết\s*nối|chuoi\s*ket\s*noi|database[\s_-]*url|db[\s_-]*url|dsn)(?!\p{L})/giu,
  },
  {
    type: 'token',
    explicit: true,
    pattern:
      /(?<![\p{L}\p{N}])(?:access[\s_-]*token|auth[\s_-]*token|refresh[\s_-]*token|bearer|otp|mã\s*xác\s*thực|ma\s*xac\s*thuc|mã\s*xác\s*nhận|ma\s*xac\s*nhan)(?!\p{L})/giu,
  },
  { type: 'token', explicit: false, pattern: /(?<![\p{L}\p{N}])token(?!\p{L})/giu },
  {
    type: 'password',
    explicit: true,
    pattern:
      /(?<![\p{L}\p{N}])(?:mật\s*khẩu|mat\s*khau|matkhau|mật\s*mã|mat\s*ma|mã\s*pin|ma\s*pin|mapin|password|passwd|passcode|pass\s*code)(?!\p{L})/giu,
  },
  { type: 'password', explicit: false, pattern: /(?<![\p{L}\p{N}])(?:pass|pwd|pw|mk|pin)(?!\p{L})/giu },
  {
    type: 'bank_account',
    explicit: true,
    pattern:
      /(?<![\p{L}\p{N}])(?:số\s*tài\s*khoản|so\s*tai\s*khoan|tài\s*khoản|tai\s*khoan|số\s*thẻ|số\s*tk|so\s*tk|stk|vcb|techcombank|mbbank|mb\s*bank|bidv|vietinbank|agribank|vpbank|tpbank|sacombank|acb|iban|card\s*number|account\s*(?:no|number|num))(?!\p{L})/giu,
  },
  { type: 'bank_account', explicit: false, pattern: /(?<![\p{L}\p{N}])(?:tk|acc|account|thẻ|card)(?!\p{L})/giu },
  {
    type: 'id_number',
    explicit: true,
    pattern:
      /(?<![\p{L}\p{N}])(?:căn\s*cước(?:\s*công\s*dân)?|can\s*cuoc(?:\s*cong\s*dan)?|cccd|cmnd|chứng\s*minh(?:\s*nhân\s*dân|\s*thư)?|chung\s*minh(?:\s*nhan\s*dan|\s*thu)?|hộ\s*chiếu|ho\s*chieu|passport|số\s*định\s*danh|so\s*dinh\s*danh)(?!\p{L})/giu,
  },
  {
    type: 'phone',
    explicit: true,
    pattern:
      /(?<![\p{L}\p{N}])(?:số\s*điện\s*thoại|so\s*dien\s*thoai|điện\s*thoại|dien\s*thoai|số\s*di\s*động|so\s*di\s*dong|sđt|sdt|phone|mobile)(?!\p{L})/giu,
  },
  { type: 'phone', explicit: false, pattern: /(?<![\p{L}\p{N}])(?:đt|dt|di\s*động|di\s*dong)(?!\p{L})/giu },
];

/** Known key formats. Each match is a candidate with strong cue. Matched on the original text only. */
const KNOWN_FORMATS: readonly KnownFormat[] = [
  {
    type: 'private_key',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----(?:[\s\S]{0,8192}?-----END [A-Z0-9 ]*PRIVATE KEY-----|[\s\S]{0,8192})/g,
  },
  { type: 'token', pattern: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g },
  { type: 'api_key', pattern: /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/g },
  { type: 'token', pattern: /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { type: 'api_key', pattern: /(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[0-9A-Z]{16}(?![A-Za-z0-9])/g },
  { type: 'api_key', pattern: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}/g },
  { type: 'token', pattern: /(?<![A-Za-z0-9])xox[abposr]-[0-9A-Za-z-]{10,}/g },
  { type: 'api_key', pattern: /(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[0-9A-Za-z]{10,}/g },
  { type: 'token', pattern: /(?<=\bbearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi },
  {
    type: 'connection_string',
    pattern: /(?<![A-Za-z0-9+.-])(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|sqlserver):\/\/(?=[^\s"'<>`]*@)[^\s"'<>`]{4,512}/gi,
  },
];

/** A digit run of 8 to 19 digits, with single spaces, dots or hyphens between digits. */
const DIGIT_RUN_RE = /(?<![\p{L}\p{N}])\+?[0-9](?:[ .-]?[0-9]){7,18}(?![\p{L}\p{N}])/gu;
const PHONE_SHAPE_RE = /^(?:84|0)[35789][0-9]{8}$/;
const DIGIT_CUE_SCOPE_BEFORE = 64;
const DIGIT_CUE_SCOPE_AFTER = 32;

const ENTROPY_TOKEN_RE = /[A-Za-z0-9_+\/=-]{16,}/g;
const ENTROPY_MIN_BITS = 3.2;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Common words that are never a value on their own (Vietnamese, English and code keywords). Folded forms are added. */
const STOPWORD_SOURCE = [
  'cái', 'con', 'thằng', 'đứa', 'này', 'kia', 'đó', 'quá', 'lag', 'đơ', 'nào', 'gì', 'gi', 'ở', 'đâu', 'không',
  'khong', 'có', 'co', 'là', 'la', 'của', 'cua', 'và', 'hay', 'hoặc', 'nhé', 'nha', 'ạ', 'ơi', 'với', 'rồi', 'đã',
  'sẽ', 'sao', 'bị', 'được', 'thì', 'mà', 'lắm', 'nữa', 'mới', 'cũ', 'nhỉ', 'vậy', 'thôi', 'đi', 'lại', 'khoản',
  'khóa', 'khoa', 'tài', 'ngân', 'hàng', 'mạnh', 'yếu', 'định', 'kỳ', 'người', 'khác', 'app', 'zalo', 'facebook',
  'gmail', 'google', 'telegram', 'wifi', 'icloud', 'email', 'bank', 'acc', 'tk', 'a', 'an', 'the', 'is', 'are', 'to',
  'of', 'for', 'with', 'my', 'your', 'here', 'not', 'this', 'that', 'it', 'string', 'number', 'boolean', 'null',
  'undefined', 'true', 'false', 'process', 'env', 'value', 'input', 'field', 'text', 'type', 'name', 'example',
  'manager', 'policy', 'command', 'required', 'optional', 'hidden', 'default',
];

const foldForm = (word: string): string =>
  word.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd').toLowerCase();

const STOPWORDS: ReadonlySet<string> = new Set(STOPWORD_SOURCE.flatMap((word) => [word, foldForm(word)]));

/** Bank and platform names. After a cue they are context ("stk vcb X"), and they are never a candidate value. */
const BANK_PLATFORM_CONTEXT: readonly string[] = [
  'vcb', 'vietcombank', 'agribank', 'techcombank', 'tcb', 'mbbank', 'mb bank', 'mb', 'bidv', 'vietinbank', 'vpbank',
  'tpbank', 'sacombank', 'acb', 'momo', 'zalo', 'facebook', 'fb', 'gmail', 'google', 'email', 'telegram', 'tele',
  'icloud', 'wifi', 'wi-fi', 'app', 'acc', 'tk', 'bank', 'ngân hàng', 'tài khoản', 'account',
];

/** Places, possessives and short filler words between a cue and its value ("pass wifi quán: X", "wifi nhà tôi là X"). */
const FILLER_CONTEXT: readonly string[] = [
  'của tôi', 'của mình', 'của em', 'của anh', 'của chị', 'của bạn', 'của', 'cho', 'tôi', 'tui', 'mình', 'em', 'anh',
  'chị', 'bạn', 'nhà', 'quán', 'máy', 'văn phòng', 'cửa hàng', 'laptop',
];

/** Context words are never a value. Each entry is matched with its accented and its folded form. */
const CONTEXT_WORDS: readonly string[] = [...BANK_PLATFORM_CONTEXT, ...FILLER_CONTEXT];
const CONTEXT_VALUE_WORDS: ReadonlySet<string> = new Set(
  CONTEXT_WORDS.flatMap((word) => [word.toLowerCase(), foldForm(word)])
);

/** Regex source for a list of phrases: longest first, spaces match any run of whitespace, regex characters escaped. */
const phraseAlternation = (phrases: readonly string[]): string =>
  Array.from(new Set(phrases.flatMap((phrase) => [phrase, foldForm(phrase)])))
    .sort((a, b) => b.length - a.length)
    .map((phrase) => phrase.split(/\s+/u).map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('\\s+'))
    .join('|');

/** Filler words that may sit between a cue and its value. Context words are skipped before the connector. */
const FILLER_RE = new RegExp(`\\s+(?:${phraseAlternation(CONTEXT_WORDS)})(?![\\p{L}\\p{N}])`, 'iuy');

const CUE_RANK: Readonly<Record<CandidateCueStrength, number>> = { strong: 2, weak: 1, none: 0 };
const VARIANT_ORDER: Readonly<Record<VariantId, number>> = {
  original: 0,
  teencode: 1,
  folded: 2,
  expanded: 3,
  folded_expanded: 4,
  collapsed: 5,
};

const DIGIT_FAMILIES: readonly CueFamily[] = CUE_FAMILIES.filter(
  (family) => family.type === 'bank_account' || family.type === 'id_number' || family.type === 'phone'
);

/** Runs a sticky pattern at an index and returns the matched text, or null. */
const matchAt = (pattern: RegExp, text: string, index: number): string | null => {
  pattern.lastIndex = index;
  return pattern.exec(text)?.[0] ?? null;
};

/** Parses the value that follows a cue: optional fillers, optional connector and quote, then one value token. */
const parseValueAfterCue = (text: string, cueEnd: number): ParsedValue | null => {
  let pos = cueEnd;
  for (let round = 0; round < MAX_FILLER_WORDS; round += 1) {
    const filler = matchAt(FILLER_RE, text, pos);
    if (filler === null) break;
    pos += filler.length;
  }
  // A quoted key ("password": "X") closes its quote before the connector.
  pos += matchAt(QUOTE_RE, text, pos)?.length ?? 0;
  const connector = matchAt(CONNECTOR_RE, text, pos);
  if (connector !== null) pos += connector.length;
  else pos += matchAt(LEAD_RE, text, pos)?.length ?? 0;
  pos += matchAt(QUOTE_RE, text, pos)?.length ?? 0;

  const valueStart = pos;
  const token = matchAt(VALUE_RE, text, valueStart);
  if (token === null) return null;
  const trimmed = token.replace(TRAILING_PUNCT_RE, '');
  if (trimmed.length === 0) return null;
  let end = valueStart + trimmed.length;
  for (let group = 0; group < MAX_DIGIT_GROUPS; group += 1) {
    if (!DIGIT_TAIL_RE.test(text.slice(valueStart, end))) break;
    const next = matchAt(DIGIT_GROUP_RE, text, end);
    if (next === null) break;
    end += next.length;
  }
  return {
    start: valueStart,
    end,
    value: text.slice(valueStart, end),
    hasConnector: connector !== null,
    glued: valueStart === cueEnd,
  };
};

/**
 * Decides whether a parsed value is plausibly a secret. Placeholders, masks and common words are rejected. A glued
 * value (no space, connector or quote) must contain a digit. Ambiguous cues need a digit or a connector.
 */
const acceptValue = (value: string, hasConnector: boolean, explicit: boolean, glued: boolean): boolean => {
  if (CONTEXT_VALUE_WORDS.has(value.toLowerCase())) return false;
  if (value.length < 3 || MASK_RE.test(value) || TEMPLATE_RE.test(value) || PLACEHOLDER_RE.test(value)) return false;
  const hasDigit = DIGIT_RE.test(value);
  if (!hasDigit && STOPWORDS.has(value.toLowerCase())) return false;
  if (glued) return hasDigit;
  if (hasDigit) return value.length >= (explicit || hasConnector ? 4 : 6);
  if (hasConnector) return value.length >= 4;
  if (!explicit || value.length < 4) return false;
  if (value.length >= 6) return true;
  return NON_ALNUM_RE.test(value) || (UPPER_RE.test(value) && LOWER_RE.test(value));
};

const collectCueCandidates = (variant: TextVariant, out: CandidateSpan[]): void => {
  for (const family of CUE_FAMILIES) {
    for (const match of variant.text.matchAll(family.pattern)) {
      const parsed = parseValueAfterCue(variant.text, (match.index ?? 0) + match[0].length);
      if (parsed === null || !acceptValue(parsed.value, parsed.hasConnector, family.explicit, parsed.glued)) continue;
      const first = variant.spanMap[parsed.start];
      const last = variant.spanMap[parsed.end - 1];
      if (first === undefined || last === undefined) continue;
      out.push({
        start: first.start,
        end: last.end,
        type: family.type,
        cue: family.explicit || parsed.hasConnector ? 'strong' : 'weak',
        variant: variant.id,
        source: 'cue_value',
      });
    }
  }
};

const collectKnownFormats = (text: string, out: CandidateSpan[]): void => {
  for (const format of KNOWN_FORMATS) {
    for (const match of text.matchAll(format.pattern)) {
      const start = match.index ?? 0;
      out.push({
        start,
        end: start + match[0].length,
        type: format.type,
        cue: 'strong',
        variant: 'original',
        source: 'known_format',
      });
    }
  }
};

const clauseBefore = (scope: string): string => {
  const newline = scope.lastIndexOf('\n');
  return newline >= 0 ? scope.slice(newline + 1) : scope;
};

const clauseAfter = (scope: string): string => {
  const newline = scope.indexOf('\n');
  return newline >= 0 ? scope.slice(0, newline) : scope;
};

/** The nearest bank, identity or phone cue in the same line: up to 64 characters before or 32 after the run. */
const nearestDigitCue = (text: string, start: number, end: number): CueHit | null => {
  const before = clauseBefore(text.slice(Math.max(0, start - DIGIT_CUE_SCOPE_BEFORE), start));
  const after = clauseAfter(text.slice(end, end + DIGIT_CUE_SCOPE_AFTER));
  let best: CueHit | null = null;
  for (const family of DIGIT_FAMILIES) {
    let distance = Number.POSITIVE_INFINITY;
    for (const match of before.matchAll(family.pattern)) {
      distance = Math.min(distance, before.length - ((match.index ?? 0) + match[0].length));
    }
    const forward = after.search(family.pattern);
    if (forward >= 0) distance = Math.min(distance, forward);
    if (distance !== Number.POSITIVE_INFINITY && (best === null || distance < best.distance)) {
      best = { type: family.type, explicit: family.explicit, distance };
    }
  }
  return best;
};

const digitsFit = (type: CandidateSecretType, digitCount: number): boolean => {
  if (type === 'bank_account') return digitCount >= 8 && digitCount <= 19;
  if (type === 'id_number') return digitCount >= 9 && digitCount <= 12;
  if (type === 'phone') return digitCount >= 9 && digitCount <= 11;
  return false;
};

const collectDigitRuns = (text: string, out: CandidateSpan[]): void => {
  for (const match of text.matchAll(DIGIT_RUN_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    const digits = match[0].replace(/[^0-9]/g, '');
    const cue = nearestDigitCue(text, start, end);
    if (cue !== null) {
      if (digitsFit(cue.type, digits.length)) {
        out.push({
          start,
          end,
          type: cue.type,
          cue: cue.explicit ? 'strong' : 'weak',
          variant: 'original',
          source: 'digit_run',
        });
      }
      continue;
    }
    if (PHONE_SHAPE_RE.test(digits)) {
      out.push({ start, end, type: 'phone', cue: 'none', variant: 'original', source: 'digit_run' });
    }
  }
};

const shannonBits = (token: string): number => {
  const counts = new Map<string, number>();
  for (const char of token) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const probability = count / token.length;
    bits -= probability * Math.log2(probability);
  }
  return bits;
};

/** An unlabelled token that looks random: letters and digits, not a UUID or a path, and high entropy. */
const looksRandom = (token: string): boolean => {
  if (!/[A-Za-z]/.test(token) || !DIGIT_RE.test(token)) return false;
  if (UUID_RE.test(token) || token.split('/').length > 2) return false;
  return shannonBits(token) >= ENTROPY_MIN_BITS;
};

/** Adds entropy candidates for tokens not already covered by a cue, format or digit candidate. */
const collectEntropyTokens = (text: string, found: CandidateSpan[]): void => {
  const covered = new Uint8Array(text.length);
  for (const candidate of found) covered.fill(1, candidate.start, candidate.end);
  for (const match of text.matchAll(ENTROPY_TOKEN_RE)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (covered.subarray(start, end).includes(1) || !looksRandom(match[0])) continue;
    found.push({ start, end, type: 'generic_high_entropy', cue: 'none', variant: 'original', source: 'entropy' });
  }
};

/** Exact-range duplicates collapse to the strongest cue, then the earliest variant. Output is sorted by offset. */
const dedupeCandidates = (found: readonly CandidateSpan[]): CandidateSpan[] => {
  const best = new Map<string, CandidateSpan>();
  for (const candidate of found) {
    const key = `${candidate.start}:${candidate.end}`;
    const prior = best.get(key);
    if (prior === undefined || rankOf(candidate) > rankOf(prior)) best.set(key, candidate);
  }
  return Array.from(best.values()).sort((a, b) => a.start - b.start || a.end - b.end);
};

const rankOf = (candidate: CandidateSpan): number => CUE_RANK[candidate.cue] * 10 - VARIANT_ORDER[candidate.variant];

const validateOptions = (windowChars: number, maxWindows: number): void => {
  if (!Number.isInteger(windowChars) || windowChars < MIN_WINDOW_CHARS || windowChars > MAX_WINDOW_CHARS) {
    throw new RangeError(`windowChars must be an integer from ${MIN_WINDOW_CHARS} to ${MAX_WINDOW_CHARS}.`);
  }
  if (!Number.isInteger(maxWindows) || maxWindows < 1 || maxWindows > MAX_WINDOWS_LIMIT) {
    throw new RangeError(`maxWindows must be an integer from 1 to ${MAX_WINDOWS_LIMIT}.`);
  }
}

/**
 * Plans scan windows. Short text gets one window. Longer text gets a head window, a tail window, and windows centred
 * on the strongest candidates until the budget is spent. A candidate not fully inside a window is reported uncovered.
 */
const planWindows = (
  length: number,
  candidates: readonly CandidateSpan[],
  windowChars: number,
  maxWindows: number
): PlannedWindows => {
  const allIndexes = candidates.map((_candidate, index) => index);
  if (length <= windowChars) {
    return { windows: [{ start: 0, end: length, candidateIndexes: allIndexes }], uncoveredCandidateIndexes: [], partialCoverage: false };
  }

  const ranges: WindowRange[] = [];
  const addWindow = (anchor: number): void => {
    const start = Math.min(Math.max(anchor, 0), length - windowChars);
    ranges.push({ start, end: start + windowChars });
  };
  addWindow(0);
  if (maxWindows > 1) addWindow(length - windowChars);

  const byPriority = [...allIndexes].sort(
    (a, b) => CUE_RANK[candidates[b].cue] - CUE_RANK[candidates[a].cue] || a - b
  );
  for (const index of byPriority) {
    if (ranges.length >= maxWindows) break;
    const candidate = candidates[index];
    const inside = ranges.some((range) => range.start <= candidate.start && candidate.end <= range.end);
    if (inside || candidate.end - candidate.start > windowChars) continue;
    addWindow(Math.floor((candidate.start + candidate.end - windowChars) / 2));
  }

  const windows: MutableWindow[] = ranges.map((range): MutableWindow => ({ start: range.start, end: range.end, candidateIndexes: [] }));
  const uncoveredCandidateIndexes: number[] = [];
  candidates.forEach((candidate, index) => {
    const owners = windows.filter((window) => window.start <= candidate.start && candidate.end <= window.end);
    if (owners.length === 0) uncoveredCandidateIndexes.push(index);
    for (const owner of owners) owner.candidateIndexes.push(index);
  });
  return { windows, uncoveredCandidateIndexes, partialCoverage: uncoveredCandidateIndexes.length > 0 };
};

/**
 * Proposes candidate secret spans for one text. Deterministic and local; no model is called.
 *
 * @param text Input text. Offsets in the result index into this string.
 * @param options Window size and count. Defaults suit one Laya read of about 1,024 characters.
 * @returns Sorted candidates with original offsets, scan windows, and the uncovered candidate indexes.
 * @throws RangeError when an option is out of range.
 */
export const generateCandidateSpans = (text: string, options: CandidateSpanOptions = {}): CandidateSpanReport => {
  const windowChars = options.windowChars ?? DEFAULT_WINDOW_CHARS;
  const maxWindows = options.maxWindows ?? DEFAULT_MAX_WINDOWS;
  validateOptions(windowChars, maxWindows);
  if (text.length === 0) {
    return { candidates: [], windows: [], uncoveredCandidateIndexes: [], partialCoverage: false };
  }

  const found: CandidateSpan[] = [];
  for (const variant of expandVariants(text).variants) collectCueCandidates(variant, found);
  collectKnownFormats(text, found);
  collectDigitRuns(text, found);
  collectEntropyTokens(text, found);

  const candidates = dedupeCandidates(found);
  const plan = planWindows(text.length, candidates, windowChars, maxWindows);
  return { candidates, ...plan };
};
