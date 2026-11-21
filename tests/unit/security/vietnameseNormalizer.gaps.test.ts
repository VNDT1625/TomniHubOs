import { describe, expect, it } from 'vitest';

import { findVietnameseCredentials } from '@/process/services/security/vietnameseNormalizer';

/**
 * Laya accuracy plan section 2.3 (probe table) as expected-behaviour cases.
 *
 * AP-10 recorded these as it.fails with a pinned current output. AP-12 repaired vietnameseNormalizer.ts, so every case
 * is a plain test now and must stay green. Format: "category:value" for each finding, in start order.
 * Test values are synthetic.
 */

const summarize = (input: string): string[] =>
  findVietnameseCredentials(input).map((finding) => `${finding.category}:${finding.value}`);

const GAP_CASES: ReadonlyArray<readonly [id: string, input: string, expected: readonly string[]]> = [
  ['G01 teencode in scan', 'm.k zalo abcxyz', ['credential:abcxyz']],
  ['G02 platform word is context, not value', 'mật khẩu wifi nhà tôi là Abc12345', ['credential:Abc12345']],
  ['G03 unaccented spaced phrase', 'mat khau wifi nha toi la Abc12345', ['credential:Abc12345']],
  ['G04 leetspeak platform word is not a value', 'mk z@lo abcxyz', ['credential:abcxyz']],
  ['G05 account with connector (vcb)', 'stk vcb của tôi là 0123456789', ['identity:0123456789']],
  ['G06 account with bank name (agribank)', 'stk agribank 0123456789', ['identity:0123456789']],
  ['G07 CCCD with connector', 'cccd của tôi 012345678901', ['identity:012345678901']],
  ['G08 CCCD phrase', 'căn cước 012345678901', ['identity:012345678901']],
  ['G09 phone seed', 'sdt 0912345678', ['identity:0912345678']],
  ['G10 typo keyword', 'paswrd: abcxyz123', ['credential:abcxyz123']],
  ['G11 English connector "is"', 'my password is hunter2hunter2', ['credential:hunter2hunter2']],
];

describe('vietnameseNormalizer probe table: former gaps closed by AP-12', () => {
  it('has unique gap ids', () => {
    const ids = GAP_CASES.map(([id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(GAP_CASES)('%s', (_id, input, expected) => {
    expect(summarize(input)).toEqual(expected);
  });
});

describe('vietnameseNormalizer probe table: cases that already behave (must stay green)', () => {
  const KNOWN_GOOD: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['mk cái app zalo lag quá', []],
    ['tôi tên Thuận, mk zalo 123456', ['credential:123456']],
    ['mk zalo abcxyz', ['credential:abcxyz']],
    ['số tài khoản 0123456789', ['identity:0123456789']],
    ['cccd 012345678901', ['identity:012345678901']],
    ['make build with benchmark and Makefile.mk in package', []],
    ['my password is expired', []],
  ];

  it.each(KNOWN_GOOD)('%s', (input, expected) => {
    expect(summarize(input)).toEqual(expected);
  });
});
