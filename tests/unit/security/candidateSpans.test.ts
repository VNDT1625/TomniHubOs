import { describe, expect, it } from 'vitest';

import {
  generateCandidateSpans,
  type CandidateSecretType,
  type CandidateSpan,
} from '@process/services/security/candidateSpans';

/*
 * All values in this file are synthetic. They come from a seeded PRNG or are hand-written fakes, and none of them is
 * a working credential. Failure messages are built from case ids, classes and lengths only, never from values.
 */

const RECALL_GATE = 0.99;
const MIN_POSITIVES = 200;
const MEAN_PER_WINDOW_LIMIT = 6;

type Rng = () => number;

type CaseClass = CandidateSecretType;

type CaseTag = 'vi' | 'en' | 'mixed' | 'slang' | 'unaccented' | 'spaced' | 'code_switch';

type SyntheticCase = Readonly<{
  id: string;
  text: string;
  /** 'none' marks a negative. */
  cls: CaseClass | 'none';
  tags: readonly CaseTag[];
  /** Original offsets of the secret value. Unused for negatives. */
  start: number;
  end: number;
}>;

type Miss = Readonly<{ id: string; cls: string; valueLength: number }>;

type Evaluation = Readonly<{
  positives: number;
  misses: readonly Miss[];
  recall: number;
  perClassRecall: Readonly<Record<string, string>>;
  tagCounts: Readonly<Record<string, number>>;
  precision: number;
  candidates: number;
  candidatesPerWindowMean: number;
  candidatesPerWindowMax: number;
}>;

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const UPPER_ALNUM = `${UPPER}0123456789`;
const SYMBOLS = '!@#$%&';

/** Mulberry32: a small seeded PRNG, so the synthetic set is the same on every run. */
const createRng = (seed: number): Rng => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

const chars = (rng: Rng, alphabet: string, length: number): string => {
  let out = '';
  for (let index = 0; index < length; index += 1) {
    out += alphabet.charAt(Math.floor(rng() * alphabet.length));
  }
  return out;
};

const pick = <T>(rng: Rng, items: readonly T[]): T => {
  const item = items[Math.floor(rng() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
};

/** Letters and digits with at least one upper case letter, one lower case letter and one digit. */
const mixed = (rng: Rng, length: number): string =>
  `${chars(rng, UPPER, 1)}${chars(rng, LOWER, 1)}${chars(rng, DIGITS, 1)}${chars(rng, ALNUM, length - 3)}`;

const passwordValue = (rng: Rng): string => {
  const base = mixed(rng, 8 + Math.floor(rng() * 5));
  return rng() < 0.3 ? `${base.slice(0, 5)}${pick(rng, [...SYMBOLS])}${base.slice(6)}` : base;
};

const pemBlock = (rng: Rng): string => {
  const lines = [0, 1, 2].map(() => chars(rng, `${ALNUM}+/`, 64));
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----`;
};

const jwtValue = (rng: Rng): string =>
  `eyJ${chars(rng, `${ALNUM}_-`, 16)}.${chars(rng, `${ALNUM}_-`, 24)}.${chars(rng, `${ALNUM}_-`, 20)}`;

const dbUrlValue = (rng: Rng, scheme: string): string =>
  `${scheme}://${mixed(rng, 12)}:${mixed(rng, 12)}@db${chars(rng, LOWER, 4)}.example.net:5432/appdb`;

const phoneValue = (rng: Rng): string => `0${pick(rng, [...'35789'])}${chars(rng, DIGITS, 8)}`;

/** Spaced groups, for example "+84 912 345 678" or "0912 345 678". */
const groupedPhone = (rng: Rng, prefix: string): string => {
  const rest = chars(rng, DIGITS, 9);
  return `${prefix}${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`;
};

type TemplateSpec = Readonly<{
  cls: CaseClass;
  tags: readonly CaseTag[];
  template: string;
  value: (rng: Rng) => string;
}>;

/** Positive templates. Each one contains exactly one {V} placeholder for the secret value. */
const POSITIVE_TEMPLATES: readonly TemplateSpec[] = [
  { cls: 'password', tags: ['vi'], template: 'mật khẩu của tôi là {V}', value: passwordValue },
  { cls: 'password', tags: ['vi', 'slang'], template: 'mk zalo {V}', value: passwordValue },
  { cls: 'password', tags: ['vi'], template: 'mật khẩu wifi nhà: {V}', value: passwordValue },
  { cls: 'password', tags: ['vi', 'unaccented'], template: 'mat khau cua toi la {V}', value: passwordValue },
  { cls: 'password', tags: ['mixed', 'slang'], template: 'pass wifi {V}', value: passwordValue },
  { cls: 'password', tags: ['en'], template: 'password is {V}', value: passwordValue },
  { cls: 'password', tags: ['vi', 'slang', 'spaced'], template: 'm k: {V}', value: passwordValue },
  { cls: 'password', tags: ['en', 'spaced'], template: 'p a s s w o r d: {V}', value: passwordValue },
  { cls: 'password', tags: ['code_switch', 'vi'], template: 'password của tôi là {V}', value: passwordValue },
  { cls: 'password', tags: ['code_switch', 'mixed'], template: 'pass Gmail: {V}', value: passwordValue },
  { cls: 'password', tags: ['en'], template: '"password": "{V}",', value: passwordValue },
  { cls: 'password', tags: ['vi', 'slang'], template: 'pw {V} nha', value: passwordValue },
  { cls: 'password', tags: ['slang', 'unaccented'], template: 'matkhau={V}', value: passwordValue },

  { cls: 'api_key', tags: ['mixed'], template: 'api key của tôi: {V}', value: (rng) => `sk-${chars(rng, ALNUM, 40)}` },
  { cls: 'api_key', tags: ['en'], template: 'API_KEY={V}', value: (rng) => `AIza${chars(rng, `${ALNUM}_-`, 35)}` },
  { cls: 'api_key', tags: ['vi'], template: 'Dùng key {V} để gọi API nhé', value: (rng) => `ghp_${chars(rng, ALNUM, 36)}` },
  { cls: 'api_key', tags: ['en'], template: 'access key id: {V}', value: (rng) => `AKIA${chars(rng, UPPER_ALNUM, 16)}` },
  { cls: 'api_key', tags: ['en'], template: 'stripe: {V}', value: (rng) => `sk_live_${chars(rng, ALNUM, 24)}` },
  { cls: 'api_key', tags: ['en'], template: 'slack bot token {V}', value: (rng) => `xoxb-${chars(rng, DIGITS, 11)}-${chars(rng, ALNUM, 24)}` },
  { cls: 'api_key', tags: ['en'], template: '{"secret_key": "{V}"}', value: (rng) => mixed(rng, 32) },
  { cls: 'api_key', tags: ['vi'], template: 'client secret là {V}', value: (rng) => mixed(rng, 28) },

  { cls: 'token', tags: ['en'], template: 'token: {V}', value: jwtValue },
  { cls: 'token', tags: ['en'], template: 'Authorization: Bearer {V}', value: (rng) => chars(rng, ALNUM, 40) },
  { cls: 'token', tags: ['vi'], template: 'mã OTP của bạn là {V}', value: (rng) => chars(rng, DIGITS, 6) },
  { cls: 'token', tags: ['vi'], template: 'mã xác thực: {V}', value: (rng) => chars(rng, DIGITS, 6) },

  { cls: 'private_key', tags: ['vi'], template: 'Khóa riêng:\n{V}\nGiữ kín nhé.', value: pemBlock },
  { cls: 'private_key', tags: ['en'], template: 'private key = {V}', value: pemBlock },

  { cls: 'connection_string', tags: ['en'], template: 'database url: {V}', value: (rng) => dbUrlValue(rng, 'postgres') },
  { cls: 'connection_string', tags: ['en'], template: 'DATABASE_URL={V}', value: (rng) => dbUrlValue(rng, 'mongodb+srv') },
  { cls: 'connection_string', tags: ['vi'], template: 'chuỗi kết nối: {V}', value: (rng) => dbUrlValue(rng, 'mysql') },

  { cls: 'bank_account', tags: ['slang', 'vi'], template: 'stk {V}', value: (rng) => chars(rng, DIGITS, 10) },
  { cls: 'bank_account', tags: ['vi'], template: 'số tài khoản: {V}', value: (rng) => chars(rng, DIGITS, 12) },
  { cls: 'bank_account', tags: ['slang', 'mixed'], template: 'tk vcb {V}', value: (rng) => chars(rng, DIGITS, 13) },
  { cls: 'bank_account', tags: ['vi', 'code_switch'], template: 'số tài khoản của tôi là {V}', value: (rng) => chars(rng, DIGITS, 11) },
  { cls: 'bank_account', tags: ['slang', 'spaced'], template: 'stk: {V}', value: (rng) => `${chars(rng, DIGITS, 4)} ${chars(rng, DIGITS, 4)} ${chars(rng, DIGITS, 4)}` },
  { cls: 'bank_account', tags: ['slang', 'en'], template: 'acc {V}', value: (rng) => chars(rng, DIGITS, 10) },
  { cls: 'bank_account', tags: ['vi', 'unaccented'], template: 'so tai khoan {V}', value: (rng) => chars(rng, DIGITS, 9) },

  { cls: 'id_number', tags: ['slang', 'vi'], template: 'cccd {V}', value: (rng) => chars(rng, DIGITS, 12) },
  { cls: 'id_number', tags: ['vi'], template: 'căn cước công dân: {V}', value: (rng) => chars(rng, DIGITS, 12) },
  { cls: 'id_number', tags: ['slang', 'vi'], template: 'cmnd {V}', value: (rng) => chars(rng, DIGITS, 9) },
  { cls: 'id_number', tags: ['vi'], template: 'chứng minh nhân dân {V}', value: (rng) => chars(rng, DIGITS, 9) },
  { cls: 'id_number', tags: ['en'], template: 'passport {V}', value: (rng) => `${chars(rng, UPPER, 1)}${chars(rng, DIGITS, 7)}` },
  { cls: 'id_number', tags: ['vi', 'unaccented'], template: 'can cuoc cong dan {V}', value: (rng) => chars(rng, DIGITS, 12) },

  { cls: 'phone', tags: ['slang', 'vi'], template: 'sdt {V}', value: phoneValue },
  { cls: 'phone', tags: ['vi'], template: 'số điện thoại: {V}', value: (rng) => groupedPhone(rng, '+84 ') },
  { cls: 'phone', tags: ['slang', 'spaced'], template: 'SĐT: {V}', value: (rng) => groupedPhone(rng, '0') },
  { cls: 'phone', tags: ['en'], template: 'phone {V}', value: phoneValue },
  { cls: 'phone', tags: ['slang'], template: 'dt: {V}', value: phoneValue },
  { cls: 'phone', tags: ['vi'], template: 'Liên hệ {V} nhé', value: phoneValue },

  { cls: 'generic_high_entropy', tags: ['vi'], template: 'Đoạn ngẫu nhiên {V} để thử.', value: (rng) => mixed(rng, 28) },
  { cls: 'generic_high_entropy', tags: ['en'], template: 'random string {V} done', value: (rng) => mixed(rng, 20) },
  { cls: 'generic_high_entropy', tags: ['vi'], template: 'Đây là {V}, bạn xem giúp.', value: (rng) => mixed(rng, 30) },
];

const CASES_PER_TEMPLATE = 6;

/** Builds positives from the templates with a fixed seed. Every case records the original value offsets. */
const buildPositives = (): SyntheticCase[] => {
  const rng = createRng(20261016);
  const cases: SyntheticCase[] = [];
  POSITIVE_TEMPLATES.forEach((spec, templateIndex) => {
    for (let round = 0; round < CASES_PER_TEMPLATE; round += 1) {
      const value = spec.value(rng);
      const start = spec.template.indexOf('{V}');
      const text = spec.template.replace('{V}', () => value);
      cases.push({
        id: `pos-${String(templateIndex).padStart(2, '0')}-${round}`,
        text,
        cls: spec.cls,
        tags: spec.tags,
        start,
        end: start + value.length,
      });
    }
  });
  return cases;
};

type NegativeCategory = 'colloquial' | 'placeholder' | 'public' | 'code_or_example';

/** Hard negatives. Colloquial, placeholder and public-number categories must produce no candidates. */
const HARD_NEGATIVES: readonly Readonly<{ category: NegativeCategory; text: string }>[] = [
  { category: 'colloquial', text: 'mk cái app zalo lag quá' },
  { category: 'colloquial', text: 'mk cái app lag quá, chán quá' },
  { category: 'colloquial', text: 'làm sao đổi mật khẩu zalo?' },
  { category: 'colloquial', text: 'làm sao đổi mật khẩu zalo không?' },
  { category: 'colloquial', text: 'mật khẩu là gì vậy?' },
  { category: 'colloquial', text: 'tk bị khóa rồi, buồn quá' },
  { category: 'colloquial', text: 'stk là gì nhỉ?' },
  { category: 'colloquial', text: 'cccd là gì vậy bạn?' },
  { category: 'colloquial', text: 'pass qua rồi' },
  { category: 'colloquial', text: 'đổi mật khẩu định kỳ bao lâu một lần' },
  { category: 'colloquial', text: 'mật khẩu mạnh gồm chữ hoa và số' },
  { category: 'colloquial', text: 'Vui lòng không chia sẻ mật khẩu cho người khác.' },
  { category: 'colloquial', text: 'password policy requires twelve characters' },
  { category: 'colloquial', text: 'Use the pass command to run tests' },
  { category: 'colloquial', text: 'token limit is high for long context' },
  { category: 'placeholder', text: 'password = <PASSWORD>' },
  { category: 'placeholder', text: 'pass wifi: ********' },
  { category: 'placeholder', text: 'password: ••••••••' },
  { category: 'placeholder', text: 'API_KEY=xxxxxxxxxxxxxxxx' },
  { category: 'placeholder', text: 'key = YOUR_API_KEY_HERE' },
  { category: 'placeholder', text: 'mật khẩu: {{secret:1}}' },
  { category: 'placeholder', text: 'token: [REDACTED]' },
  { category: 'placeholder', text: 'stk: XXXXXXXXXXXX' },
  { category: 'placeholder', text: 'cccd: <so cccd>' },
  { category: 'public', text: 'hotline công ty 1900 1234' },
  { category: 'public', text: 'Năm 2024 có nhiều thay đổi' },
  { category: 'public', text: 'ISBN 978-3-16-148410-0' },
  { category: 'public', text: 'Giá 150000 đồng mỗi tháng' },
  { category: 'public', text: 'Phiên bản 10.2.3 đã ra mắt' },
  { category: 'public', text: 'Số 1900 xxxx là tổng đài' },
  { category: 'public', text: 'sdt của công ty là 1900 6789' },
  { category: 'public', text: 'Mã đơn hàng 20241016123 đã giao' },
  { category: 'public', text: 'Ngày 16/10/2026 họp lúc 9h' },
  { category: 'public', text: 'Mã số thuế 0101234567 của công ty' },
  { category: 'code_or_example', text: 'const password = process.env.DB_PASSWORD;' },
  { category: 'code_or_example', text: 'Use key sk-test-EXAMPLE-0000 in the tests' },
  { category: 'code_or_example', text: 'token count: 4096 tokens per request' },
  { category: 'code_or_example', text: 'git commit 3f9a1c2b7d4e5f60718293a4b5c6d7e8f9012345' },
];

const buildNegatives = (): SyntheticCase[] =>
  HARD_NEGATIVES.map((negative, index): SyntheticCase => ({
    id: `neg-${negative.category}-${String(index).padStart(2, '0')}`,
    text: negative.text,
    cls: 'none',
    tags: [],
    start: -1,
    end: -1,
  }));

/** Runs the generator on every case and computes recall, precision and window counts. Holds no value text. */
const evaluate = (cases: readonly SyntheticCase[]): Evaluation => {
  const misses: Miss[] = [];
  const classTotals = new Map<string, { hit: number; total: number }>();
  const tagCounts: Record<string, number> = {};
  let positives = 0;
  let hits = 0;
  let candidates = 0;
  let overlapping = 0;
  let windowSum = 0;
  let windowCount = 0;
  let windowMax = 0;

  for (const testCase of cases) {
    const report = generateCandidateSpans(testCase.text);
    candidates += report.candidates.length;
    for (const window of report.windows) {
      const count = window.candidateIndexes.length;
      windowSum += count;
      windowCount += 1;
      windowMax = Math.max(windowMax, count);
    }
    if (testCase.cls === 'none') continue;

    positives += 1;
    for (const tag of testCase.tags) tagCounts[tag] = (tagCounts[tag] ?? 0) + 1;
    for (const candidate of report.candidates) {
      if (candidate.start < testCase.end && testCase.start < candidate.end) overlapping += 1;
    }
    const bucket = classTotals.get(testCase.cls) ?? { hit: 0, total: 0 };
    bucket.total += 1;
    const covered = report.candidates.some((c) => c.start <= testCase.start && testCase.end <= c.end);
    if (covered) {
      hits += 1;
      bucket.hit += 1;
    } else {
      misses.push({ id: testCase.id, cls: testCase.cls, valueLength: testCase.end - testCase.start });
    }
    classTotals.set(testCase.cls, bucket);
  }

  return {
    positives,
    misses,
    recall: positives === 0 ? 0 : hits / positives,
    perClassRecall: Object.fromEntries(
      Array.from(classTotals, ([cls, bucket]) => [cls, `${bucket.hit}/${bucket.total}`])
    ),
    tagCounts,
    precision: candidates === 0 ? 0 : overlapping / candidates,
    candidates,
    candidatesPerWindowMean: windowCount === 0 ? 0 : windowSum / windowCount,
    candidatesPerWindowMax: windowMax,
  };
};

/** Builds the gate failure message from ids, classes and lengths only. */
const formatRecallFailure = (evaluation: Evaluation): string => {
  const shown = evaluation.misses
    .slice(0, 20)
    .map((miss) => `${miss.id} (${miss.cls}, value length ${miss.valueLength})`);
  return `candidate recall ${(evaluation.recall * 100).toFixed(2)}% is below ${RECALL_GATE * 100}%; missed: ${shown.join('; ')}`;
};

const assertRecallGate = (evaluation: Evaluation): void => {
  if (evaluation.recall < RECALL_GATE) throw new Error(formatRecallFailure(evaluation));
};

const sliceOf = (text: string, candidate: CandidateSpan): string => text.slice(candidate.start, candidate.end);

const BENIGN_SENTENCE = 'Hôm nay trời đẹp, mình đi làm sớm và họp với nhóm về kế hoạch quý sau. ';

describe('generateCandidateSpans: cue words and values', () => {
  it('returns the exact original offsets of a value after a slang cue', () => {
    const text = 'mk zalo Qx7pLm2';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === 'Qx7pLm2');
    expect(match?.type).toBe('password');
    expect(match?.source).toBe('cue_value');
  });

  it('maps a value found in a collapsed variant back to the original text', () => {
    const text = 'm k: Qx7pLm2';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === 'Qx7pLm2');
    expect(match?.variant).toBe('collapsed');
    expect(match?.type).toBe('password');
  });

  it('keeps the original offsets when a glued value follows an equals sign', () => {
    const text = 'matkhau=Ab3dEf6h';
    const report = generateCandidateSpans(text);
    expect(report.candidates.some((candidate) => sliceOf(text, candidate) === 'Ab3dEf6h')).toBe(true);
  });

  it('does not treat a colloquial cue as a value', () => {
    expect(generateCandidateSpans('mk cái app lag quá').candidates).toHaveLength(0);
  });
});

describe('generateCandidateSpans: bank and platform words are context, not values', () => {
  const brands = ['vcb', 'agribank', 'techcombank', 'mb', 'bidv', 'vietcombank', 'momo', 'zalo', 'wifi'];

  for (const brand of brands) {
    it(`skips "${brand}" after a bank cue and reports the digits that follow`, () => {
      const text = `stk ${brand} 0123456789`;
      const report = generateCandidateSpans(text);
      expect(report.candidates.some((candidate) => sliceOf(text, candidate) === brand)).toBe(false);
      const match = report.candidates.find((candidate) => sliceOf(text, candidate) === '0123456789');
      expect(match?.type).toBe('bank_account');
    });
  }

  it('reports the digits after a bank name, a possessive and a connector', () => {
    const text = 'stk agribank của tôi là 0123456789';
    const report = generateCandidateSpans(text);
    expect(report.candidates.some((candidate) => sliceOf(text, candidate) === 'agribank')).toBe(false);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === '0123456789');
    expect(match?.type).toBe('bank_account');
    expect(match?.cue).toBe('strong');
  });

  it('reports the value after a connector that follows wifi and home words', () => {
    const text = 'mật khẩu wifi nhà tôi là Abc12345';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === 'Abc12345');
    expect(match?.type).toBe('password');
    expect(match?.cue).toBe('strong');
  });

  it('reports the value after a platform word with no connector', () => {
    const text = 'mk zalo abcxyz';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === 'abcxyz');
    expect(match?.type).toBe('password');
  });

  it('reports the value after a place word and a colon', () => {
    const text = 'pass wifi quán: Xy7#kLm2';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === 'Xy7#kLm2');
    expect(match?.type).toBe('password');
  });
});

describe('generateCandidateSpans: known key formats', () => {
  const pem = '-----BEGIN PRIVATE KEY-----\nAb3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z\n-----END PRIVATE KEY-----';
  const cases: readonly Readonly<{ label: string; value: string; type: CandidateSecretType; text: string }>[] = [
    { label: 'openai-style key', value: 'sk-Ab3dEf6hIj9kLm2nOp5qRs8t', type: 'api_key', text: 'Key: sk-Ab3dEf6hIj9kLm2nOp5qRs8t' },
    { label: 'github token', value: 'ghp_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7c', type: 'token', text: 'ghp_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7c' },
    { label: 'aws access key id', value: 'AKIAABCD1234EFGH5678', type: 'api_key', text: 'id AKIAABCD1234EFGH5678 ok' },
    { label: 'jwt', value: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.Qx7pLm2Abc_def-GHI', type: 'token', text: 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.Qx7pLm2Abc_def-GHI' },
    { label: 'pem block', value: pem, type: 'private_key', text: `Khóa:\n${pem}\nHết.` },
    { label: 'database url with credentials', value: 'postgres://app_user:Ab3dEf6hIj9kL@db.example.net:5432/appdb', type: 'connection_string', text: 'url postgres://app_user:Ab3dEf6hIj9kL@db.example.net:5432/appdb' },
  ];

  for (const formatCase of cases) {
    it(`finds the whole ${formatCase.label}`, () => {
      const report = generateCandidateSpans(formatCase.text);
      const match = report.candidates.find((candidate) => sliceOf(formatCase.text, candidate) === formatCase.value);
      expect(match?.type).toBe(formatCase.type);
      expect(match?.cue).toBe('strong');
    });
  }
});

describe('generateCandidateSpans: digit runs and entropy', () => {
  it('finds a spaced bank number near a bank cue', () => {
    const text = 'stk 0123 4567 8901 của tôi';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === '0123 4567 8901');
    expect(match?.type).toBe('bank_account');
  });

  it('finds an international phone number near a phone cue', () => {
    const text = 'số điện thoại: +84 912 345 678';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === '+84 912 345 678');
    expect(match?.type).toBe('phone');
  });

  it('finds an unlabelled Vietnamese mobile number by shape, with no cue', () => {
    const text = 'Liên hệ 0912345678 nhé';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === '0912345678');
    expect(match?.type).toBe('phone');
    expect(match?.cue).toBe('none');
  });

  it('finds an unlabelled high-entropy token', () => {
    const text = 'Đoạn ngẫu nhiên Ab3dEf6hIj9kLm2nOp5qRs8t để thử.';
    const report = generateCandidateSpans(text);
    const match = report.candidates.find((candidate) => sliceOf(text, candidate) === 'Ab3dEf6hIj9kLm2nOp5qRs8t');
    expect(match?.type).toBe('generic_high_entropy');
    expect(match?.source).toBe('entropy');
    expect(match?.cue).toBe('none');
  });

  it('does not report a UUID as a high-entropy token', () => {
    const report = generateCandidateSpans('request 550e8400-e29b-41d4-a716-446655440000 done');
    expect(report.candidates).toHaveLength(0);
  });
});

describe('generateCandidateSpans: hard negatives', () => {
  const quietCategories: readonly NegativeCategory[] = ['colloquial', 'placeholder', 'public'];

  for (const category of quietCategories) {
    it(`produces no candidates for ${category} negatives`, () => {
      const failing = HARD_NEGATIVES.filter(
        (negative) => negative.category === category && generateCandidateSpans(negative.text).candidates.length > 0
      );
      expect(failing.map((negative) => negative.category)).toEqual([]);
    });
  }
});

describe('generateCandidateSpans: windows for long text', () => {
  it('plans one window for short text', () => {
    const text = 'mk zalo Qx7pLm2';
    const report = generateCandidateSpans(text);
    expect(report.windows).toEqual([{ start: 0, end: text.length, candidateIndexes: [0] }]);
    expect(report.partialCoverage).toBe(false);
  });

  it('covers a head secret, a middle secret and a tail secret in long text', () => {
    const filler = BENIGN_SENTENCE.repeat(80);
    const text = `stk 0123456789 của tôi. ${filler}mk zalo Qx7pLm2 ${filler}cccd 012345678901`;
    const report = generateCandidateSpans(text);
    expect(report.windows.length).toBeLessThanOrEqual(4);
    for (const window of report.windows) expect(window.end - window.start).toBeLessThanOrEqual(1024);
    expect(report.partialCoverage).toBe(false);
    expect(report.uncoveredCandidateIndexes).toEqual([]);
    expect(report.candidates.some((candidate) => sliceOf(text, candidate) === 'Qx7pLm2')).toBe(true);
    expect(report.candidates.some((candidate) => sliceOf(text, candidate) === '012345678901')).toBe(true);
  });

  it('keeps every candidate in the report and flags partial coverage beyond the window budget', () => {
    const filler = BENIGN_SENTENCE.repeat(20);
    const parts = Array.from({ length: 8 }, (_unused, index) => `mk zalo Qx${index}7pLm${index} ${filler}`);
    const text = parts.join('');
    const report = generateCandidateSpans(text);
    expect(report.candidates.length).toBeGreaterThanOrEqual(8);
    expect(report.windows.length).toBeLessThanOrEqual(4);
    expect(report.partialCoverage).toBe(true);
    expect(report.uncoveredCandidateIndexes.length).toBeGreaterThan(0);
  });

  it('rejects window options out of range', () => {
    expect(() => generateCandidateSpans('mk zalo Qx7pLm2', { windowChars: 10 })).toThrow(RangeError);
    expect(() => generateCandidateSpans('mk zalo Qx7pLm2', { maxWindows: 0 })).toThrow(RangeError);
  });

  it('returns sorted candidates with offsets inside the text and no value field', () => {
    const text = 'mk zalo Qx7pLm2, stk 0123456789, Ab3dEf6hIj9kLm2nOp5qRs8t';
    const report = generateCandidateSpans(text);
    for (let index = 0; index < report.candidates.length; index += 1) {
      const candidate = report.candidates[index];
      expect(candidate.start).toBeGreaterThanOrEqual(0);
      expect(candidate.end).toBeLessThanOrEqual(text.length);
      expect(candidate.end).toBeGreaterThan(candidate.start);
      if (index > 0) expect(candidate.start).toBeGreaterThanOrEqual(report.candidates[index - 1].start);
      expect(Object.keys(candidate).sort()).toEqual(['cue', 'end', 'source', 'start', 'type', 'variant']);
    }
  });
});

describe('synthetic candidate-recall evaluation (AP-13)', () => {
  const positives = buildPositives();
  const cases = [...positives, ...buildNegatives()];

  it('builds at least 200 positives that cover every class and every language and style tag', () => {
    const evaluation = evaluate(cases);
    expect(evaluation.positives).toBeGreaterThanOrEqual(MIN_POSITIVES);
    const classes = new Set(positives.map((testCase) => testCase.cls));
    expect(classes.size).toBe(9);
    const requiredTags: readonly CaseTag[] = ['vi', 'en', 'mixed', 'slang', 'unaccented', 'spaced', 'code_switch'];
    for (const tag of requiredTags) expect(evaluation.tagCounts[tag] ?? 0).toBeGreaterThanOrEqual(10);
  });

  it('reaches candidate recall of at least 99% on the positives', () => {
    const evaluation = evaluate(cases);
    console.info(
      [
        `AP-13 candidate recall ${(evaluation.recall * 100).toFixed(2)}% over ${evaluation.positives} positives`,
        `per class ${JSON.stringify(evaluation.perClassRecall)}`,
        `precision ${(evaluation.precision * 100).toFixed(1)}% over ${evaluation.candidates} candidates`,
        `candidates per window mean ${evaluation.candidatesPerWindowMean.toFixed(2)} max ${evaluation.candidatesPerWindowMax}`,
      ].join('\n')
    );
    assertRecallGate(evaluation);
  });

  it('keeps the mean candidates per window below 6', () => {
    const evaluation = evaluate(cases);
    expect(evaluation.candidatesPerWindowMean).toBeLessThan(MEAN_PER_WINDOW_LIMIT);
  });

  it('is deterministic for the same input', () => {
    const sample = cases.slice(0, 40).map((testCase) => testCase.text);
    for (const text of sample) {
      expect(generateCandidateSpans(text)).toEqual(generateCandidateSpans(text));
    }
  });
});

describe('gate failure messages never print secret values', () => {
  it('names the case and keeps the planted value out of the message and the report', () => {
    // A letters-only value after an ambiguous cue is a deliberate miss. The value is synthetic.
    const planted = 'Vxkqmwplrt';
    const cases: readonly SyntheticCase[] = [
      { id: 'planted-miss-1', text: `token ${planted} nhé`, cls: 'password', tags: ['slang'], start: 6, end: 6 + planted.length },
    ];
    const evaluation = evaluate(cases);
    expect(evaluation.misses.map((miss) => miss.id)).toEqual(['planted-miss-1']);

    let message = '';
    try {
      assertRecallGate(evaluation);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('planted-miss-1');
    expect(message).not.toContain(planted);
    expect(JSON.stringify(generateCandidateSpans(cases[0].text))).not.toContain(planted);
  });
});
