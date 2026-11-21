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

/** Prefer the OS neural voices when present, then the matching locale. */
export const pickNarrationVoice = (
  voices: readonly SpeechSynthesisVoice[],
  language: string
): SpeechSynthesisVoice | null => {
  const locale = LOCALE_PREFIXES[language] ?? language;
  const prefix = locale.split('-')[0]?.toLowerCase() ?? '';
  const candidates = voices.filter((voice) => {
    const voiceLanguage = voice.lang.toLowerCase().replace('_', '-');
    return voiceLanguage === locale.toLowerCase() || voiceLanguage.startsWith(`${prefix}-`);
  });
  const pool = candidates.length > 0 ? candidates : [...voices];
  const natural = pool.find((voice) => /natural|neural|online|premium|enhanced/iu.test(voice.name));
  return natural ?? pool[0] ?? null;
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
let activeCleanup: ((reason: NarrationEndReason) => void) | null = null;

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
  content: string,
  language: string,
  ownerId: string,
  onEnd?: (reason: NarrationEndReason) => void
): boolean => {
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
    activeCleanup = null;
    speakingId = null;
    notify();
    onEnd?.(reason);
  };
  // A superseding session or an unmount cancels this one without advancing.
  activeCleanup = (reason) => {
    if (settled) return;
    settled = true;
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

const prefetchNarration = (text: string, language: string): void => {
  const content = text.trim().slice(0, NARRATION_TEXT_LIMIT);
  if (!content) return;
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
