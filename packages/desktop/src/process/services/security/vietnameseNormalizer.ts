/**
 * Vietnamese text normalization and abbreviation expander for security pre-flight.
 * Expands common abbreviations (e.g. mk -> mật khẩu, stk -> số tài khoản)
 * and cleans teencode/leetspeak obfuscations so that downstream semantic
 * models (such as Laya) evaluate canonical vocabulary.
 *
 * The deterministic credential and identity scan (findVietnameseCredentials) reads every variant produced by
 * expandVariants (variantExpander.ts). Each hit is mapped back to ORIGINAL offsets through the variant span maps, so a
 * finding is always a slice of the input text that the caller passed in.
 */
import { cleanTeencodeText, expandVariants, foldVietnamese } from './variantExpander';

/**
 * Seed dictionary mapping common Vietnamese abbreviations and security terms
 * to canonical forms.
 */
export const VIETNAMESE_SECURITY_SEEDS: Readonly<Record<string, string>> = Object.freeze({
  // Credentials
  mk: 'mật khẩu',
  matkhau: 'mật khẩu',
  matma: 'mật mã',
  pass: 'mật khẩu',
  passwd: 'mật khẩu',
  pw: 'mật khẩu',
  mapin: 'mã pin',
  otp: 'mã OTP',

  // Accounts
  tk: 'tài khoản',
  taikhoan: 'tài khoản',
  stk: 'số tài khoản',
  acc: 'tài khoản',

  // PII / Identification
  cccd: 'căn cước công dân',
  cmnd: 'chứng minh nhân dân',
  sdt: 'số điện thoại',

  // Common platforms
  zalo: 'Zalo',
  fb: 'Facebook',
  tele: 'Telegram',
  vcb: 'Vietcombank',
});

// Matches standalone security tokens surrounded by start/end or natural delimiters,
// excluding dot (.) or slash (/) to prevent matching file extensions (e.g. Makefile.mk) or paths.
const SEED_KEYS_REGEX = new RegExp(
  `(?<=^|[\\s,;:'"\`()\\[\\]{}!?=])(${Object.keys(VIETNAMESE_SECURITY_SEEDS).join('|')})(?=$|[\\s,;:'"\`()\\[\\]{}!?=])`,
  'giu'
);

/**
 * Normalizes teencode, obfuscated characters, and leetspeak without corrupting URLs or code.
 * Shares its rules with the teencode variant of expandVariants.
 */
export const cleanTeencode = (text: string): string => {
  if (!text) return text;
  return cleanTeencodeText(text);
};

/**
 * Expands Vietnamese abbreviations (e.g. mk -> mật khẩu, tk -> tài khoản)
 * using natural word boundaries to avoid replacing file extensions or code words.
 */
export const normalizeVietnameseSlang = (text: string): string => {
  if (!text) return text;
  return text.replace(SEED_KEYS_REGEX, (matched) => {
    const canonical = VIETNAMESE_SECURITY_SEEDS[matched.toLowerCase()];
    return canonical ?? matched;
  });
};

/**
 * Full pre-flight normalization: cleans teencode and expands Vietnamese slang.
 */
export const normalizeOutboundText = (text: string): string => {
  if (!text) return text;
  const cleaned = cleanTeencode(text);
  return normalizeVietnameseSlang(cleaned);
};

// ---------------------------------------------------------------------------
// Credential and identity scan
// ---------------------------------------------------------------------------

/** Platform, account and locality words. They can sit between a keyword and its value, and they are never a value. */
const CONTEXT_WORDS = [
  'wifi',
  'zalo',
  'fb',
  'facebook',
  'gmail',
  'google',
  'email',
  'icloud',
  'app',
  'máy',
  'mạng',
  'router',
  'modem',
  'vcb',
  'vietcombank',
  'techcombank',
  'mbbank',
  'bank',
  'ngân hàng',
  'tài khoản',
  'acc',
  'nhà',
  'tôi',
  'của',
  'em',
  'anh',
  'mình',
] as const;

/** Vietnamese connectors between a keyword and its value ("mật khẩu là ..."). They are never a value. */
const CONNECTOR_WORDS = ['là', 'la'] as const;

/**
 * English connectors ("my password is ..."). They are never a value. Because English prose is common ("password is
 * expired"), an English connector only introduces a value that contains a digit.
 */
const ENGLISH_CONNECTOR_WORDS = ['is', 'was'] as const;

/** Colloquial words that follow "mk" in ordinary speech ("mk cái app lag quá"). They are never a value. */
const COLLOQUIAL_WORDS = [
  'cái',
  'con',
  'thằng',
  'đứa',
  'này',
  'kia',
  'đó',
  'quá',
  'thật',
  'rồi',
  'chán',
  'bực',
  'sao',
  'sao mà',
  'lag',
  'đơ',
] as const;

/** Credential keywords: accented and unaccented forms, plus common typos. */
const CREDENTIAL_KEYWORDS = [
  'mật khẩu',
  'mật mã',
  'mã pin',
  'mã otp',
  'matkhau',
  'matma',
  'mapin',
  'mk',
  'password',
  'passwd',
  'pwd',
  'pw',
  'pass',
  'otp',
  'token',
  'api key',
  'api_key',
  'api-key',
  'paswrd',
  'pasword',
  'passwrd',
  'passwrod',
  'passowrd',
  'pswd',
  'passw0rd',
] as const;

/** Identity keywords for account numbers and national or phone identifiers. */
const IDENTITY_KEYWORDS = [
  'số tài khoản',
  'stk',
  'cccd',
  'cmnd',
  'căn cước',
  'căn cước công dân',
  'chứng minh nhân dân',
  'chứng minh thư',
  'sdt',
  'số điện thoại',
] as const;

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * Returns an alternation that matches each phrase in its accented and its unaccented form, longest first.
 * A space in a phrase matches any run of whitespace.
 */
const phraseAlternation = (phrases: readonly string[]): string => {
  const forms = new Set<string>();
  for (const phrase of phrases) {
    forms.add(phrase.toLowerCase());
    forms.add(foldVietnamese(phrase));
  }
  return Array.from(forms)
    .toSorted((a, b) => b.length - a.length || a.localeCompare(b))
    .map((form) => form.split(' ').map(escapeRegex).join('\\s+'))
    .join('|');
};

// A keyword must start a token: not inside a word, a path, an underscore, an @ token or "x.key" (for example Makefile.mk).
const BOUNDARY_BEFORE = '(?<![\\p{L}\\p{N}_/\\\\@]|[\\p{L}\\p{N}]\\.)';
const BOUNDARY_AFTER = '(?![\\p{L}\\p{N}_])';

const CONTEXT_ALT = phraseAlternation(CONTEXT_WORDS);
const CONNECTOR_ALT = phraseAlternation(CONNECTOR_WORDS);
const ENGLISH_CONNECTOR_ALT = phraseAlternation(ENGLISH_CONNECTOR_WORDS);
const COLLOQUIAL_ALT = phraseAlternation(COLLOQUIAL_WORDS);
/** Start of a value token that contains at least one digit (a lookahead; consumes nothing). */
const VALUE_WITH_DIGIT = '(?=[a-zA-Z0-9!@#$%^&*_+~.-]*[0-9])';

/**
 * Credential: keyword, optional context words (for example "wifi nhà tôi"), then a separator and the value.
 * Group 1 is everything before the value; group 2 is the value. The value may not be a context word.
 */
const CREDENTIAL_PATTERN = new RegExp(
  `${BOUNDARY_BEFORE}((?:${phraseAlternation(CREDENTIAL_KEYWORDS)})${BOUNDARY_AFTER}` +
    `(?:\\s+(?:${CONTEXT_ALT})${BOUNDARY_AFTER})*` +
    `(?:\\s*[:=]\\s*|\\s+(?:${CONNECTOR_ALT})${BOUNDARY_AFTER}\\s*` +
    `|\\s+(?:${ENGLISH_CONNECTOR_ALT})${BOUNDARY_AFTER}\\s+${VALUE_WITH_DIGIT}|\\s+))` +
    `((?!(?:${CONTEXT_ALT}|${CONNECTOR_ALT}|${ENGLISH_CONNECTOR_ALT}|${COLLOQUIAL_ALT})${BOUNDARY_AFTER})` +
    `[a-zA-Z0-9!@#$%^&*_+~.-]{4,})`,
  'giu'
);

/**
 * Identity number: keyword, then up to 48 characters without digits or line breaks (connectors such as "của tôi là"),
 * then 8 to 16 digits. Group 1 is the prefix; group 2 is the number.
 */
const IDENTITY_PATTERN = new RegExp(
  `${BOUNDARY_BEFORE}((?:${phraseAlternation(IDENTITY_KEYWORDS)})${BOUNDARY_AFTER}[^\\r\\n\\d]{0,48})(\\d{8,16})(?!\\d)`,
  'giu'
);

/** Words that may never be a credential value, in normalized form (teencode-cleaned, folded). */
const NON_VALUE_KEYS: ReadonlySet<string> = new Set(
  [...CONTEXT_WORDS, ...CONNECTOR_WORDS, ...ENGLISH_CONNECTOR_WORDS].map((word) => foldVietnamese(word))
);

export type DetectedSecretFinding = Readonly<{
  label: string;
  category: 'credential' | 'identity';
  value: string;
  start: number;
  end: number;
}>;

type RawHit = Readonly<{ category: DetectedSecretFinding['category']; start: number; end: number }>;

/** Runs both patterns on one text. Offsets are in that text, not in the original input. */
const scanText = (text: string): RawHit[] => {
  const hits: RawHit[] = [];
  for (const match of text.matchAll(CREDENTIAL_PATTERN)) {
    const start = (match.index ?? 0) + (match[1]?.length ?? 0);
    const length = match[2]?.length ?? 0;
    if (length > 0) hits.push({ category: 'credential', start, end: start + length });
  }
  for (const match of text.matchAll(IDENTITY_PATTERN)) {
    const start = (match.index ?? 0) + (match[1]?.length ?? 0);
    const length = match[2]?.length ?? 0;
    if (length > 0) hits.push({ category: 'identity', start, end: start + length });
  }
  return hits;
};

/**
 * Merges candidates that overlap in the original text into one finding, so a rewrite or a mask replaces every
 * character a candidate covers. A merged finding is a credential if any candidate was.
 */
const mergeOverlapping = (text: string, candidates: readonly RawHit[]): DetectedSecretFinding[] => {
  const sorted = candidates.toSorted((a, b) => a.start - b.start || b.end - a.end);
  const merged: { category: DetectedSecretFinding['category']; start: number; end: number }[] = [];
  for (const candidate of sorted) {
    const last = merged[merged.length - 1];
    if (last && candidate.start < last.end) {
      last.end = Math.max(last.end, candidate.end);
      if (candidate.category === 'credential') last.category = 'credential';
      continue;
    }
    merged.push({ category: candidate.category, start: candidate.start, end: candidate.end });
  }
  return merged.map(({ category, start, end }) => ({
    label: category === 'credential' ? 'password' : 'identity_number',
    category,
    value: text.slice(start, end),
    start,
    end,
  }));
};

/**
 * Finds all credential or PII occurrences with their exact character offsets and values.
 * Every variant from expandVariants is scanned; each hit is mapped back to original offsets through the span map.
 * Returned findings are sorted by start and never overlap.
 */
export const findVietnameseCredentials = (text: string): DetectedSecretFinding[] => {
  if (!text) return [];
  const candidates: RawHit[] = [];
  for (const variant of expandVariants(text).variants) {
    for (const hit of scanText(variant.text)) {
      const first = variant.spanMap[hit.start];
      const last = variant.spanMap[hit.end - 1];
      if (!first || !last) continue;
      const original = text.slice(first.start, last.end);
      // A platform or connector word is context, not the secret: "mật khẩu wifi ..." must report the value.
      if (hit.category === 'credential' && NON_VALUE_KEYS.has(foldVietnamese(cleanTeencodeText(original)))) continue;
      candidates.push({ category: hit.category, start: first.start, end: last.end });
    }
  }
  return mergeOverlapping(text, candidates);
};

/** Upper bound on masking passes. Each pass removes at least one value, so the loop ends long before this. */
const MAX_REDACTION_PASSES = 32;

/** Replaces each finding's value with [REDACTED]. Findings are non-overlapping and in original offsets. */
const maskFindings = (text: string, findings: readonly DetectedSecretFinding[]): string => {
  let masked = text;
  // Replace from end to start so the offsets of earlier findings stay valid.
  for (let index = findings.length - 1; index >= 0; index -= 1) {
    const finding = findings[index];
    if (!finding) continue;
    masked = masked.slice(0, finding.start) + '[REDACTED]' + masked.slice(finding.end);
  }
  return masked;
};

/**
 * Mask credentials or PII patterns in natural language prompts when Laya detects a leak.
 * Each finding's value is replaced by [REDACTED]; the keyword around it stays.
 * Masking removes digits, so a keyword's gap can reach a number that the first pass could not reach. The text is
 * therefore scanned again after each pass until nothing is found.
 */
export const redactVietnameseCredentials = (text: string): string => {
  if (!text) return text;
  let redacted = text;
  for (let pass = 0; pass < MAX_REDACTION_PASSES; pass += 1) {
    const findings = findVietnameseCredentials(redacted);
    if (findings.length === 0) break;
    redacted = maskFindings(redacted, findings);
  }
  return redacted;
};
