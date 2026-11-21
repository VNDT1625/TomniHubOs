/**
 * Output scrub for host-run tool results that may have received resolved secret placeholders (Laya accuracy plan
 * section 4.3, task AP-17). Every occurrence of a value the call resolved is re-masked to its `{{secret:N:type}}`
 * token, in each encoding a tool is likely to echo: raw, JSON-escaped, HTML-escaped, percent-encoded (both hex
 * cases), form-encoded, base64 and base64url (with and without padding), and hex. A run of at least six characters
 * of a value is a partial echo and is masked too, so a truncated echo cannot leak. Text that remains goes through the
 * format firewall (`redactSecretText`). Output too large or too costly to check is withheld, never returned unchecked.
 *
 * Values exist only in the arguments of this module. Nothing here logs, serialises or throws a value.
 */
import { findPlaceholderRefs } from '@process/services/security/sessionTempSecrets';

import { redactSecretText } from './secretFirewall';

/** A value resolved for one call, and the placeholder token that stands for it. */
export type ScrubSecret = Readonly<{ ref: string; value: string }>;

export type ScrubOptions = Readonly<{
  /** Values resolved for this call. Every encoding of each is masked. */
  secrets: readonly ScrubSecret[];
  /** Keyed-fingerprint lookup for other live placeholders. Matches whole tokens only. */
  refForValue?: (candidate: string) => string | undefined;
}>;

export type ScrubResult<T> = Readonly<{ value: T; masked: number; withheld: boolean }>;

/** Shortest run of a value that counts as an echo. Shorter values are matched only whole. */
const MIN_FRAGMENT = 6;
const MIN_VALUE_UNITS = 4;
const MAX_TEXT_UNITS = 2_000_000;
const MAX_DEPTH = 64;
/** Work allowed for one tool result (window lookups and character comparisons). Beyond it the result is withheld. */
const WORK_BUDGET = 50_000_000;
/** Candidate tokens for the fingerprint lookup: runs of characters that are not separators. */
const TOKEN_PATTERN = /[^\s"'`<>()[\]{},;=:|&\\]{4,}/gu;
const HTML_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
  ["'", '&#39;'],
]);

export const WITHHELD_OUTPUT_TEXT = 'Tool output withheld: it could not be checked for secret values.';

class ScrubWithheld extends Error {}

class ScrubBudget {
  private spent = 0;

  public spend(units: number): void {
    this.spent += units;
    if (this.spent > WORK_BUDGET) throw new ScrubWithheld('Scrub budget exceeded.');
  }
}

type Span = { start: number; end: number; ref: string };

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/gu, (character) => HTML_ENTITIES.get(character) ?? character);

const percentEncode = (value: string): string | undefined => {
  try {
    return encodeURIComponent(value);
  } catch {
    // A lone surrogate cannot be percent-encoded; the other forms still cover the value.
    return undefined;
  }
};

/** Encodings of a value that a tool might echo. Empty and duplicate forms are dropped. */
export const valueVariants = (value: string): string[] => {
  const bytes = Buffer.from(value, 'utf8');
  const percent = percentEncode(value);
  const forms: string[] = [
    value,
    JSON.stringify(value).slice(1, -1),
    escapeHtml(value),
    bytes.toString('hex'),
    bytes.toString('hex').toUpperCase(),
    bytes.toString('base64'),
    bytes.toString('base64').replace(/=+$/u, ''),
    bytes.toString('base64url'),
    new URLSearchParams([['v', value]]).toString().slice(2),
  ];
  if (percent !== undefined) {
    forms.push(
      percent,
      percent.replace(/%[0-9A-F]{2}/gu, (hex) => hex.toLowerCase())
    );
  }
  return [...new Set(forms.filter((form) => form.length > 0))];
};

/**
 * Every span of `text` that is a run of at least `MIN_FRAGMENT` characters of `needle`, extended to the longest run
 * of the needle it belongs to. Linear in the text for ordinary input; the budget bounds pathological repetition.
 */
const coveredSpans = (text: string, needle: string, ref: string, budget: ScrubBudget): Span[] => {
  const minLength = Math.min(MIN_FRAGMENT, needle.length);
  if (minLength < 1) return [];
  const index = new Map<string, number[]>();
  for (let offset = 0; offset + minLength <= needle.length; offset += 1) {
    const key = needle.slice(offset, offset + minLength);
    const offsets = index.get(key);
    if (offsets) offsets.push(offset);
    else index.set(key, [offset]);
  }
  const spans: Span[] = [];
  for (let start = 0; start + minLength <= text.length; start += 1) {
    budget.spend(1);
    const offsets = index.get(text.slice(start, start + minLength));
    if (!offsets) continue;
    for (const offset of offsets) {
      let right = minLength;
      while (
        start + right < text.length &&
        offset + right < needle.length &&
        text[start + right] === needle[offset + right]
      ) {
        right += 1;
      }
      let left = 0;
      while (start - left > 0 && offset - left > 0 && text[start - left - 1] === needle[offset - left - 1]) {
        left += 1;
      }
      budget.spend(left + right);
      spans.push({ start: start - left, end: start + right, ref });
    }
  }
  return spans;
};

/** Merges overlapping spans. A merged span keeps the token of its longest member. */
const mergeSpans = (spans: readonly Span[]): Span[] => {
  const sorted = spans.toSorted((left, right) => left.start - right.start || right.end - left.end);
  const merged: Array<Span & { longest: number }> = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    const length = span.end - span.start;
    if (last && span.start <= last.end) {
      if (span.end > last.end) last.end = span.end;
      if (length > last.longest) {
        last.longest = length;
        last.ref = span.ref;
      }
    } else {
      merged.push({ start: span.start, end: span.end, ref: span.ref, longest: length });
    }
  }
  return merged.map(({ start, end, ref }) => ({ start, end, ref }));
};

const replaceSpans = (text: string, spans: readonly Span[]): string => {
  let output = '';
  let cursor = 0;
  for (const span of spans) {
    output += text.slice(cursor, span.start) + span.ref;
    cursor = span.end;
  }
  return output + text.slice(cursor);
};

/** Masks value encodings and whole-token fingerprint matches in a segment that holds no placeholder token. */
const scrubPlainSegment = (
  segment: string,
  options: ScrubOptions,
  budget: ScrubBudget
): { text: string; masked: number } => {
  const spans: Span[] = [];
  for (const secret of options.secrets) {
    if (secret.value.length < MIN_VALUE_UNITS) continue;
    for (const variant of valueVariants(secret.value)) {
      for (const span of coveredSpans(segment, variant, secret.ref, budget)) spans.push(span);
    }
  }
  if (options.refForValue) {
    for (const match of segment.matchAll(TOKEN_PATTERN)) {
      budget.spend(1);
      const ref = options.refForValue(match[0]);
      const start = match.index ?? 0;
      if (ref !== undefined) spans.push({ start, end: start + match[0].length, ref });
    }
  }
  const merged = mergeSpans(spans);
  return { text: replaceSpans(segment, merged), masked: merged.length };
};

/** Scrubs one string. Existing placeholder tokens are kept as they are. Throws `ScrubWithheld` when over budget. */
const scrubString = (input: string, options: ScrubOptions, budget: ScrubBudget): { text: string; masked: number } => {
  if (input.length > MAX_TEXT_UNITS) throw new ScrubWithheld('Text is too large to check.');
  let text = '';
  let masked = 0;
  let cursor = 0;
  const pushPlain = (plain: string): void => {
    if (plain.length === 0) return;
    // Redaction runs first so the tokens it inserts are never re-read by the format firewall.
    const scrubbed = scrubPlainSegment(redactSecretText(plain).text, options, budget);
    masked += scrubbed.masked;
    text += scrubbed.text;
  };
  for (const ref of findPlaceholderRefs(input)) {
    pushPlain(input.slice(cursor, ref.start));
    text += input.slice(ref.start, ref.end);
    cursor = ref.end;
  }
  pushPlain(input.slice(cursor));
  return { text, masked };
};

/** Scrubs one string. Over-budget or over-size input is replaced by the withheld notice, never returned unchecked. */
export const scrubToolText = (input: string, options: ScrubOptions): ScrubResult<string> => {
  if (input.length === 0) return { value: input, masked: 0, withheld: false };
  try {
    const scrubbed = scrubString(input, options, new ScrubBudget());
    return { value: scrubbed.text, masked: scrubbed.masked, withheld: false };
  } catch (error: unknown) {
    if (!(error instanceof ScrubWithheld)) throw error;
    return { value: WITHHELD_OUTPUT_TEXT, masked: 0, withheld: true };
  }
};

/**
 * Scrubs every string of a JSON-like tool result, object keys included. The structure is kept. One budget covers the
 * whole value, so a result cannot exceed the work limit by splitting itself into many strings.
 */
export const scrubToolValue = <T>(value: T, options: ScrubOptions): ScrubResult<T> => {
  const budget = new ScrubBudget();
  let masked = 0;
  let withheld = false;
  const scrubOne = (text: string): string => {
    try {
      const scrubbed = scrubString(text, options, budget);
      masked += scrubbed.masked;
      return scrubbed.text;
    } catch (error: unknown) {
      if (!(error instanceof ScrubWithheld)) throw error;
      withheld = true;
      return WITHHELD_OUTPUT_TEXT;
    }
  };
  const walk = (node: unknown, depth: number): unknown => {
    if (typeof node === 'string') return scrubOne(node);
    if (depth > MAX_DEPTH) {
      withheld = true;
      return WITHHELD_OUTPUT_TEXT;
    }
    if (Array.isArray(node)) return node.map((item: unknown) => walk(item, depth + 1));
    if (node !== null && typeof node === 'object') {
      const output: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(node)) output[scrubOne(key)] = walk(child, depth + 1);
      return output;
    }
    return node;
  };
  return { value: walk(value, 0) as T, masked, withheld };
};
