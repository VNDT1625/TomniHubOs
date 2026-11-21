/**
 * Deterministic, bounded Vietnamese/English STT recovery.
 *
 * Live Telegram chain: RNF (elsewhere) then CM (sttFusion, source 'M', ask-only).
 * Retired from the live chain (kept exported and directly tested, not run):
 * C: only an exact previously user-confirmed mishearing.
 * A (VC): word/phrase-level cross-language phonetic lookup from permitted vocabulary;
 *    tried, evidence insufficient, removed from the live flow.
 * B: whole-command similarity from previously confirmed commands.
 *
 * This module never invokes tools and never authorizes execution. Its output is a
 * suggestion that must be confirmed by the Telegram speaker.
 */
import type { FusionSuggestion } from './sttFusion';
export type SttCorrectionSource = 'C' | 'A' | 'B' | 'M';
export type SttCorrection = Readonly<{ text: string; source: SttCorrectionSource; confidence: number }>;
export type VerifiedMishearing = Readonly<{ heard: string; corrected: string }>;
export type SttCorrectionContext = Readonly<{
  vocabulary: readonly string[];
  verifiedCommands: readonly string[];
  confirmedMishearings: readonly VerifiedMishearing[];
}>;

const SENSITIVE =
  /(?:password|mật\s*khẩu|otp|api[_ -]?key|secret|token|bearer|private[_ -]?key|https?:\/\/|@|\b\d{5,}\b)/iu;
const WORD = /[\p{L}\p{M}\d_]+/gu;
const ACTIONS = new Set([
  'mở',
  'đóng',
  'bật',
  'tắt',
  'khóa',
  'khoá',
  'gửi',
  'xóa',
  'xoá',
  'chuyển',
  'chạy',
  'tăng',
  'giảm',
  'đặt',
  'tạo',
  'tìm',
  'phát',
  'chụp',
  'khởi',
  'dừng',
]);
const NEGATION = new Set(['không', 'đừng', 'chớ', 'hủy', 'huỷ', 'stop', 'cancel', 'never']);
const POLITE = new Set(['hãy', 'làm', 'ơn', 'giúp', 'tôi', 'bạn', 'vui', 'lòng']);
const APP_CONTEXT = new Set([
  'mở',
  'vào',
  'chạy',
  'bật',
  'đóng',
  'tìm',
  'trình',
  'duyệt',
  'trang',
  'ứng',
  'dụng',
  'tab',
  'khởi',
  'động',
  'phát',
]);
const NON_APP_CONTEXT = new Set(['ăn', 'uống', 'nấu', 'bữa', 'cơm', 'canh', 'thịt', 'rau']);

export const normalizeStt = (value: string): string =>
  value
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_]/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ');
const tokens = (value: string): string[] => normalizeStt(value).match(WORD) ?? [];
const fold = (value: string): string => normalizeStt(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd');
const spelling = (value: string): string =>
  fold(value)
    .replace(/chrome/gu, 'crom')
    .replace(/github/gu, 'githap')
    .replace(/youtube/gu, 'iutup')
    .replace(/browser/gu, 'brauzo')
    .replace(/spotify/gu, 'spotifai')
    .replace(/lofi/gu, 'lophai')
    .replace(/sh/gu, 's')
    .replace(/ph/gu, 'f')
    .replace(/th/gu, 't')
    .replace(/ch/gu, 'c')
    .replace(/ck/gu, 'c')
    .replace(/qu/gu, 'k')
    .replace(/oo/gu, 'u')
    .replace(/ou/gu, 'au')
    .replace(/ow/gu, 'au')
    .replace(/er/gu, 'o')
    .replace(/or/gu, 'o')
    .replace(/c(?=[aou])/gu, 'k')
    .replace(/x/gu, 'ks')
    .replace(/[\s_-]/gu, '');
const alias: Readonly<Record<string, readonly string[]>> = {
  chrome: ['crôm', 'cờ rôm', 'crom', 'trôm', 'trơm', 'rôm', 'cơm'],
  browser: ['bao giờ', 'bờ rao giờ', 'brao dơ', 'bờ rau dơ', 'brâu dơ'],
  github: ['gít hắp', 'gít háp', 'gít hub', 'gít húp'],
  youtube: ['du túp', 'iu túp', 'du tuýp'],
  spotify: ['spót ti phai', 'sờ pót ti phai'],
  lofi: ['lâu phi', 'lô phi'],
  'vs code': ['vi ét cốt', 'vi ét code', 'vi es code'],
  'visual studio code': ['vi sầu studio cốt', 'vi sầu studio cost', 'vi dồ stu đi ô cốt'],
  telegram: ['te le gram', 'te lê gram'],
  docker: ['đốc cơ', 'đóc kơ'],
  excel: ['éc xen', 'ếch xen'],
};
const distance = <T>(a: readonly T[], b: readonly T[]): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])));
    row = next;
  }
  return row[b.length];
};

const action = (words: readonly string[]): string | undefined =>
  words.slice(0, 5).find((token) => ACTIONS.has(token) || NEGATION.has(token));
/** An original explicit action/negation cannot silently change, disappear or be added. */
export const preservesSttAction = (heard: string, proposed: string): boolean => {
  const a = tokens(heard),
    b = tokens(proposed);
  if (action(a) !== action(b)) return false;
  if (a.filter((t) => NEGATION.has(t)).join('|') !== b.filter((t) => NEGATION.has(t)).join('|')) return false;
  return a.filter((t) => ACTIONS.has(t)).join('|') === b.filter((t) => ACTIONS.has(t)).join('|');
};
const eligible = (heard: string, proposed: string): boolean =>
  Boolean(
    heard &&
    proposed &&
    heard.length <= 160 &&
    proposed.length <= 160 &&
    !SENSITIVE.test(heard) &&
    !SENSITIVE.test(proposed) &&
    normalizeStt(heard) !== normalizeStt(proposed)
  );

/** C uses an exact normalized raw transcript, not an approximate whole-phrase match. */
export function correctionC(heard: string, history: readonly VerifiedMishearing[]): SttCorrection | undefined {
  if (!heard || heard.length > 160 || SENSITIVE.test(heard)) return undefined;
  const matched = history.filter((entry) => normalizeStt(entry.heard) === normalizeStt(heard));
  if (matched.length !== 1 || !eligible(heard, matched[0].corrected)) return undefined;
  return { text: matched[0].corrected, source: 'C', confidence: 1 };
}

const phoneticScore = (heard: string, term: string): number => {
  const termKey = normalizeStt(term);
  const heardKey = normalizeStt(heard);
  if (heardKey === termKey) return 1;
  const variants = [termKey, spelling(term), ...(alias[termKey] ?? [])];
  const sound = spelling(heard);
  let best = 0;
  for (const variant of variants) {
    const variantSound = spelling(variant);
    if (!variantSound || !sound) continue;
    const ratio = distance([...sound], [...variantSound]) / Math.max(sound.length, variantSound.length);
    best = Math.max(best, 1 - ratio);
  }
  return best;
};
const enoughContext = (words: string[], start: number, term: string): boolean => {
  if (words.some((word) => NON_APP_CONTEXT.has(word)) && !words.some((word) => APP_CONTEXT.has(word))) return false;
  const before = words.slice(Math.max(0, start - 5), start);
  const hasAppContext = before.some((word) => APP_CONTEXT.has(word));
  // A short or common Vietnamese word may only map to English with command context.
  return hasAppContext && !(term === 'chrome' && words.slice(0, start).includes('ăn'));
};
/** A: replace only one suspicious word/group; phonetic evidence + app context are mandatory. */
export function correctionA(heard: string, vocabulary: readonly string[]): SttCorrection | undefined {
  if (!heard || heard.length > 160 || SENSITIVE.test(heard)) return undefined;
  const parts = heard.match(/[\p{L}\p{M}\d_]+|[^\p{L}\p{M}\d_]+/gu) ?? [];
  const positions = parts
    .map((part, index) => ({ part, index }))
    .filter(({ part }) => /^[\p{L}\p{M}\d_]+$/u.test(part));
  const original = positions.map(({ part }) => normalizeStt(part));
  let best: SttCorrection | undefined;
  for (const raw of new Set(vocabulary.slice(0, 150).map(normalizeStt).filter(Boolean))) {
    if (raw.length < 3 || raw.length > 40) continue;
    // Include common names and user-selected words, but do not autocorrect generic Vietnamese words.
    if (!/^[a-z\d _-]+$/u.test(raw) || POLITE.has(raw)) continue;
    const variants = [raw, ...(alias[raw] ?? [])];
    for (let from = 0; from < positions.length; from++) {
      if (ACTIONS.has(original[from]) || NEGATION.has(original[from]) || POLITE.has(original[from])) continue;
      if (!enoughContext(original, from, raw)) continue;
      for (let count = 1; count <= Math.min(4, positions.length - from); count++) {
        const phrase = original.slice(from, from + count).join(' ');
        if (phrase === raw) continue;
        if (original.slice(from, from + count).some((v) => ACTIONS.has(v) || NEGATION.has(v))) continue;
        if (count > 1 && !variants.some((v) => tokens(v).length === count)) continue;
        const score = phoneticScore(phrase, raw);
        const threshold = count > 1 ? 0.86 : 0.8;
        if (score < threshold || (best && score <= best.confidence)) continue;
        const indices = positions.slice(from, from + count);
        const altered = [...parts];
        altered[indices[0].index] = raw;
        for (let k = indices[0].index + 1; k <= indices.at(-1)!.index; k++) altered[k] = '';
        const proposal = altered.join('');
        if (!eligible(heard, proposal) || !preservesSttAction(heard, proposal)) continue;
        best = { text: proposal, source: 'A', confidence: score };
      }
    }
  }
  return best;
}

/** B: match entire commands, with a separate phonetic comparison for renamed application tokens. */
export function correctionB(heard: string, confirmed: readonly string[]): SttCorrection | undefined {
  const base = tokens(heard);
  if (base.length < 2 || base.length > 22 || SENSITIVE.test(heard)) return undefined;
  const proposals: SttCorrection[] = [];
  for (const candidate of confirmed.slice(-32)) {
    if (!eligible(heard, candidate) || !preservesSttAction(heard, candidate)) continue;
    const target = tokens(candidate);
    if (!target.length || Math.abs(base.length - target.length) > 2) continue;
    const normalBase = base.filter((v) => !POLITE.has(v));
    const normalTarget = target.filter((v) => !POLITE.has(v));
    const lexical = 1 - distance(normalBase, normalTarget) / Math.max(normalBase.length, normalTarget.length);
    let phonetic = 0;
    if (normalBase.length === normalTarget.length) {
      phonetic =
        normalBase.reduce((total, v, i) => total + (v === normalTarget[i] ? 1 : phoneticScore(v, normalTarget[i])), 0) /
        normalBase.length;
    }
    const score = Math.max(lexical, phonetic);
    const changes = distance(normalBase, normalTarget);
    if (score < 0.77 || (changes > 2 && phonetic < 0.9)) continue;
    proposals.push({ text: candidate, source: 'B', confidence: score });
  }
  proposals.sort((a, b) => b.confidence - a.confidence);
  // Conflicting plausible commands must be resolved by the human, not arbitrarily ranked.
  if (proposals.length > 1 && proposals[0].confidence - proposals[1].confidence < 0.3) return undefined;
  return proposals[0];
}
export type SttStageResult = Readonly<{
  status: 'suggested' | 'none' | 'skipped';
  text?: string;
  reason?: 'no-history';
}>;
export type SttCorrectionTrace = Readonly<{
  selected?: SttCorrection;
  C: SttStageResult;
  A: SttStageResult;
  B: SttStageResult;
  /** M: context word memory (sttFusion); set by PersonalSttStore; the only live proposal source. */
  M?: SttStageResult;
  /** The CM suggestions behind `selected` when its source is 'M'; kept so the speaker's answer can be recorded. */
  fusion?: readonly FusionSuggestion[];
}>;

/** Retired stages: A (vocabulary corrector, VC), B (whole-command history) and C (exact confirmed-mishearing replay)
 * no longer run live. Their functions stay exported and directly tested. The trace has no proposal of its own:
 * CM ('M') is added by PersonalSttStore, and the speaker confirms every suggestion.
 */
export function traceSttCorrection(heard: string, context: SttCorrectionContext): SttCorrectionTrace {
  void heard;
  void context;
  return {
    selected: undefined,
    C: { status: 'skipped' },
    A: { status: 'skipped' },
    B: { status: 'skipped' },
  };
}

/** The A/B/C trace proposes nothing now; the live proposal comes from CM via PersonalSttStore. */
export function proposeSttCorrection(heard: string, context: SttCorrectionContext): SttCorrection | undefined {
  return traceSttCorrection(heard, context).selected;
}
