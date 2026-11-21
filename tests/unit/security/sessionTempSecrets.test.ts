import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { createSessionSecretVault } from '@/process/agentRuntime/secretVault';
import { generateCandidateSpans } from '@/process/services/security/candidateSpans';
import {
  createSessionTempSecretStore,
  mapVariantRange,
  SESSION_SECRET_TYPES,
  type MaskSpan,
  type SessionSecretType,
  type SessionTempSecretStore,
  type TrustedPurpose,
} from '@/process/services/security/sessionTempSecrets';
import { expandVariants } from '@/process/services/security/variantExpander';

/** Laya accuracy plan section 4.3 and task AP-14. Every value below is synthetic. */

const VALUE = 'Zq8Lm2Rx7Vb';
const VALUE_B = 'Qa1Wz2Sx3Ed';
const TOKEN = 'ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
const TOKEN_RE = /\{\{secret:\d+:[a-z_]+\}\}/gu;

const createStore = (sessionId = 'chat-test-1'): SessionTempSecretStore =>
  createSessionTempSecretStore({ vault: createSessionSecretVault(), sessionId });

/** Span of the `occurrence`-th match of `value` in `text`, in ORIGINAL offsets. */
const span = (text: string, value: string, type: MaskSpan['type'], occurrence = 0): MaskSpan => {
  let index = -1;
  for (let step = 0; step <= occurrence; step += 1) index = text.indexOf(value, index + 1);
  if (index < 0) throw new Error('Test fixture: value not found.');
  return { start: index, end: index + value.length, type };
};

/** Spans that point at every placeholder token of a masked text. */
const tokenSpans = (text: string): MaskSpan[] =>
  [...text.matchAll(TOKEN_RE)].map((match) => {
    const start = match.index ?? 0;
    return { start, end: start + match[0].length, type: 'other' };
  });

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

const pick = <T>(next: () => number, items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;

/** Ordinary text: ASCII, Vietnamese, punctuation and astral characters (surrogate pairs). No braces. */
const FILLER = [
  ...'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,;!?-_()[]<>/"\'àáảãạăằắẳẵặâầấẩẫậđêềếểễệôồốổỗộơờớởỡợưừứửữựÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬĐÊỀẾỂỄỆÔỒỐỔỖỘƠỜỚỞỠỢƯỪỨỬỮỰ😀🔐',
];
const SECRET_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

const randomChunk = (next: () => number, length: number): string => {
  let out = '';
  for (let index = 0; index < length; index += 1) out += pick(next, FILLER);
  return out;
};

/** A fake value: 12 to 20 characters, always a letter, a digit and an upper-case letter. */
const makeValue = (next: () => number): string => {
  let body = '';
  const length = 12 + Math.floor(next() * 9);
  for (let index = 0; index < length; index += 1) body += pick(next, [...SECRET_ALPHABET]);
  return `Zq${body}7`;
};

type Plant = { start: number; end: number; value: string; type: SessionSecretType };

/** Random text with 1 to 3 planted fake secrets. Planted spans never overlap; adjacency is allowed. */
const buildText = (next: () => number): { text: string; plants: Plant[] } => {
  const parts: string[] = [];
  const plants: Plant[] = [];
  const values = new Set<string>();
  let length = 0;
  const count = 1 + Math.floor(next() * 3);
  for (let index = 0; index < count; index += 1) {
    const chunk = randomChunk(next, Math.floor(next() * 40));
    parts.push(chunk);
    length += chunk.length;
    let value = makeValue(next);
    while (values.has(value)) value = makeValue(next);
    values.add(value);
    parts.push(value);
    plants.push({ start: length, end: length + value.length, value, type: pick(next, SESSION_SECRET_TYPES) });
    length += value.length;
  }
  parts.push(randomChunk(next, Math.floor(next() * 40)));
  return { text: parts.join(''), plants };
};

describe('sessionTempSecrets: placeholders and masking', () => {
  it('masks only the value span and keeps context words outside it', async () => {
    const store = createStore();
    // The scanner may also flag the bank name "vcb" as a cue value (candidateSpans gap, AP-12). This test asserts
    // only the value residuals, so the context word is checked as text, not as a verification result.
    const text = 'stk vcb của tôi là 0123456789';
    const result = await store.mask(text, [span(text, '0123456789', 'bank_account')]);
    expect(result.text).toBe('stk vcb của tôi là {{secret:1:bank_account}}');
    expect(result.replacements).toEqual([
      {
        n: 1,
        originalStart: text.indexOf('0123456789'),
        originalEnd: text.length,
        maskedStart: result.text.indexOf('{{'),
        maskedEnd: result.text.length,
      },
    ]);
    expect(result.verification.residualValues).toBe(0);
    expect(result.verification.residualKnownFormats).toBe(0);
    await store.dispose();
  });

  it('numbers placeholders from 1 and never reuses a number after forget', async () => {
    const store = createStore();
    const text = 'a Zq8Lm2Rx7Vb b';
    const first = await store.mask(text, [span(text, VALUE, 'password')]);
    expect(first.text).toBe('a {{secret:1:password}} b');
    expect(await store.forget(1)).toBe(true);
    const second = await store.mask(text, [span(text, VALUE, 'password')]);
    expect(second.text).toBe('a {{secret:2:password}} b');
    expect(store.list().map((item) => [item.n, item.state])).toEqual([
      [1, 'forgotten'],
      [2, 'masked'],
    ]);
    await store.dispose();
  });

  it('gives the same value the same placeholder while it stays masked', async () => {
    const store = createStore();
    const text = 'x Zq8Lm2Rx7Vb y Zq8Lm2Rx7Vb z';
    const result = await store.mask(text, [span(text, VALUE, 'password', 0), span(text, VALUE, 'password', 1)]);
    expect(result.text).toBe('x {{secret:1:password}} y {{secret:1:password}} z');
    expect(result.replacements.map((item) => item.n)).toEqual([1, 1]);
    const again = await store.mask('only Zq8Lm2Rx7Vb', [span('only Zq8Lm2Rx7Vb', VALUE, 'token')]);
    expect(again.text).toBe('only {{secret:1:password}}');
    expect(store.list()).toHaveLength(1);
    await store.dispose();
  });

  it('keeps values out of list, JSON, String, inspect and error messages', async () => {
    const store = createStore();
    const text = 'mật khẩu wifi nhà tôi là Zq8Lm2Rx7Vb';
    const result = await store.mask(text, [span(text, VALUE, 'password')]);
    const outputs = [
      JSON.stringify(store),
      JSON.stringify(store.list()),
      String(store),
      inspect(store),
      inspect(store.list()),
      JSON.stringify(result),
      result.text,
    ];
    for (const output of outputs) expect(output).not.toContain(VALUE);
    expect(Object.keys(store.list()[0] ?? {}).sort()).toEqual([
      'createdAt',
      'label',
      'n',
      'ref',
      'state',
      'type',
      'useCount',
    ]);
    await expect(store.resolve(9, 'local-unmask')).rejects.toThrow('Placeholder secret:9 is not available.');
    const failure = await store.mask(text, [{ start: 2, end: 999, type: 'password' }]).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RangeError);
    expect(String((failure as Error).message)).not.toContain(VALUE);
    await store.dispose();
  });

  it('rejects spans that split a surrogate pair', async () => {
    const store = createStore();
    const text = '😀Zq8Lm2Rx7Vb';
    await expect(store.mask(text, [{ start: 1, end: 13, type: 'password' }])).rejects.toThrow(RangeError);
    await store.dispose();
  });

  it('maps a span found in a normalised variant back to ORIGINAL offsets', async () => {
    const store = createStore();
    const text = 'M.K ZALO Zq8Lm2Rx7Vb';
    const variant = expandVariants(text).variants.find((item) => item.id === 'teencode');
    if (!variant) throw new Error('Test fixture: teencode variant missing.');
    const variantStart = variant.text.indexOf(VALUE);
    const range = mapVariantRange(variant, variantStart, variantStart + VALUE.length);
    expect(text.slice(range.start, range.end)).toBe(VALUE);
    const result = await store.mask(text, [{ ...range, type: 'password' }]);
    expect(result.text).toBe('M.K ZALO {{secret:1:password}}');
    await store.dispose();
  });

  it('unmask restores the original text exactly and only for trusted purposes', async () => {
    const vault = createSessionSecretVault();
    const store = createSessionTempSecretStore({ vault, sessionId: 'chat-test-unmask' });
    const text = 'stk vcb của tôi là 0123456789 và mk zalo Zq8Lm2Rx7Vb.';
    const result = await store.mask(text, [
      span(text, '0123456789', 'bank_account'),
      span(text, VALUE, 'password'),
    ]);
    expect(await store.unmask(result.text, 'local-unmask')).toEqual({ text, restored: 2, unresolved: 0 });
    expect(await store.unmask(result.text, 'tool-resolve')).toEqual({ text, restored: 2, unresolved: 0 });
    await expect(store.unmask(result.text, 'maintain' as unknown as TrustedPurpose)).rejects.toThrow('not trusted');
    await expect(store.resolve(1, 'maintain' as unknown as TrustedPurpose)).rejects.toThrow('not trusted');
    expect(await store.resolve(2, 'tool-resolve')).toBe(VALUE);
    await store.dispose();
  });

  it('reports residual candidates and known formats instead of claiming success', async () => {
    const store = createStore();
    // Scanner-visible value: the re-scan must report it. (Values the scanner misses are not visible to any re-scan.)
    const text = 'mật khẩu zalo là Abc12345';
    const unmasked = await store.mask(text, []);
    expect(unmasked.text).toBe(text);
    expect(unmasked.verification.verified).toBe(false);
    expect(unmasked.verification.residualCandidates).toBeGreaterThan(0);

    const key = `Use ${TOKEN} now`;
    const keyResult = await store.mask(key, []);
    expect(keyResult.verification.residualKnownFormats).toBeGreaterThan(0);
    expect(keyResult.verification.verified).toBe(false);

    const masked = await store.mask(key, [span(key, TOKEN, 'token')]);
    expect(masked.text).toBe('Use {{secret:1:token}} now');
    expect(masked.verification.verified).toBe(true);
    await store.dispose();
  });

  it('forget removes the vault value and leaves the placeholder unresolved', async () => {
    const vault = createSessionSecretVault();
    const store = createSessionTempSecretStore({ vault, sessionId: 'chat-test-forget' });
    const text = 'mk zalo Zq8Lm2Rx7Vb';
    const result = await store.mask(text, [span(text, VALUE, 'password')]);
    expect(await vault.list()).toHaveLength(1);
    expect(await store.forget(1)).toBe(true);
    expect(await vault.list()).toHaveLength(0);
    expect(await store.unmask(result.text, 'local-unmask')).toEqual({ text: result.text, restored: 0, unresolved: 1 });
    await expect(store.resolve(1, 'local-unmask')).rejects.toThrow('not available');
    expect(await store.forget(1)).toBe(false);
    await store.dispose();
  });

  it('renames the label in the vault and rejects invalid labels', async () => {
    const vault = createSessionSecretVault();
    const store = createSessionTempSecretStore({ vault, sessionId: 'chat-test-rename' });
    const text = 'mk zalo Zq8Lm2Rx7Vb';
    await store.mask(text, [span(text, VALUE, 'password')]);
    const renamed = await store.rename(1, 'zalo account');
    expect(renamed.label).toBe('zalo account');
    expect((await vault.list())[0]?.label).toBe('zalo account');
    await expect(store.rename(1, '{{secret:2:password}}')).rejects.toThrow('not valid');
    expect(store.list()[0]?.label).toBe('zalo account');
    expect(await store.resolve(1, 'tool-resolve')).toBe(VALUE);
    await store.dispose();
  });

  it('dispose removes every vault set of the session and locks the store', async () => {
    const vault = createSessionSecretVault();
    const store = createSessionTempSecretStore({ vault, sessionId: 'chat-test-dispose' });
    const text = `mk zalo ${VALUE} and ${VALUE_B}`;
    await store.mask(text, [span(text, VALUE, 'password'), span(text, VALUE_B, 'password')]);
    expect(await vault.list()).toHaveLength(2);
    expect(await store.dispose()).toBe(2);
    expect(await vault.list()).toHaveLength(0);
    expect(store.list()).toEqual([]);
    await expect(store.mask('x', [])).rejects.toThrow('disposed');
    expect(await store.dispose()).toBe(0);
  });

  it('keeps numbering and vault sets separate per session', async () => {
    const vault = createSessionSecretVault();
    const first = createSessionTempSecretStore({ vault, sessionId: 'chat-a' });
    const second = createSessionTempSecretStore({ vault, sessionId: 'chat-b' });
    const text = `mk zalo ${VALUE}`;
    const a = await first.mask(text, [span(text, VALUE, 'password')]);
    const b = await second.mask(text, [span(text, VALUE, 'password')]);
    expect(a.text).toBe(b.text);
    expect(await vault.list()).toHaveLength(2);
    await first.dispose();
    expect(await vault.list()).toHaveLength(1);
    expect(await second.resolve(1, 'local-unmask')).toBe(VALUE);
    await second.dispose();
  });

  it('masking already-masked text is a no-op', async () => {
    const store = createStore();
    const text = `stk của tôi là 0123456789, mk zalo ${VALUE}.`;
    const once = await store.mask(text, [span(text, '0123456789', 'bank_account'), span(text, VALUE, 'password')]);
    expect(once.verification.verified).toBe(true);

    const rescanned = await store.mask(once.text, generateCandidateSpans(once.text).candidates);
    expect(rescanned.text).toBe(once.text);
    expect(rescanned.replacements).toEqual([]);

    const pointed = await store.mask(once.text, tokenSpans(once.text));
    expect(pointed.text).toBe(once.text);
    expect(pointed.ignoredSpans).toBe(2);
    expect(await store.mask(once.text, [])).toMatchObject({ text: once.text, replacements: [] });
    await store.dispose();
  });

  it('merges overlapping spans into one union typed by the longest member', async () => {
    const store = createStore();
    const text = 'mk 1234567890';
    const result = await store.mask(text, [
      { start: 3, end: 9, type: 'password' },
      { start: 6, end: 13, type: 'phone' },
    ]);
    expect(result.text).toBe('mk {{secret:1:phone}}');
    expect(result.replacements).toHaveLength(1);
    expect(result.replacements[0]).toMatchObject({ originalStart: 3, originalEnd: 13 });
    await store.dispose();
  });
});

describe('sessionTempSecrets: properties', () => {
  it('offset correctness holds on 10k random strings with planted fake secrets', async () => {
    const next = mulberry32(20261016);
    const failures: number[] = [];
    let checkedPlants = 0;
    for (let iteration = 0; iteration < 10_000; iteration += 1) {
      const { text, plants } = buildText(next);
      const store = createStore(`prop-${iteration}`);
      const result = await store.mask(
        text,
        plants.map((plant) => ({ start: plant.start, end: plant.end, type: plant.type }))
      );

      let expected = '';
      let cursor = 0;
      let ok = result.replacements.length === plants.length;
      plants.forEach((plant, index) => {
        const replacement = result.replacements[index];
        expected += text.slice(cursor, plant.start);
        if (!replacement) {
          ok = false;
          return;
        }
        expected += `{{secret:${replacement.n}:${plant.type}}}`;
        cursor = plant.end;
        ok &&=
          replacement.originalStart === plant.start &&
          replacement.originalEnd === plant.end &&
          result.text.slice(replacement.maskedStart, replacement.maskedEnd) ===
            `{{secret:${replacement.n}:${plant.type}}}`;
        checkedPlants += 1;
      });
      expected += text.slice(cursor);
      ok &&= result.text === expected;

      const restored = await store.unmask(result.text, 'local-unmask');
      ok &&= restored.text === text && restored.restored === plants.length;

      const serialised = [
        JSON.stringify(store),
        String(store),
        inspect(store),
        JSON.stringify(store.list()),
        JSON.stringify(result),
      ];
      for (const plant of plants) {
        ok &&= !result.text.includes(plant.value);
        ok &&= serialised.every((output) => !output.includes(plant.value));
      }
      if (!ok) failures.push(iteration);
      await store.dispose();
    }
    expect(failures).toEqual([]);
    expect(checkedPlants).toBeGreaterThan(10_000);
  }, 600_000);

  it('dedupe is stable: one value keeps one number across masks, and numbers stay unique', async () => {
    const next = mulberry32(7);
    const store = createStore('dedupe-prop');
    const values = new Set<string>();
    while (values.size < 200) values.add(makeValue(next));
    const numbers = new Map<string, number>();
    for (const value of values) {
      const first = await store.mask(`a ${value} b`, [{ start: 2, end: 2 + value.length, type: 'password' }]);
      numbers.set(value, first.replacements[0]?.n ?? -1);
      const second = await store.mask(`c ${value} d ${value}`, [
        { start: 2, end: 2 + value.length, type: 'token' },
        { start: 5 + value.length, end: 5 + 2 * value.length, type: 'other' },
      ]);
      expect(second.replacements.map((item) => item.n)).toEqual([numbers.get(value), numbers.get(value)]);
    }
    expect(new Set(numbers.values()).size).toBe(values.size);

    const [firstValue] = values;
    const oldNumber = firstValue === undefined ? -1 : (numbers.get(firstValue) ?? -1);
    expect(await store.forget(oldNumber)).toBe(true);
    if (firstValue !== undefined) {
      const remasked = await store.mask(`a ${firstValue} b`, [
        { start: 2, end: 2 + firstValue.length, type: 'password' },
      ]);
      expect(remasked.replacements[0]?.n).toBeGreaterThan(Math.max(...numbers.values()));
    }
    await store.dispose();
  }, 120_000);

  it('masking already-masked random text is a no-op', async () => {
    const next = mulberry32(99);
    for (let iteration = 0; iteration < 1_000; iteration += 1) {
      const { text, plants } = buildText(next);
      const store = createStore(`idem-${iteration}`);
      const once = await store.mask(
        text,
        plants.map((plant) => ({ start: plant.start, end: plant.end, type: plant.type }))
      );
      const twice = await store.mask(once.text, tokenSpans(once.text));
      expect(twice.text).toBe(once.text);
      expect(twice.replacements).toEqual([]);
      expect(twice.ignoredSpans).toBe(plants.length);
      await store.dispose();
    }
  }, 120_000);
});
