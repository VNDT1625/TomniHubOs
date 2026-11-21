import { describe, expect, it } from 'vitest';

import {
  cleanTeencode,
  findVietnameseCredentials,
  normalizeOutboundText,
  normalizeVietnameseSlang,
  redactVietnameseCredentials,
} from '@/process/services/security/vietnameseNormalizer';

/** Mulberry32: a seeded generator so the property test is reproducible. */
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
  'mật khẩu',
  'mat khau',
  'stk',
  'số tài khoản',
  'cccd',
  'căn cước',
  'sdt',
  'pass',
  'paswrd',
  'wifi',
  'zalo',
  'z@lo',
  'm.k',
  'của tôi',
  'là',
  'is',
  ':',
  '=',
  ' ',
  '  ',
  '\n',
  ',',
  'abcxyz',
  'Abc12345',
  '0123456789',
  '012345678901',
  'cái',
  'app',
  'lag',
  'quá',
  'make',
  'Makefile.mk',
  '😀',
  'a',
  '.',
];

describe('vietnameseNormalizer', () => {
  describe('cleanTeencode', () => {
    it('removes invisible unicode characters', () => {
      const input = 'a\u200Bp\u200Ci\u200D_\uFEFFk\u2060e\u2069y';
      expect(cleanTeencode(input)).toBe('api_key');
    });

    it('collapses separated letters such as m.k or z.a.l.o', () => {
      expect(cleanTeencode('m.k')).toBe('mk');
      expect(cleanTeencode('m_k')).toBe('mk');
      expect(cleanTeencode('p-a-s-s')).toBe('pass');
    });

    it('normalizes leetspeak @ within words', () => {
      expect(cleanTeencode('z@lo')).toBe('zalo');
      expect(cleanTeencode('p@ss')).toBe('pass');
    });

    it('leaves standard text unchanged', () => {
      expect(cleanTeencode('Hello world')).toBe('Hello world');
      expect(cleanTeencode('')).toBe('');
    });
  });

  describe('normalizeVietnameseSlang', () => {
    it('expands mk to mật khẩu with word boundaries', () => {
      const input = 'hãy nhập mk zalo 032910800000';
      const output = normalizeVietnameseSlang(input);
      expect(output).toBe('hãy nhập mật khẩu Zalo 032910800000');
    });

    it('expands account and PII abbreviations', () => {
      const input = 'stk vcb của tôi là 123456, cccd là 012345678901';
      const output = normalizeVietnameseSlang(input);
      expect(output).toBe('số tài khoản Vietcombank của tôi là 123456, căn cước công dân là 012345678901');
    });

    it('does not replace substrings in English words or filenames', () => {
      const input = 'make build with benchmark and Makefile.mk in package';
      const output = normalizeVietnameseSlang(input);
      expect(output).toBe('make build with benchmark and Makefile.mk in package');
    });
  });

  describe('normalizeOutboundText', () => {
    it('handles combined teencode and slang expansion end-to-end', () => {
      const input = 'tôi tên là Thuận , m.k z@lo 032910800000';
      const output = normalizeOutboundText(input);
      expect(output).toBe('tôi tên là Thuận , mật khẩu Zalo 032910800000');
    });
  });
});

describe('findVietnameseCredentials: findings at original offsets (AP-12)', () => {
  it('reports the value of a teencode-obfuscated keyword at its original position', () => {
    const input = 'm.k zalo abcxyz';
    expect(findVietnameseCredentials(input)).toEqual([
      { label: 'password', category: 'credential', value: 'abcxyz', start: 9, end: 15 },
    ]);
  });

  it('reports a value that follows a connector phrase at its original position', () => {
    const input = 'stk vcb của tôi là 0123456789';
    const start = input.indexOf('0123456789');
    expect(findVietnameseCredentials(input)).toEqual([
      { label: 'identity_number', category: 'identity', value: '0123456789', start, end: start + 10 },
    ]);
  });

  it('never reports a platform word as the value', () => {
    const input = 'mật khẩu wifi nhà tôi là Abc12345';
    const start = input.indexOf('Abc12345');
    expect(findVietnameseCredentials(input)).toEqual([
      { label: 'password', category: 'credential', value: 'Abc12345', start, end: start + 8 },
    ]);
  });

  it('keeps findings sorted, non-overlapping, and equal to the original slice', () => {
    const input = 'mk zalo abcxyz, stk vcb của tôi là 0123456789, cccd 012345678901';
    const findings = findVietnameseCredentials(input);
    expect(findings.map((finding) => finding.value)).toEqual(['abcxyz', '0123456789', '012345678901']);
    for (const [index, finding] of findings.entries()) {
      expect(input.slice(finding.start, finding.end)).toBe(finding.value);
      if (index > 0) expect(finding.start).toBeGreaterThanOrEqual(findings[index - 1]?.end ?? 0);
    }
  });

  it('redacts the value at its original position and keeps the keyword', () => {
    expect(redactVietnameseCredentials('mk zalo abcxyz, stk vcb của tôi là 0123456789')).toBe(
      'mk zalo [REDACTED], stk vcb của tôi là [REDACTED]'
    );
  });

  it('property: over 3,000 seeded strings, findings are in range, non-overlapping, and gone after redaction', () => {
    const next = mulberry32(20261017);
    const failures: string[] = [];
    for (let i = 0; i < 3_000; i += 1) {
      let input = '';
      const parts = Math.floor(next() * 14);
      for (let part = 0; part < parts; part += 1) {
        input += FRAGMENTS[Math.floor(next() * FRAGMENTS.length)] ?? '';
      }
      const findings = findVietnameseCredentials(input);
      let previousEnd = 0;
      for (const finding of findings) {
        const ok =
          finding.start >= previousEnd &&
          finding.end > finding.start &&
          input.slice(finding.start, finding.end) === finding.value;
        if (!ok && failures.length < 5) failures.push(`bad finding in ${JSON.stringify(input)}`);
        previousEnd = finding.end;
      }
      // Masking must leave nothing that the scanner still finds (E10: no success on unchanged text).
      const masked = redactVietnameseCredentials(input);
      if (findVietnameseCredentials(masked).length > 0 && failures.length < 5) {
        failures.push(`still findings after redaction: ${JSON.stringify(input)} -> ${JSON.stringify(masked)}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
