/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { SUPERTONIC3_LANGUAGES, normalizeLocalTtsLanguage } from '@/common/types/provider/localVoice';

/** Character limit for Korean/Japanese chunks; CJK output degrades past this. */
const CJK_CHUNK_LIMIT = 120;
const DEFAULT_CHUNK_LIMIT = 300;

/** Unicode code point -> embedding index, as shipped by the model snapshot. */
export type TtsUnicodeIndexer = Record<string, number>;

export type TtsTextBatch = {
  textIds: number[][];
  textMask: number[][][];
};

const EMOJI_PATTERN =
  /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu;

const SYMBOL_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['–', '-'],
  ['‑', '-'],
  ['—', '-'],
  ['_', ' '],
  ['\u201C', '"'],
  ['\u201D', '"'],
  ['\u2018', "'"],
  ['\u2019', "'"],
  ['´', "'"],
  ['`', "'"],
  ['[', ' '],
  [']', ' '],
  ['|', ' '],
  ['/', ' '],
  ['#', ' '],
  ['→', ' '],
  ['←', ' '],
];

const EXPRESSION_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['@', ' at '],
  ['e.g.,', 'for example, '],
  ['i.e.,', 'that is, '],
];

const TERMINAL_PUNCTUATION = /[.!?;:,'")\]}…。」』】〉》›»]$/;
const SENTENCE_BOUNDARY =
  /(?<!Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|Sr\.|Jr\.|Ph\.D\.|etc\.|e\.g\.|i\.e\.|vs\.|Inc\.|Ltd\.|Co\.|Corp\.|St\.|Ave\.|Blvd\.)(?<!\b[A-Z]\.)(?<=[.!?])\s+/;

const SUPPORTED_TAGS = new Set<string>(SUPERTONIC3_LANGUAGES);

/** Rejects tags the model frontend cannot read before any work is queued. */
export const assertSupportedTtsLanguage = (language: string): string => {
  const base = normalizeLocalTtsLanguage(language);
  if (!SUPPORTED_TAGS.has(base)) throw new Error(`LOCAL_TTS_LANGUAGE_UNSUPPORTED:${base || 'empty'}`);
  return base;
};

export const lengthToMask = (lengths: readonly number[]): number[][][] => {
  const maxLen = Math.max(...lengths);
  return lengths.map((length) => {
    const row: number[] = [];
    for (let index = 0; index < maxLen; index += 1) row.push(index < length ? 1 : 0);
    return [row];
  });
};

export const getLatentMask = (
  wavLengths: readonly number[],
  baseChunkSize: number,
  chunkCompressFactor: number
): number[][][] => {
  const latentSize = baseChunkSize * chunkCompressFactor;
  return lengthToMask(wavLengths.map((length) => Math.ceil(length / latentSize)));
};

/**
 * Splits narration into model-sized chunks. Sentence-aware so a chunk boundary
 * never lands mid-abbreviation, and paragraph-aware so pauses stay natural.
 */
export const chunkNarrationText = (text: string, maxLen = DEFAULT_CHUNK_LIMIT): string[] => {
  if (typeof text !== 'string') throw new Error('LOCAL_TTS_TEXT_INVALID');
  const paragraphs = text
    .trim()
    .split(/\n\s*\n+/)
    .filter((paragraph) => paragraph.trim().length > 0);

  const chunks: string[] = [];
  for (const raw of paragraphs) {
    const paragraph = raw.trim();
    if (!paragraph) continue;
    const sentences = paragraph.split(SENTENCE_BOUNDARY);
    let current = '';
    for (const sentence of sentences) {
      if (current.length + sentence.length + 1 <= maxLen) {
        current += (current ? ' ' : '') + sentence;
      } else {
        if (current) chunks.push(current.trim());
        current = sentence;
      }
    }
    if (current) chunks.push(current.trim());
  }
  return chunks;
};

/**
 * Port of the upstream Supertonic text frontend: normalize, strip markup and
 * emoji, fix punctuation spacing, then wrap the text in language tags.
 */
export class TtsTextProcessor {
  private readonly indexer: TtsUnicodeIndexer;

  constructor(indexer: TtsUnicodeIndexer) {
    this.indexer = indexer;
  }

  preprocess(rawText: string, language: string): string {
    const lang = assertSupportedTtsLanguage(language);
    let text = rawText.normalize('NFKD');
    // Markup tags carry no phonetic value; drop the whole tag so tag names are not spoken.
    text = text.replace(/<\/?[A-Za-z][^<>]*>/g, ' ');
    text = text.replace(EMOJI_PATTERN, '');
    for (const [from, to] of SYMBOL_REPLACEMENTS) text = text.split(from).join(to);
    // Angle brackets carry no phonetic value; dropping them keeps the language
    // wrapper the only tags the model ever sees.
    text = text.replace(/[♥☆♡©\\<>]/g, '');
    for (const [from, to] of EXPRESSION_REPLACEMENTS) text = text.split(from).join(to);
    text = text
      .replace(/ ,/g, ',')
      .replace(/ \./g, '.')
      .replace(/ !/g, '!')
      .replace(/ \?/g, '?')
      .replace(/ ;/g, ';')
      .replace(/ :/g, ':')
      .replace(/ '/g, "'");
    while (text.includes('""')) text = text.replace('""', '"');
    while (text.includes("''")) text = text.replace("''", "'");
    while (text.includes('``')) text = text.replace('``', '`');
    text = text.replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('LOCAL_TTS_TEXT_EMPTY');
    if (!TERMINAL_PUNCTUATION.test(text)) text += '.';
    return `<${lang}>${text}</${lang}>`;
  }

  private textIdsFor(processed: string): number[] {
    return Array.from(processed, (char) => char.codePointAt(0) ?? 0).map(
      (codePoint) => this.indexer[String(codePoint)] ?? 0
    );
  }

  call(textList: readonly string[], languages: readonly string[]): TtsTextBatch {
    const idsList = textList.map((text, index) => this.textIdsFor(this.preprocess(text, languages[index] ?? '')));
    const lengths = idsList.map((ids) => ids.length);
    const maxLen = Math.max(...lengths);
    const textIds = idsList.map((ids) => {
      const row = Array.from<number>({ length: maxLen }).fill(0);
      for (let index = 0; index < ids.length; index += 1) row[index] = ids[index] ?? 0;
      return row;
    });
    return { textIds, textMask: lengthToMask(lengths) };
  }
}

export const chunkLimitForLanguage = (language: string): number => {
  const base = normalizeLocalTtsLanguage(language);
  return base === 'ko' || base === 'ja' ? CJK_CHUNK_LIMIT : DEFAULT_CHUNK_LIMIT;
};
