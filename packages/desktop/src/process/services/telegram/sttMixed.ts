/**
 * EXPERIMENTAL, not wired into the Telegram pipeline.
 *
 * Vietnamese/English routing for local Whisper output. A Vietnamese-tuned model turns English phrases into
 * unstable Vietnamese-looking syllables ("wat dơ nem"), so a whole-clip choice between two models cannot fix
 * a mixed sentence. This module therefore (1) routes clearly single-language clips by language probabilities
 * and (2) for everything else finds suspicious spans in the Vietnamese transcript and replaces only those spans
 * with the multilingual model's words for the same time range. Every result lists its edits so the speaker can
 * confirm them; nothing here authorizes execution.
 */
export type TimedWord = Readonly<{ w: string; s: number; e: number; p: number }>;
export type LangProbs = Readonly<{ vi: number; en: number }>;
export type LanguageRoute = 'vi' | 'en' | 'both';

export const ROUTE_CONFIDENCE = 0.8;
export const routeByLanguage = (lid: LangProbs, confidence = ROUTE_CONFIDENCE): LanguageRoute =>
  lid.en >= confidence ? 'en' : lid.vi >= confidence ? 'vi' : 'both';

const VOWELS = 'aàáảãạăằắẳẵặâầấẩẫậeèéẻẽẹêềếểễệiìíỉĩịoòóỏõọôồốổỗộơờớởỡợuùúủũụưừứửữựyỳýỷỹỵ';
const SYLLABLE = new RegExp(`^(?:ngh|ng|nh|ph|th|tr|ch|gh|gi|kh|qu|[bcdđghklmnpqrstvx])?[${VOWELS}]{1,3}(?:ch|ng|nh|[cmnpt])?$`, 'u');
const clean = (word: string): string => word.normalize('NFC').toLowerCase().replace(/[^\p{L}']/gu, '');
/** True when the token could be a Vietnamese syllable ("wat", "name" cannot). */
export const isVietnameseSyllable = (word: string): boolean => {
  const w = clean(word);
  return w.length > 0 && SYLLABLE.test(w);
};
const isPlainLatin = (word: string): boolean => /^[a-z']+$/u.test(clean(word));

export type MixedOptions = Readonly<{
  /** Words below this probability are suspicious in the Vietnamese pass. */
  lowProbability?: number;
  /** Non-Vietnamese-looking words at or above this probability are trusted (a real English word). */
  trustedProbability?: number;
  /** The English pass must beat the Vietnamese pass on the span by this much. */
  margin?: number;
  /** Tolerance, in seconds, when matching English words to a suspicious span. */
  slack?: number;
  mergeGap?: number;
}>;
export type SpanEdit = Readonly<{ start: number; end: number; from: string; to: string; vietnameseP: number; englishP: number }>;
export type MixedResult = Readonly<{ text: string; edits: SpanEdit[]; suspects: Array<{ start: number; end: number; text: string }> }>;

const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);
const join = (words: readonly string[]): string => words.join(' ').replace(/\s+([,.;:!?])/gu, '$1').trim();

/** Replace only the spans of the Vietnamese transcript that look wrong and that English words explain better. */
export function fuseBySpan(vi: readonly TimedWord[], en: readonly TimedWord[], options: MixedOptions = {}): MixedResult {
  const lowP = options.lowProbability ?? 0.6;
  const margin = options.margin ?? 0.05;
  const slack = options.slack ?? 0.2;
  const mergeGap = options.mergeGap ?? 0.25;

  // A word that is not a Vietnamese syllable is only suspect when the model was not sure either.
  const flagged = vi.map(word => word.p < lowP || (!isVietnameseSyllable(word.w) && word.p < (options.trustedProbability ?? 0.85)));
  const runs: Array<{ from: number; to: number }> = [];
  for (let i = 0; i < vi.length; i++) {
    if (!flagged[i]) continue;
    const last = runs.at(-1);
    if (last && (last.to === i - 1 || vi[i].s - vi[last.to].e <= mergeGap)) last.to = i;
    else runs.push({ from: i, to: i });
  }
  const edits: SpanEdit[] = [];
  const suspects: MixedResult['suspects'] = [];
  const out: string[] = [];
  let cursor = 0;
  for (const run of runs) {
    const span = vi.slice(run.from, run.to + 1);
    const start = span[0].s;
    const end = span.at(-1)!.e;
    suspects.push({ start, end, text: join(span.map(x => x.w)) });
    out.push(...vi.slice(cursor, run.from).map(x => x.w));
    cursor = run.to + 1;
    const inside = en.filter(x => (x.s + x.e) / 2 >= start - slack && (x.s + x.e) / 2 <= end + slack);
    const viP = mean(span.map(x => x.p));
    const enP = mean(inside.map(x => x.p));
    if (inside.length && inside.every(x => isPlainLatin(x.w)) && enP >= viP + margin) {
      edits.push({ start, end, from: join(span.map(x => x.w)), to: join(inside.map(x => x.w)), vietnameseP: viP, englishP: enP });
      out.push(...inside.map(x => x.w));
    } else {
      out.push(...span.map(x => x.w));
    }
  }
  out.push(...vi.slice(cursor).map(x => x.w));
  return { text: join(out), edits, suspects };
}

export type RoutedTranscript = Readonly<{ route: LanguageRoute; text: string; edits: SpanEdit[]; suspects: MixedResult['suspects'] }>;

/** Full decision for one clip, given the language probabilities and both passes' outputs. */
export function routeTranscript(input: {
  lid: LangProbs;
  vi: { text: string; words: readonly TimedWord[] };
  en: { text: string; words: readonly TimedWord[] };
  options?: MixedOptions;
  confidence?: number;
}): RoutedTranscript {
  const route = routeByLanguage(input.lid, input.confidence);
  if (route === 'vi') return { route, text: input.vi.text, edits: [], suspects: [] };
  if (route === 'en') return { route, text: input.en.text, edits: [], suspects: [] };
  const fused = fuseBySpan(input.vi.words, input.en.words, input.options);
  return { route, ...fused };
}
