import { describe, expect, it } from 'vitest';

import { fuseBySpan, isVietnameseSyllable, routeByLanguage, routeTranscript, type TimedWord } from '@process/services/telegram/sttMixed';

const w = (text: string, s: number, e: number, p: number): TimedWord => ({ w: text, s, e, p });

describe('sttMixed routing', () => {
  it('routes only confident single-language clips', () => {
    expect(routeByLanguage({ vi: 0.95, en: 0.02 })).toBe('vi');
    expect(routeByLanguage({ vi: 0.05, en: 0.9 })).toBe('en');
    expect(routeByLanguage({ vi: 0.5, en: 0.4 })).toBe('both');
  });

  it('recognizes Vietnamese syllables and rejects English-looking ones', () => {
    for (const ok of ['mở', 'trình', 'duyệt', 'nghiêng', 'quá']) expect(isVietnameseSyllable(ok)).toBe(true);
    for (const bad of ['wat', 'name', 'your', 'settings']) expect(isVietnameseSyllable(bad)).toBe(false);
  });
});

describe('sttMixed span fusion', () => {
  const vi = [w('mở', 0, 0.3, 0.95), w('file', 0.3, 0.6, 0.9), w('wat', 0.9, 1.1, 0.3), w('dơ', 1.1, 1.3, 0.35), w('nem', 1.3, 1.6, 0.4)];
  const en = [w('mở', 0, 0.3, 0.2), w('file', 0.3, 0.6, 0.5), w("what's", 0.9, 1.15, 0.9), w('your', 1.15, 1.35, 0.92), w('name', 1.35, 1.6, 0.95)];

  it('replaces only the suspicious span and keeps the confident Vietnamese words', () => {
    const result = fuseBySpan(vi, en);
    expect(result.text).toBe("mở file what's your name");
    expect(result.edits).toHaveLength(1);
    expect(result.edits[0].from).toBe('wat dơ nem');
  });

  it('keeps the Vietnamese pass when English is not more confident', () => {
    const weak = en.map(x => ({ ...x, p: 0.2 }));
    expect(fuseBySpan(vi, weak).edits).toHaveLength(0);
  });

  it('never swaps in non-Latin or accented English-pass words', () => {
    const garbled = [...en.slice(0, 2), w('quá', 0.9, 1.15, 0.99), w('trẻ', 1.15, 1.35, 0.99), w('niềm', 1.35, 1.6, 0.99)];
    expect(fuseBySpan(vi, garbled).edits).toHaveLength(0);
  });

  it('uses the whole-clip pass when the route is unambiguous', () => {
    const result = routeTranscript({ lid: { vi: 0.01, en: 0.97 }, vi: { text: 'x', words: vi }, en: { text: "what's your name", words: en } });
    expect(result.route).toBe('en');
    expect(result.text).toBe("what's your name");
  });
});
