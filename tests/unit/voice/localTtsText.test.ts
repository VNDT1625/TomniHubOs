/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';

import { resolveLocalTtsEngine } from '@/common/types/provider/localVoice';
import {
  TtsTextProcessor,
  assertSupportedTtsLanguage,
  chunkLimitForLanguage,
  chunkNarrationText,
  getLatentMask,
  lengthToMask,
} from '@process/voice/localTtsText';

const processor = (): TtsTextProcessor => new TtsTextProcessor({ '72': 1, '105': 2 });

describe('local TTS engine routing', () => {
  it('routes Vietnamese to korva and other supported tags to supertonic3', () => {
    expect(resolveLocalTtsEngine('auto', 'vi')).toBe('korva');
    expect(resolveLocalTtsEngine('auto', 'vi-VN')).toBe('korva');
    expect(resolveLocalTtsEngine('auto', 'en-US')).toBe('supertonic3');
    expect(resolveLocalTtsEngine('auto', 'ja')).toBe('supertonic3');
  });

  it('returns null when no local engine can speak the language', () => {
    expect(resolveLocalTtsEngine('auto', 'zh')).toBeNull();
    expect(resolveLocalTtsEngine('auto', '')).toBeNull();
  });

  it('honors an explicit engine preference only for languages it supports', () => {
    expect(resolveLocalTtsEngine('supertonic3', 'vi')).toBe('supertonic3');
    expect(resolveLocalTtsEngine('korva', 'en')).toBeNull();
  });
});

describe('assertSupportedTtsLanguage', () => {
  it('normalizes BCP-47 tags to the model tag', () => {
    expect(assertSupportedTtsLanguage('EN-us')).toBe('en');
  });

  it('rejects tags the frontend cannot read', () => {
    expect(() => assertSupportedTtsLanguage('zh-CN')).toThrow(/LOCAL_TTS_LANGUAGE_UNSUPPORTED/);
    expect(() => assertSupportedTtsLanguage('')).toThrow(/LOCAL_TTS_LANGUAGE_UNSUPPORTED/);
  });
});

describe('TtsTextProcessor.preprocess', () => {
  it('normalizes whitespace, strips emoji, and wraps the language tag', () => {
    expect(processor().preprocess('Hello   world 😀', 'en')).toBe('<en>Hello world.</en>');
  });

  it('keeps terminal punctuation and expands common expressions', () => {
    expect(processor().preprocess('Use e.g., this!', 'en')).toBe('<en>Use for example, this!</en>');
  });

  it('drops markup tags instead of speaking their names', () => {
    expect(processor().preprocess('Use <b>bold</b> here', 'en')).toBe('<en>Use bold here.</en>');
  });

  it('rejects text that is empty after normalization', () => {
    expect(() => processor().preprocess('   😀  ', 'en')).toThrow('LOCAL_TTS_TEXT_EMPTY');
  });
});

describe('TtsTextProcessor.call', () => {
  it('right-pads id rows and builds a matching mask', () => {
    const batch = processor().call(['Hi', 'H'], ['en', 'en']);
    const width = batch.textIds[0]?.length ?? 0;
    expect(batch.textIds).toHaveLength(2);
    expect(batch.textIds.every((row) => row.length === width)).toBe(true);
    expect(batch.textMask[0]?.[0]?.length).toBe(width);
    expect(batch.textMask[1]?.[0]?.filter((value) => value === 1)).toHaveLength(width - 1);
    expect(batch.textIds[1]?.[width - 1]).toBe(0);
  });
});

describe('chunkNarrationText', () => {
  it('keeps a short narration in one chunk', () => {
    expect(chunkNarrationText('One sentence. Two sentences.', 300)).toEqual(['One sentence. Two sentences.']);
  });

  it('splits at sentence boundaries when the limit is exceeded', () => {
    const chunks = chunkNarrationText('First sentence here. Second sentence here.', 20);
    expect(chunks).toEqual(['First sentence here.', 'Second sentence here.']);
  });

  it('does not split abbreviations', () => {
    const chunks = chunkNarrationText('Dr. Smith arrived. He waited.', 24);
    expect(chunks[0]).toBe('Dr. Smith arrived.');
  });

  it('separates paragraphs into distinct chunks', () => {
    expect(chunkNarrationText('Alpha beta.\n\nGamma delta.', 300)).toEqual(['Alpha beta.', 'Gamma delta.']);
  });

  it('rejects non-string input', () => {
    expect(() => chunkNarrationText(42 as unknown as string)).toThrow('LOCAL_TTS_TEXT_INVALID');
  });
});

describe('chunkLimitForLanguage', () => {
  it('uses the tighter limit for Korean and Japanese', () => {
    expect(chunkLimitForLanguage('ko-KR')).toBe(120);
    expect(chunkLimitForLanguage('ja')).toBe(120);
    expect(chunkLimitForLanguage('en')).toBe(300);
  });
});

describe('mask helpers', () => {
  it('marks each row up to its own length', () => {
    expect(lengthToMask([3, 1])).toEqual([[[1, 1, 1]], [[1, 0, 0]]]);
  });

  it('derives latent masks from compressed wav lengths', () => {
    expect(getLatentMask([1000, 7000], 512, 6)).toEqual([[[1, 0, 0]], [[1, 1, 1]]]);
  });
});
