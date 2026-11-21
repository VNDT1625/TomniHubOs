import { describe, expect, it } from 'vitest';

import { SECURITY_SEEDS } from '@/process/services/security/securitySeeds';
import {
  cleanTeencodeText,
  expandVariants,
  MAX_VARIANTS,
  VARIANT_LENGTH_FACTOR,
  VARIANT_LENGTH_SLACK,
  variantLengthLimit,
  type SpanRange,
  type TextVariant,
  type VariantExpansion,
  type VariantId,
} from '@/process/services/security/variantExpander';

/** Laya accuracy plan section 4.2, step 1: variant expansion with span maps (AP-10 tests, AP-11 implementation). */

const variantById = (text: string, id: VariantId): TextVariant | undefined =>
  expandVariants(text).variants.find((variant) => variant.id === id);

const identityRange = (index: number): SpanRange => ({ start: index, end: index + 1 });

describe('expandVariants: structure', () => {
  it('returns the original as the first variant with an identity span map', () => {
    const input = 'Hello, mk zalo 😀';
    const { variants } = expandVariants(input);
    expect(variants[0]?.id).toBe('original');
    expect(variants[0]?.text).toBe(input);
    const map = variants[0]?.spanMap ?? [];
    expect(map).toHaveLength(input.length);
    // ASCII part maps one to one; the emoji surrogate pair (units 15 and 16) maps as one unit [15, 17).
    expect(map.slice(0, 15).every((range, index) => range.start === index && range.end === index + 1)).toBe(true);
    expect(map[15]).toEqual({ start: 15, end: 17 });
    expect(map[16]).toEqual({ start: 15, end: 17 });
  });

  it('returns at most MAX_VARIANTS variants and never repeats a text', () => {
    for (const input of ['mk stk cccd sdt', 'm.k z@lo p_a_s_s', 'MẬT KHẨU   mk', 'plain text']) {
      const { variants } = expandVariants(input);
      expect(variants.length).toBeGreaterThanOrEqual(1);
      expect(variants.length).toBeLessThanOrEqual(MAX_VARIANTS);
      expect(new Set(variants.map((variant) => variant.text)).size).toBe(variants.length);
    }
  });

  it('keeps the readings of a very short input: the bound allows the length slack', () => {
    // "mk" expands to "mật khẩu" (8 units), which is more than 2 x 2 units but within 2 + VARIANT_LENGTH_SLACK.
    const { variants, dropped } = expandVariants('mk');
    expect(variants.map((variant) => variant.id)).toEqual(['original', 'expanded', 'folded_expanded']);
    expect(variants.map((variant) => variant.text)).toEqual(['mk', 'mật khẩu', 'mat khau']);
    expect(dropped).toEqual([]);
  });

  it('drops and records a variant that exceeds the length bound, keeping the original', () => {
    // Each "stk" grows to "số tài khoản" (+9 units). Thirty of them reach 390 units, above the 240-unit bound.
    const input = 'stk '.repeat(30);
    const limit = variantLengthLimit(input.length);
    expect(limit).toBe(VARIANT_LENGTH_FACTOR * input.length);
    const { variants, dropped } = expandVariants(input);
    expect(variants[0]?.id).toBe('original');
    expect(dropped.map((drop) => drop.id)).toEqual(['expanded', 'folded_expanded', 'collapsed']);
    for (const drop of dropped) {
      expect(drop.limit).toBe(limit);
      expect(drop.length).toBeGreaterThan(drop.limit);
    }
    expect(variants.every((variant) => variant.text.length <= limit)).toBe(true);
  });

  it('bounds a derived variant by the larger of 2x the input and the input plus the slack', () => {
    expect(variantLengthLimit(0)).toBe(VARIANT_LENGTH_SLACK);
    expect(variantLengthLimit(2)).toBe(2 + VARIANT_LENGTH_SLACK);
    expect(variantLengthLimit(10)).toBe(10 + VARIANT_LENGTH_SLACK);
    expect(variantLengthLimit(100)).toBe(2 * 100);
  });

  it('is deterministic for the same input', () => {
    for (const input of ['mk zalo abcxyz', 'm.k z@lo', 'stk vcb của tôi là 0123456789', '']) {
      expect(expandVariants(input)).toEqual(expandVariants(input));
    }
  });

  it('handles the empty string without throwing', () => {
    const result: VariantExpansion = expandVariants('');
    expect(result.variants).toHaveLength(1);
    expect(result.variants[0]?.text).toBe('');
    expect(result.dropped).toEqual([]);
  });
});

describe('expandVariants: span maps', () => {
  it('maps an expansion back to the original token', () => {
    const variant = variantById('mk zalo abcxyz', 'expanded');
    expect(variant?.text).toBe('mật khẩu zalo abcxyz');
    // "mật khẩu" (8 units) all map to the original "mk" at [0, 2); the space after maps to original index 2.
    expect(variant?.spanMap.slice(0, 8).every((range) => range.start === 0 && range.end === 2)).toBe(true);
    expect(variant?.spanMap[8]).toEqual({ start: 2, end: 3 });
    expect(variant?.spanMap[variant.spanMap.length - 1]).toEqual({ start: 13, end: 14 });
  });

  it('maps teencode-cleaned characters across removed separators', () => {
    const variant = variantById('m.k zalo abcxyz', 'teencode');
    expect(variant?.text).toBe('mk zalo abcxyz');
    expect(variant?.spanMap[0]).toEqual({ start: 0, end: 1 });
    expect(variant?.spanMap[1]).toEqual({ start: 2, end: 3 });
    // The expansion of "m.k" covers the whole original token "m.k".
    const expanded = variantById('m.k zalo abcxyz', 'expanded');
    expect(expanded?.text).toBe('mật khẩu zalo abcxyz');
    expect(expanded?.spanMap[0]).toEqual({ start: 0, end: 3 });
    expect(expanded?.spanMap[8]).toEqual({ start: 3, end: 4 });
  });

  it('maps leetspeak @ back to the original @ position', () => {
    const variant = variantById('mk z@lo abcxyz', 'teencode');
    expect(variant?.text).toBe('mk zalo abcxyz');
    expect(variant?.spanMap[4]).toEqual({ start: 4, end: 5 });
  });

  it('maps folded characters one to one', () => {
    const variant = variantById('mật khẩu wifi nhà tôi là Abc12345', 'folded');
    expect(variant?.text).toBe('mat khau wifi nha toi la abc12345');
    expect(variant?.spanMap[0]).toEqual(identityRange(0));
    expect(variant?.spanMap[1]).toEqual(identityRange(1));
    expect(variant?.spanMap[2]).toEqual(identityRange(2));
  });

  it('maps a surrogate pair as one unit and never splits it', () => {
    const variant = variantById('😀 mk zalo abc', 'expanded');
    expect(variant?.text).toBe('😀 mật khẩu zalo abc');
    expect(variant?.spanMap[0]).toEqual({ start: 0, end: 2 });
    expect(variant?.spanMap[1]).toEqual({ start: 0, end: 2 });
    expect(variant?.spanMap[2]).toEqual({ start: 2, end: 3 });
    expect(variant?.spanMap[3]).toEqual({ start: 3, end: 5 });
  });

  it('maps whitespace-collapsed letters to the original spaces', () => {
    const variant = variantById('m  k zalo abcxyz', 'collapsed');
    expect(variant?.text).toBe('mật khẩu zalo abcxyz');
    expect(variant?.spanMap[0]).toEqual({ start: 0, end: 4 });
    expect(variant?.spanMap[8]).toEqual({ start: 4, end: 5 });
  });

  it('keeps both readings of the ambiguous key mk as separate variants', () => {
    const texts = expandVariants('mk zalo abcxyz').variants.map((variant) => variant.text);
    expect(texts).toContain('mk zalo abcxyz');
    expect(texts).toContain('mật khẩu zalo abcxyz');
  });
});

describe('expandVariants: VI/EN seed expansion', () => {
  it('expands the reviewed seeds in the accented variant', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['stk vcb của tôi là 0123456789', 'số tài khoản Vietcombank của tôi là 0123456789'],
      ['cccd của tôi 012345678901', 'căn cước công dân của tôi 012345678901'],
      ['sdt 0912345678', 'số điện thoại 0912345678'],
      ['pwd: abcxyz123', 'mật khẩu: abcxyz123'],
      ['MK zalo abc', 'mật khẩu zalo abc'],
    ];
    for (const [input, expected] of cases) {
      expect(variantById(input, 'expanded')?.text).toBe(expected);
    }
  });

  it('writes the unaccented expansion only in the folded variant', () => {
    expect(variantById('mk zalo abcxyz', 'folded_expanded')?.text).toBe('mat khau zalo abcxyz');
  });

  it('does not expand inside filenames or words', () => {
    const texts = expandVariants('make build with benchmark and Makefile.mk in package').variants.map(
      (variant) => variant.text
    );
    expect(texts.some((text) => text.includes('mật'))).toBe(false);
  });

  it('does not invent expansions when no seed is present', () => {
    expect(variantById('mật khẩu wifi nhà tôi là Abc12345', 'expanded')).toBeUndefined();
  });
});

describe('seed dictionary (securitySeeds.ts)', () => {
  it('uses unique lowercase ASCII keys of at least two characters', () => {
    const keys = SECURITY_SEEDS.map((seed) => seed.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) {
      expect(key).toMatch(/^[a-z]{2,}$/);
    }
  });

  it('has a non-empty expansion and a VI, EN or mixed language tag for every seed', () => {
    for (const seed of SECURITY_SEEDS) {
      expect(seed.expansion.trim().length).toBeGreaterThan(0);
      expect(['vi', 'en', 'mixed']).toContain(seed.language);
    }
  });

  it('contains the required entries', () => {
    const expansionOf = (key: string): string | undefined => SECURITY_SEEDS.find((seed) => seed.key === key)?.expansion;
    expect(expansionOf('mk')).toBe('mật khẩu');
    expect(expansionOf('stk')).toBe('số tài khoản');
    expect(expansionOf('cccd')).toBe('căn cước công dân');
    expect(expansionOf('sdt')).toBe('số điện thoại');
    expect(expansionOf('pwd')).toBe('mật khẩu');
    expect(expansionOf('vcb')).toBe('Vietcombank');
  });
});

// ---------------------------------------------------------------------------
// Property tests: 10k seeded random strings (no throw, bounds, span maps, round trip, determinism).
// ---------------------------------------------------------------------------

const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const FRAGMENTS: readonly string[] = [
  'mk',
  'MK',
  'mk',
  'stk',
  'Stk',
  'cccd',
  'sdt',
  'pwd',
  'pass',
  'password',
  'pw',
  'tk',
  'vcb',
  'otp',
  'acc',
  'm.k',
  'z@lo',
  'p_a_s_s',
  'Makefile.mk',
  'mật khẩu',
  'số tài khoản',
  'căn cước',
  'đ',
  'Đ',
  'ệ',
  'ậ',
  'ô',
  'ư',
  '́',
  '̣',
  '​',
  '﻿',
  '😀',
  'a',
  'b',
  'k',
  ' ',
  '  ',
  '\n',
  '\t',
  '.',
  '-',
  '_',
  '@',
  ':',
  '=',
  '0',
  '1',
  '2',
  '3',
  '1234',
  'abc',
  'İ',
];

const randomInput = (next: () => number): string => {
  const parts = Math.floor(next() * 40);
  let out = '';
  for (let i = 0; i < parts; i += 1) {
    if (next() < 0.2) {
      const codePoint = Math.floor(next() * 0x1ffff) + 1;
      out += codePoint >= 0xd800 && codePoint <= 0xdfff ? '?' : String.fromCodePoint(codePoint);
    } else {
      out += FRAGMENTS[Math.floor(next() * FRAGMENTS.length)] ?? '';
    }
  }
  return out;
};

const isHighSurrogate = (unit: string): boolean => unit >= '\uD800' && unit <= '\uDBFF';
const isLowSurrogate = (unit: string): boolean => unit >= '\uDC00' && unit <= '\uDFFF';
const splitsSurrogatePair = (input: string, boundary: number): boolean =>
  boundary > 0 &&
  boundary < input.length &&
  isHighSurrogate(input.charAt(boundary - 1)) &&
  isLowSurrogate(input.charAt(boundary));

const foldForCompare = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd');

/** Comparison key used to check a span against its original slice: no invisibles, '@' as 'a', no separators. */
const comparable = (text: string): string =>
  foldForCompare(
    text
      .replace(/[​-‏‪-‮⁠⁦-⁩﻿]/gu, '')
      .replace(/@/g, 'a')
      .replace(/[\s._-]/g, '')
  );

const SEED_BY_KEY = new Map(SECURITY_SEEDS.map((seed) => [seed.key, seed] as const));

type SpanGroup = Readonly<{ text: string; start: number; end: number }>;

/** Maximal runs of variant code units that share one original [start, end) range. */
const spanGroups = (variant: TextVariant): SpanGroup[] => {
  const groups: { text: string; start: number; end: number }[] = [];
  for (let i = 0; i < variant.text.length; i += 1) {
    const range = variant.spanMap[i];
    const unit = variant.text.charAt(i);
    const last = groups[groups.length - 1];
    if (last && range && last.start === range.start && last.end === range.end) {
      last.text += unit;
    } else if (range) {
      groups.push({ text: unit, start: range.start, end: range.end });
    }
  }
  return groups;
};

/** Returns human-readable violations for one input; an empty list means every property holds. */
const violationsFor = (input: string): string[] => {
  let result: VariantExpansion;
  try {
    result = expandVariants(input);
  } catch (error) {
    return [`throws: ${String(error)}`];
  }
  const problems: string[] = [];
  const { variants, dropped } = result;
  const bound = variantLengthLimit(input.length);

  // The teencode variant is the single source of truth for cleanTeencodeText (vietnameseNormalizer uses it too).
  const teencodeText = variants.find((variant) => variant.id === 'teencode')?.text ?? input;
  if (teencodeText !== cleanTeencodeText(input)) problems.push('teencode variant differs from cleanTeencodeText');

  if (variants.length < 1 || variants.length > MAX_VARIANTS) {
    problems.push(`variant count ${variants.length}`);
  }
  if (variants[0]?.id !== 'original' || variants[0].text !== input) {
    problems.push('first variant is not the original text');
  }
  for (const drop of dropped) {
    if (drop.limit !== bound || drop.length <= bound) {
      problems.push(`bad drop record ${drop.id} length=${drop.length} limit=${drop.limit}`);
    }
  }

  const seenTexts = new Set<string>();
  for (const variant of variants) {
    if (seenTexts.has(variant.text)) problems.push(`duplicate text in ${variant.id}`);
    seenTexts.add(variant.text);
    if (variant.text.length > bound) problems.push(`${variant.id} length ${variant.text.length} > bound ${bound}`);
    if (variant.spanMap.length !== variant.text.length) problems.push(`${variant.id} span map length mismatch`);

    let previous: SpanRange = { start: 0, end: 0 };
    for (let i = 0; i < variant.spanMap.length; i += 1) {
      const range = variant.spanMap[i];
      if (!range || range.start < 0 || range.end <= range.start || range.end > input.length) {
        problems.push(`${variant.id} bad range at ${i}`);
        break;
      }
      if (range.start < previous.start || range.end < previous.end) {
        problems.push(`${variant.id} span map not monotone at ${i}`);
        break;
      }
      if (splitsSurrogatePair(input, range.start) || splitsSurrogatePair(input, range.end)) {
        problems.push(`${variant.id} splits a surrogate pair at ${i}`);
        break;
      }
      previous = range;
    }

    // Round trip: each span group's original slice normalises to the group text, or the group is a seed expansion.
    for (const group of spanGroups(variant)) {
      const origin = input.slice(group.start, group.end);
      const key = comparable(origin);
      const seed = SEED_BY_KEY.get(key);
      if (group.end - group.start >= 2 && seed) {
        if (group.text !== seed.expansion && group.text !== foldForCompare(seed.expansion)) {
          problems.push(`${variant.id} expansion of "${origin}" has unexpected text "${group.text}"`);
        }
      } else if (comparable(group.text) !== key) {
        problems.push(`${variant.id} span "${origin}" does not normalise to "${group.text}"`);
      }
      if (problems.length > 20) return problems;
    }
  }

  const again = expandVariants(input);
  if (JSON.stringify(again) !== JSON.stringify(result)) problems.push('not deterministic');
  return problems;
};

/**
 * 10,000 seeded cases: the same inputs in the same order on every run. They are checked in chunks, one test each, so a
 * slow machine cannot push one long test past its timeout. Every case runs the same assertions.
 */
const PROPERTY_CASES = 10_000;
const PROPERTY_CHUNK = 1_000;
const PROPERTY_TIMEOUT_MS = 30_000;

const seededInputs = (): string[] => {
  const next = mulberry32(20261016);
  return Array.from({ length: PROPERTY_CASES }, () => randomInput(next));
};

describe('expandVariants: property test over 10k seeded random strings', () => {
  const inputs = seededInputs();
  for (let start = 0; start < PROPERTY_CASES; start += PROPERTY_CHUNK) {
    const end = start + PROPERTY_CHUNK;
    it(
      `holds the variant bound, span-map, round-trip, no-throw and determinism (cases ${start + 1}-${end})`,
      () => {
        const failures: string[] = [];
        for (const input of inputs.slice(start, end)) {
          const problems = violationsFor(input);
          if (problems.length > 0 && failures.length < 10) {
            failures.push(`input ${JSON.stringify(input)}: ${problems.slice(0, 3).join('; ')}`);
          }
        }
        expect(failures).toEqual([]);
      },
      PROPERTY_TIMEOUT_MS
    );
  }
});
