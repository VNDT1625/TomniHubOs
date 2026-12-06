/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { ipcBridge } from '@/common';
import {
  resolveReadyLocalTtsEngine,
  type LocalTtsStatus,
  type LocalTtsSynthesisResult,
} from '@/common/types/provider/localVoice';

export type NarrationStatus = 'idle' | 'speaking' | 'unavailable';

/** Why a narration session ended; `stopped` means it was superseded or cancelled. */
export type NarrationEndReason = 'ended' | 'failed' | 'stopped';

type SpeakOptions = {
  /** Playback of an explicit sample ignores the narration toggle. */
  force?: boolean;
  /** Fires once per session so callers can pace playback on the spoken length. */
  onEnd?: (reason: NarrationEndReason) => void;
};

export const NARRATION_TEXT_LIMIT = 1_200;

const LOCALE_PREFIXES: Record<string, string> = {
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  'en-US': 'en-US',
  'ja-JP': 'ja-JP',
  'ko-KR': 'ko-KR',
  'tr-TR': 'tr-TR',
  'ru-RU': 'ru-RU',
  'uk-UA': 'uk-UA',
  'vi-VN': 'vi-VN',
};

const VIETNAMESE_TEXT_RE = /[àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/iu;

/** Detects Vietnamese script so Vietnamese lessons still get a Vietnamese voice under an English UI locale. */
export const resolveSpokenLanguage = (content: string, uiLanguage: string): string => {
  const normalized = uiLanguage.toLowerCase();
  if (!normalized.startsWith('vi') && VIETNAMESE_TEXT_RE.test(content)) {
    return 'vi-VN';
  }
  return uiLanguage;
};

/** Normalizes compact math/physics symbols so TTS reads them cleanly without altering visual captions. */
export const normalizeNarrationText = (text: string): string =>
  text
    .replace(/m\/s²/g, 'mét trên giây bình phương')
    .replace(/m\/s/g, 'mét trên giây')
    .replace(/₀/g, '0')
    .replace(/₁/g, '1')
    .replace(/₂/g, '2')
    .replace(/ₓ/g, 'x')
    .replace(/ᵧ/g, 'y')
    .replace(/²/g, ' bình phương')
    .replace(/³/g, ' lập phương')
    .replace(/≈/g, ' xấp xỉ ')
    .replace(/×/g, ' nhân ')
    .replace(/→/g, ' sang ')
    .replace(/−/g, '-')
    .replace(/°/g, ' độ')
    .replace(/\s+/g, ' ')
    .trim();

const scoreNarrationVoice = (
  voice: SpeechSynthesisVoice,
  localeLower: string,
  prefix: string,
  offline: boolean
): number => {
  const voiceLanguage = voice.lang.toLowerCase().replace('_', '-');
  let score = 0;
  if (voiceLanguage === localeLower) score += 25;
  else if (voiceLanguage === prefix || voiceLanguage.startsWith(`${prefix}-`)) score += 12;

  if (/natural|neural|online|wavenet|studio|premium|enhanced/iu.test(voice.name)) score += 40;
  if (/hoaimy|namminh|linh|google|microsoft/iu.test(voice.name)) score += 15;
  if (/espeak|compact|festival/iu.test(voice.name)) score -= 30;
  if (offline && voice.localService) score += 20;
  if (!offline && !voice.localService) score += 5;
  if (voice.default) score += 2;
  return score;
};

/** Prefer high-quality OS neural/natural voices matching the spoken locale without forcing an unrelated language. */
export const pickNarrationVoice = (
  voices: readonly SpeechSynthesisVoice[],
  language: string
): SpeechSynthesisVoice | null => {
  const locale = LOCALE_PREFIXES[language] ?? language;
  const localeLower = locale.toLowerCase();
  const prefix = localeLower.split('-')[0] ?? '';
  const candidates = voices.filter((voice) => {
    const voiceLanguage = voice.lang.toLowerCase().replace('_', '-');
    return voiceLanguage === localeLower || voiceLanguage === prefix || voiceLanguage.startsWith(`${prefix}-`);
  });
  if (candidates.length === 0) return null;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  let best = candidates[0];
  let bestScore = scoreNarrationVoice(best, localeLower, prefix, offline);
  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const score = scoreNarrationVoice(candidate, localeLower, prefix, offline);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
};

const synth = (): SpeechSynthesis | null => {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  return window.speechSynthesis;
};

const stopAudio = (audio: HTMLAudioElement | null): void => {
  if (!audio) return;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
};

// ---------------------------------------------------------------------------
// Shared narration store. A page can render many rich blocks, so exactly one
// session may own the speaker at a time. Synthesis output is cached by the
// effective engine/voice settings so replaying or pre-reading a frame is free.
// ---------------------------------------------------------------------------

const ENABLED_STORAGE_KEY = 'tomni.narration.enabled';
const CACHE_LIMIT = 24;

type NarrationSnapshot = Readonly<{ enabled: boolean; speakingId: string | null }>;

const listeners = new Set<() => void>();
const audioCache = new Map<string, LocalTtsSynthesisResult>();
const inflight = new Map<string, Promise<LocalTtsSynthesisResult | null>>();

const readEnabled = (): boolean => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(ENABLED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
};

const writeEnabled = (next: boolean): void => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ENABLED_STORAGE_KEY, next ? '1' : '0');
  } catch {
    /* Storage is optional; the preference stays in memory for this session. */
  }
};

let enabled = readEnabled();
let speakingId: string | null = null;
let snapshot: NarrationSnapshot = { enabled, speakingId };
let localStatus: LocalTtsStatus | null = null;
let statusSubscribed = false;
let activeTicket = 0;
let activeAudio: HTMLAudioElement | null = null;
let _activeUtterance: SpeechSynthesisUtterance | null = null;
let activeCleanup: ((reason: NarrationEndReason) => void) | null = null;
let voicesWarmed = false;

const getSnapshot = (): NarrationSnapshot => snapshot;

const notify = (): void => {
  snapshot = { enabled, speakingId };
  for (const listener of Array.from(listeners)) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const ensureLocalStatus = (): void => {
  if (!voicesWarmed) {
    voicesWarmed = true;
    const engine = synth();
    if (engine) {
      engine.getVoices();
      engine.addEventListener?.('voiceschanged', () => {
        engine.getVoices();
      });
    }
  }
  if (statusSubscribed) return;
  statusSubscribed = true;
  try {
    ipcBridge.localTts.changed.on((next) => {
      localStatus = next;
      notify();
    });
    void ipcBridge.localTts.getStatus
      .invoke()
      .then((next) => {
        localStatus = next;
        notify();
      })
      .catch((): undefined => undefined);
  } catch {
    statusSubscribed = false;
  }
};

const cacheKey = (engine: string, language: string, text: string): string => {
  const config = localStatus?.config;
  return [engine, config?.voice ?? '', config?.speed ?? '', config?.steps ?? '', language, text].join('|');
};

const trimCache = (): void => {
  while (audioCache.size > CACHE_LIMIT) {
    const oldest = audioCache.keys().next().value;
    if (oldest === undefined) return;
    audioCache.delete(oldest);
  }
};

const requestSynthesis = (
  text: string,
  language: string,
  engine: NonNullable<ReturnType<typeof resolveReadyLocalTtsEngine>>
): Promise<LocalTtsSynthesisResult | null> => {
  const key = cacheKey(engine, language, text);
  const cached = audioCache.get(key);
  if (cached) {
    // Refresh recency for the bounded LRU.
    audioCache.delete(key);
    audioCache.set(key, cached);
    return Promise.resolve(cached);
  }
  const pending = inflight.get(key);
  if (pending) return pending;
  const request = ipcBridge.localTts.synthesize
    .invoke({ text, language, engine })
    .then((result) => {
      audioCache.set(key, result);
      trimCache();
      return result;
    })
    .catch((): LocalTtsSynthesisResult | null => null)
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, request);
  return request;
};

const stopSpeaking = (): void => {
  activeTicket += 1;
  const cleanup = activeCleanup;
  activeCleanup = null;
  _activeUtterance = null;
  if (activeAudio) {
    stopAudio(activeAudio);
    activeAudio = null;
  }
  synth()?.cancel();
  speakingId = null;
  notify();
  cleanup?.('stopped');
};

const speakSystem = (
  content: string,
  language: string,
  ticket: number,
  settle: (reason: NarrationEndReason) => void
): boolean => {
  const engine = synth();
  if (!engine) return false;
  engine.cancel();
  const utterance = new SpeechSynthesisUtterance(content);
  // Retain reference at module scope so Chromium GC cannot drop an active utterance's end event.
  _activeUtterance = utterance;
  const voice = pickNarrationVoice(engine.getVoices(), language);
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  } else {
    utterance.lang = LOCALE_PREFIXES[language] ?? language;
  }
  utterance.rate = 1;
  utterance.pitch = 1;
  utterance.addEventListener('end', () => {
    if (activeTicket !== ticket) return;
    settle('ended');
  });
  utterance.addEventListener('error', () => {
    if (activeTicket !== ticket) return;
    settle('failed');
  });
  engine.speak(utterance);
  return true;
};

const play = (
  rawContent: string,
  uiLanguage: string,
  ownerId: string,
  onEnd?: (reason: NarrationEndReason) => void
): boolean => {
  const content = normalizeNarrationText(rawContent).slice(0, NARRATION_TEXT_LIMIT);
  if (!content) return false;
  const language = resolveSpokenLanguage(content, uiLanguage);
  stopSpeaking();
  const ticket = ++activeTicket;
  speakingId = ownerId;
  notify();
  let settled = false;
  const settle = (reason: NarrationEndReason): void => {
    if (settled) return;
    settled = true;
    if (activeTicket !== ticket) return;
    activeAudio = null;
    _activeUtterance = null;
    activeCleanup = null;
    speakingId = null;
    notify();
    onEnd?.(reason);
  };
  // A superseding session or an unmount cancels this one without advancing.
  activeCleanup = (reason) => {
    if (settled) return;
    settled = true;
    _activeUtterance = null;
    onEnd?.(reason);
  };

  const engine = localStatus ? resolveReadyLocalTtsEngine(localStatus.config, language, localStatus.models) : null;
  if (!engine) return speakSystem(content, language, ticket, settle);

  void requestSynthesis(content, language, engine).then((result) => {
    if (activeTicket !== ticket) return;
    if (!result) {
      if (!speakSystem(content, language, ticket, settle)) settle('failed');
      return;
    }
    const audio = new Audio(`data:${result.mimeType};base64,${result.base64}`);
    activeAudio = audio;
    const fallback = (): void => {
      if (activeTicket !== ticket) return;
      if (activeAudio === audio) activeAudio = null;
      if (!speakSystem(content, language, ticket, settle)) settle('failed');
    };
    audio.addEventListener('ended', () => settle('ended'));
    audio.addEventListener('error', fallback);
    void audio.play().catch(fallback);
  });
  return true;
};

const prefetchNarration = (text: string, uiLanguage: string): void => {
  const content = normalizeNarrationText(text).slice(0, NARRATION_TEXT_LIMIT);
  if (!content) return;
  const language = resolveSpokenLanguage(content, uiLanguage);
  const status = localStatus;
  if (!status) return;
  const engine = resolveReadyLocalTtsEngine(status.config, language, status.models);
  if (!engine) return;
  void requestSynthesis(content, language, engine);
};

const setEnabledValue = (next: boolean): void => {
  if (enabled === next) return;
  enabled = next;
  writeEnabled(next);
  if (!next) stopSpeaking();
  notify();
};

const stopOwned = (ownerId: string): void => {
  if (speakingId !== ownerId) return;
  stopSpeaking();
};

/**
 * Host-owned narration. Text is bounded and exactly one session speaks at a
 * time across every caller. When the optional on-device voice is installed it
 * plays model audio; otherwise the browser speech engine is used. The hook
 * never requests microphone or network access on its own, and the enabled flag
 * is shared so a user choice in one block applies to all of them.
 */
export const useNarration = () => {
  const { i18n } = useTranslation();
  const language = i18n?.language || 'en-US';
  const ownerId = useId();
  const systemSupported = useMemo(() => synth() !== null && typeof SpeechSynthesisUtterance !== 'undefined', []);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const languageRef = useRef(language);
  languageRef.current = language;

  useEffect(() => {
    ensureLocalStatus();
  }, []);

  useEffect(() => () => stopOwned(ownerId), [ownerId]);

  const supported =
    systemSupported ||
    (localStatus ? resolveReadyLocalTtsEngine(localStatus.config, language, localStatus.models) !== null : false);
  const status: NarrationStatus = !supported ? 'unavailable' : state.speakingId === ownerId ? 'speaking' : 'idle';

  const setEnabled = useCallback((next: boolean) => {
    setEnabledValue(next);
  }, []);

  const speak = useCallback(
    (text: string, options?: SpeakOptions): boolean => {
      const content = text.trim().slice(0, NARRATION_TEXT_LIMIT);
      if (!content) return false;
      if (!options?.force && !getSnapshot().enabled) return false;
      ensureLocalStatus();
      return play(content, languageRef.current, ownerId, options?.onEnd);
    },
    [ownerId]
  );

  const stop = useCallback(() => stopOwned(ownerId), [ownerId]);

  const prefetch = useCallback((text: string) => {
    ensureLocalStatus();
    prefetchNarration(text, languageRef.current);
  }, []);

  return { enabled: state.enabled, setEnabled, speak, status, stop, supported, prefetch };
};

export default useNarration;
