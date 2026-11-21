/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Voice messages sent to the Telegram bot: what is accepted, how the audio is fetched, and how it becomes
 * text. STT alone never runs a command; one explicit speaker-owned button approves the displayed text,
 * saves any transcript correction, and sends the command to Agent. Tool-level gates still apply.
 */

export type TelegramVoiceInfo = Readonly<{
  file_id: string;
  duration?: number;
  mime_type?: string;
  file_size?: number;
}>;

export const MAX_VOICE_SECONDS = 60;
export const MAX_VOICE_BYTES = 5 * 1024 * 1024;
export const MAX_TRANSCRIPT_CHARS = 2_000;

/** Containers a speech-to-text service takes. Anything else is refused before it is downloaded. */
const ACCEPTED_MIME = /^audio\/(?:ogg|opus|mpeg|mp3|mp4|m4a|x-m4a|wav|x-wav|webm|aac|flac)(?:;.*)?$/iu;

export type VoiceCheck = { ok: true } | { ok: false; reason: string };

/** Checks what Telegram says about the file before anything is downloaded. */
export const checkVoice = (voice: TelegramVoiceInfo): VoiceCheck => {
  if (!voice.file_id || voice.file_id.length > 256) return { ok: false, reason: 'Tệp âm thanh không hợp lệ.' };
  if (voice.duration !== undefined && voice.duration > MAX_VOICE_SECONDS) {
    return { ok: false, reason: `Tin nhắn thoại dài quá ${MAX_VOICE_SECONDS} giây. Hãy nói ngắn hơn.` };
  }
  if (voice.file_size !== undefined && voice.file_size > MAX_VOICE_BYTES) {
    return { ok: false, reason: 'Tệp âm thanh quá lớn (tối đa 5 MB).' };
  }
  if (voice.mime_type !== undefined && !ACCEPTED_MIME.test(voice.mime_type)) {
    return { ok: false, reason: 'Định dạng âm thanh này chưa được hỗ trợ.' };
  }
  return { ok: true };
};

/** A problem the user can fix by setting something up; `userMessage` is safe to show in the chat. */
export class VoiceSetupError extends Error {
  public constructor(
    public readonly code: string,
    public readonly userMessage: string
  ) {
    super(code);
    this.name = 'VoiceSetupError';
  }
}

export type VoiceAudio = Readonly<{ bytes: Uint8Array; mimeType: string; filename: string }>;

export type VoiceTranscriber = (
  audio: VoiceAudio,
  signal?: AbortSignal,
  hints?: { prompt?: string }
) => Promise<string>;

/** The extension Telegram gives its voice notes, to name the upload; unknown paths fall back to ogg. */
export const filenameFor = (filePath: string, mimeType: string): string => {
  const base = filePath.split('/').at(-1) ?? '';
  const match = /\.([a-z0-9]{2,5})$/iu.exec(base);
  if (match) return `voice.${match[1].toLowerCase()}`;
  if (/mpeg|mp3/iu.test(mimeType)) return 'voice.mp3';
  if (/mp4|m4a|aac/iu.test(mimeType)) return 'voice.m4a';
  if (/wav/iu.test(mimeType)) return 'voice.wav';
  return 'voice.ogg';
};

/**
 * Reads the answer of an OpenAI-compatible `/audio/transcriptions` endpoint (OpenAI, Groq and others). The key
 * is read when the request is made, so it is not kept in memory with the transcriber.
 */
export const createOpenAiCompatibleTranscriber = (options: {
  baseUrl: string;
  model: string;
  /** Called per request; a missing key makes the request fail with a clear message. */
  getApiKey: () => Promise<string | undefined>;
  language?: string;
  fetchImpl?: typeof fetch;
}): VoiceTranscriber => {
  const endpoint = `${options.baseUrl.replace(/\/+$/u, '')}/audio/transcriptions`;
  return async (audio, signal) => {
    const apiKey = await options.getApiKey();
    if (!apiKey) throw new Error('STT_API_KEY_MISSING');
    const form = new FormData();
    form.set('model', options.model);
    form.set('response_format', 'json');
    if (options.language) form.set('language', options.language);
    form.set('file', new Blob([audio.bytes as BlobPart], { type: audio.mimeType }), audio.filename);
    const response = await (options.fetchImpl ?? fetch)(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}` },
      body: form,
      signal,
    });
    if (!response.ok) throw new Error(`STT_HTTP_${response.status}`);
    const body = (await response.json()) as { text?: unknown };
    return typeof body.text === 'string' ? body.text : '';
  };
};

/** The transcript as it is shown and sent on: one line of text, bounded, without control characters. */
export const cleanTranscript = (raw: string): string =>
  raw
    .replaceAll(/\p{Cc}+/gu, ' ')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_TRANSCRIPT_CHARS);

/**
 * Conservative textual post-filter for Whisper repetition loops.
 * This does NOT remove background noise from audio. It only removes repeated
 * syllables after recognition, before any personal memory or Agent submission.
 * Preserve negations, safety-critical commands and ordinary 2–3 word repeats.
 */
export type TranscriptRepeatFilterResult = Readonly<{
  text: string;
  changed: boolean;
  removedTokens: number;
  removedRuns: number;
}>;

const FILLER_REPEATS = new Set(['âu', 'ờ', 'ơ', 'à', 'ừm', 'uh', 'um', 'erm', 'hmm']);
const PROTECTED_REPEATS = new Set([
  'không', 'chưa', 'đừng', 'dừng', 'hủy', 'huỷ', 'xóa', 'xoá', 'bỏ', 'cứu', 'help',
  'mở', 'đóng', 'tắt', 'bật', 'gửi', 'lưu', 'có', 'đúng', 'sai', 'đi',
]);
const WORDS_IN_TRANSCRIPT = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
const BETWEEN_REPEATS = /^[\s,.;:!?…]*$/u;

export const filterTranscriptRepetitions = (raw: string): TranscriptRepeatFilterResult => {
  const source = cleanTranscript(raw);
  let removedTokens = 0;
  let removedRuns = 0;
  // Four or more dots, or three or more ellipsis glyphs, are typical output artifacts.
  let result = source.replace(/(?:\.\s*){4,}|(?:…\s*){3,}/gu, () => {
    removedRuns += 1;
    return ' ';
  });
  const words = Array.from(result.matchAll(WORDS_IN_TRANSCRIPT));
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  for (let i = 0; i < words.length;) {
    const first = words[i];
    const firstWord = first[0].toLocaleLowerCase('vi');
    let j = i + 1;
    while (j < words.length && words[j][0].toLocaleLowerCase('vi') === firstWord) {
      const previous = words[j - 1];
      const separator = result.slice((previous.index ?? 0) + previous[0].length, words[j].index);
      if (!BETWEEN_REPEATS.test(separator)) break;
      j += 1;
    }
    const repeats = j - i;
    const isFiller = FILLER_REPEATS.has(firstWord);
    const isProtected = PROTECTED_REPEATS.has(firstWord) || /\p{N}/u.test(firstWord);
    if (!isProtected && repeats >= (isFiller ? 3 : 5)) {
      const last = words[j - 1];
      const end = (last.index ?? 0) + last[0].length;
      replacements.push({ start: first.index ?? 0, end, value: isFiller ? '' : first[0] });
      removedTokens += repeats - (isFiller ? 0 : 1);
      removedRuns += 1;
    }
    i = j;
  }
    // Edit back-to-front so the match offsets remain valid.
  for (let k = replacements.length - 1; k >= 0; k -= 1) {
    const replacement = replacements[k];
    result = result.slice(0, replacement.start) + replacement.value + result.slice(replacement.end);
  }
  // A model may loop on an entire 2–4-word phrase. Only collapse FOUR or
  // more adjacent cycles, and never modify negation / operational commands.
  const phraseWords = Array.from(result.matchAll(WORDS_IN_TRANSCRIPT));
  const phrases: Array<{ start: number; end: number; value: string }> = [];
  for (let i = 0; i < phraseWords.length;) {
    let collapsed = false;
    for (let width = 4; width >= 2; width -= 1) {
      if (i + width * 4 > phraseWords.length) continue;
      const motif = phraseWords.slice(i, i + width)
        .map((word) => word[0].toLocaleLowerCase('vi'));
      if (motif.some((word) => PROTECTED_REPEATS.has(word) || /\p{N}/u.test(word))) continue;
      let j = i + width;
      while (j + width <= phraseWords.length) {
        let matches = true;
        for (let offset = 0; offset < width; offset += 1) {
          const word = phraseWords[j + offset];
          const previous = phraseWords[j + offset - 1];
          const separator = result.slice((previous.index ?? 0) + previous[0].length, word.index);
          if (word[0].toLocaleLowerCase('vi') !== motif[offset] || !BETWEEN_REPEATS.test(separator)) {
            matches = false;
            break;
          }
        }
        if (!matches) break;
        j += width;
      }
      if (j - i < width * 4) continue;
      const headEnd = (phraseWords[i + width - 1].index ?? 0) + phraseWords[i + width - 1][0].length;
      const tailEnd = (phraseWords[j - 1].index ?? 0) + phraseWords[j - 1][0].length;
      phrases.push({
        start: phraseWords[i].index ?? 0, end: tailEnd,
        value: result.slice(phraseWords[i].index ?? 0, headEnd),
      });
      removedTokens += j - i - width;
      removedRuns += 1;
      i = j;
      collapsed = true;
      break;
    }
    if (!collapsed) i += 1;
  }
  for (let k = phrases.length - 1; k >= 0; k -= 1) {
    const phrase = phrases[k];
    result = result.slice(0, phrase.start) + phrase.value + result.slice(phrase.end);
  }
  if (removedRuns) {
    result = result.replace(/\s+([,.;:!?…])/gu, '$1')
      .replace(/^[,.;:!?…\s]+/gu, '')
      .replace(/\s+/gu, ' ').trim();
  }
  return { text: result, changed: removedRuns > 0, removedTokens, removedRuns };
};

/** Encodes a pending voice command in a button's `callback_data` (Telegram allows 64 bytes). */
export type VoiceCallbackAction = 'ok' | 'go' | 'no' | 'fix' | 'add' | 'use' | 'done' | 'ai' | 'p1' | 'p2' | 'p3';

export const voiceCallbackData = (action: VoiceCallbackAction, id: string): string => `v:${action}:${id}`;

export const parseVoiceCallback = (
  data: string | undefined
): { action: VoiceCallbackAction; id: string } | undefined => {
  const match = /^v:(ok|go|no|fix|add|use|done|ai|p[123]):([A-Za-z0-9-]{4,40})$/u.exec(data ?? '');
  return match ? { action: match[1] as VoiceCallbackAction, id: match[2] } : undefined;
};
