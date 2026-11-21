/**
 * Deterministic, bounded text variants for the local security pre-flight (Laya accuracy plan section 4.2, step 1).
 *
 * expandVariants returns the original text plus up to five derived readings. Every variant carries a span map:
 * one [start, end) range of the ORIGINAL input per UTF-16 code unit of the variant text, so a finding in a variant
 * can be reported at original offsets. Variants are built by composing small edit steps; each step keeps the span
 * map of the step before it, so every map points into the original input.
 *
 * The original text is always the first variant and is never dropped. A derived variant longer than
 * variantLengthLimit(input length) is dropped and recorded in `dropped`. That limit is the larger of
 * VARIANT_LENGTH_FACTOR times the input length and the input length plus VARIANT_LENGTH_SLACK, so a short input such as
 * "mk" keeps its readings. No model is called.
 *
 * Ambiguous keys (for example "mk") are never replaced in place: the raw token stays in the original and teencode
 * variants, and the expanded reading is a separate variant, so both readings are scanned.
 */
import { SECURITY_SEEDS, type SecuritySeed } from './securitySeeds';

/** Maximum number of variants returned, the original included. */
export const MAX_VARIANTS = 6;

/** A derived variant may be this many times longer than the input (see variantLengthLimit). */
export const VARIANT_LENGTH_FACTOR = 2;

/** A derived variant may also be this many code units longer than the input, so short inputs keep their expansions. */
export const VARIANT_LENGTH_SLACK = 64;

/** Length limit, in UTF-16 code units, for derived variants of an input of the given length. */
export const variantLengthLimit = (inputLength: number): number =>
  Math.max(VARIANT_LENGTH_FACTOR * inputLength, inputLength + VARIANT_LENGTH_SLACK);

export type VariantId = 'original' | 'teencode' | 'folded' | 'expanded' | 'folded_expanded' | 'collapsed';

/** Half-open [start, end) range in the original input, in UTF-16 code units. */
export type SpanRange = Readonly<{ start: number; end: number }>;

export type TextVariant = Readonly<{
  id: VariantId;
  text: string;
  /** One entry per UTF-16 code unit of `text`. Entries are monotone and never split a surrogate pair. */
  spanMap: readonly SpanRange[];
}>;

/** A derived variant that exceeded the length bound. The variant text itself is not returned. */
export type VariantDrop = Readonly<{ id: VariantId; length: number; limit: number }>;

export type VariantExpansion = Readonly<{
  variants: readonly TextVariant[];
  dropped: readonly VariantDrop[];
}>;

type Draft = Readonly<{ text: string; spanMap: readonly SpanRange[] }>;

/** Replaces the text in [from, to) with `text`. Edits passed to applyEdits are sorted and never overlap. */
type Edit = Readonly<{ from: number; to: number; text: string }>;

type ExpansionMode = 'accented' | 'folded';

// Teencode rules, shared by cleanTeencodeText and the drafts below. Keep them in one place.
// Invisible characters: zero-width space/joiners, bidi controls, word joiner, BOM.
const INVISIBLE_CHARS = /[​-‏‪-‮⁠⁦-⁩﻿]/gu;
// One ASCII letter, one or more separators, then one ASCII letter: "m.k", "p_a_s_s".
const SEPARATED_LETTERS = /(?<=(?:^|[^a-zA-Z0-9])[a-zA-Z])[._-]+(?=[a-zA-Z](?![a-zA-Z0-9]))/gu;
// Leetspeak @ between two ASCII letters: "z@lo".
const LEET_AT = /(?<=[a-zA-Z])@(?=[a-zA-Z])/gu;
const WHITESPACE_RUNS = /\s{2,}/gu;
// Single letters separated by single spaces: "m k", "p a s s".
const SPACED_LETTERS = /(?<![\p{L}\p{N}])\p{L}(?: \p{L}(?![\p{L}\p{N}]))+/gu;
const COMBINING_MARKS = /\p{M}/gu;

const SEED_BY_KEY: ReadonlyMap<string, SecuritySeed> = new Map(SECURITY_SEEDS.map((seed) => [seed.key, seed]));
const SEED_KEYS_LONGEST_FIRST = Array.from(SEED_BY_KEY.keys()).toSorted((a, b) => b.length - a.length);
// A seed key as a whole token: not inside a word, a path, an underscore or an @ token, and not as "x.key" in a
// filename such as "Makefile.mk". A sentence-final period after the key still counts as a boundary.
const SEED_TOKEN = new RegExp(
  `(?<![\\p{L}\\p{N}_/\\\\@]|[\\p{L}\\p{N}]\\.)(${SEED_KEYS_LONGEST_FIRST.join('|')})` +
    `(?![\\p{L}\\p{N}_/\\\\@]|\\.[\\p{L}\\p{N}])`,
  'giu'
);

/**
 * Teencode cleanup for a plain string: invisible characters, separators between letters, leetspeak @.
 * The same rules build the teencode variant, so the scanner and the variants read the same text.
 */
export const cleanTeencodeText = (text: string): string =>
  text.replace(INVISIBLE_CHARS, '').replace(SEPARATED_LETTERS, '').replace(LEET_AT, 'a');

/** Lower case, NFD, combining marks removed, and the Vietnamese d-stroke mapped to d. */
export const foldVietnamese = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(COMBINING_MARKS, '').replace(/đ/gu, 'd');

const codeUnitWidth = (text: string, index: number): number => ((text.codePointAt(index) ?? 0) > 0xffff ? 2 : 1);

const identityDraft = (text: string): Draft => {
  const spanMap: SpanRange[] = [];
  for (let index = 0; index < text.length; ) {
    const width = codeUnitWidth(text, index);
    const range: SpanRange = { start: index, end: index + width };
    for (let unit = 0; unit < width; unit += 1) spanMap.push(range);
    index += width;
  }
  return { text, spanMap };
};

/** Applies sorted, non-overlapping edits to a draft and composes its span map. */
const applyEdits = (base: Draft, edits: readonly Edit[]): Draft => {
  let text = '';
  const spanMap: SpanRange[] = [];
  let cursor = 0;
  const copyUntil = (end: number): void => {
    text += base.text.slice(cursor, end);
    for (let index = cursor; index < end; index += 1) spanMap.push(base.spanMap[index]);
    cursor = end;
  };
  for (const edit of edits) {
    copyUntil(edit.from);
    // An inserted or replaced run maps to the whole original range it replaces.
    const origin: SpanRange = { start: base.spanMap[edit.from].start, end: base.spanMap[edit.to - 1].end };
    text += edit.text;
    for (let unit = 0; unit < edit.text.length; unit += 1) spanMap.push(origin);
    cursor = edit.to;
  }
  copyUntil(base.text.length);
  return { text, spanMap };
};

const replaceMatches = (text: string, pattern: RegExp, replace: (match: RegExpMatchArray) => string): Edit[] =>
  Array.from(text.matchAll(pattern), (match) => {
    const from = match.index ?? 0;
    return { from, to: from + match[0].length, text: replace(match) };
  });

/** Teencode cleanup on a draft; the same three rules as cleanTeencodeText, with span maps kept. */
const teencodeDraft = (draft: Draft): Draft => {
  const visible = applyEdits(
    draft,
    replaceMatches(draft.text, INVISIBLE_CHARS, () => '')
  );
  const joined = applyEdits(
    visible,
    replaceMatches(visible.text, SEPARATED_LETTERS, () => '')
  );
  return applyEdits(
    joined,
    replaceMatches(joined.text, LEET_AT, () => 'a')
  );
};

const foldDraft = (draft: Draft): Draft => {
  const edits: Edit[] = [];
  for (let index = 0; index < draft.text.length; ) {
    const width = codeUnitWidth(draft.text, index);
    const unit = draft.text.slice(index, index + width);
    const folded = foldVietnamese(unit);
    if (folded !== unit) edits.push({ from: index, to: index + width, text: folded });
    index += width;
  }
  return applyEdits(draft, edits);
};

/**
 * Replaces every whole-token seed key with its expansion. Ambiguous keys are expanded in this separate variant only;
 * the raw token remains in the original and teencode variants.
 */
const expandSeeds =
  (mode: ExpansionMode) =>
  (draft: Draft): Draft =>
    applyEdits(
      draft,
      replaceMatches(draft.text, SEED_TOKEN, (match) => {
        const seed = SEED_BY_KEY.get((match[1] ?? '').toLowerCase());
        if (!seed) return match[0];
        return mode === 'accented' ? seed.expansion : foldVietnamese(seed.expansion);
      })
    );

/** Whitespace runs become one space; single letters separated by single spaces are joined ("m k" becomes "mk"). */
const collapseSpacing = (draft: Draft): Draft => {
  const runs = applyEdits(
    draft,
    replaceMatches(draft.text, WHITESPACE_RUNS, () => ' ')
  );
  const joins: Edit[] = [];
  for (const match of runs.text.matchAll(SPACED_LETTERS)) {
    const start = match.index ?? 0;
    for (let offset = 0; offset < match[0].length; offset += 1) {
      if (match[0].charAt(offset) === ' ') {
        joins.push({ from: start + offset, to: start + offset + 1, text: '' });
      }
    }
  }
  return applyEdits(runs, joins);
};

const buildDrafts = (text: string): ReadonlyArray<readonly [VariantId, Draft]> => {
  const original = identityDraft(text);
  const teencode = teencodeDraft(original);
  const folded = foldDraft(teencode);
  const collapsed = collapseSpacing(teencode);
  return [
    ['original', original],
    ['teencode', teencode],
    ['folded', folded],
    ['expanded', expandSeeds('accented')(teencode)],
    ['folded_expanded', expandSeeds('folded')(folded)],
    ['collapsed', expandSeeds('accented')(collapsed)],
  ];
};

/**
 * Returns the original text and up to MAX_VARIANTS - 1 derived variants, each with a span map to the original input.
 * Identical texts are kept once (the first id wins). Derived variants over variantLengthLimit are dropped and recorded.
 */
export const expandVariants = (text: string): VariantExpansion => {
  const limit = variantLengthLimit(text.length);
  const variants: TextVariant[] = [];
  const dropped: VariantDrop[] = [];
  const seen = new Set<string>();
  for (const [id, draft] of buildDrafts(text)) {
    if (draft.text.length > limit) {
      dropped.push({ id, length: draft.text.length, limit });
      continue;
    }
    if (seen.has(draft.text)) continue;
    seen.add(draft.text);
    variants.push({ id, text: draft.text, spanMap: draft.spanMap });
    if (variants.length === MAX_VARIANTS) break;
  }
  return { variants, dropped };
};
