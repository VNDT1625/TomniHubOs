/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Persists only non-secret MakeVideo preferences. Provider credentials live in the Main provider store. */
import { useCallback, useState } from 'react';
import type { VideoClipConfig, VoiceConfig } from './makeVideoClient';

const VOICE_CONFIG_KEY = 'studio.makeVideo.voiceConfig';
const VIDEO_CLIP_CONFIG_KEY = 'studio.makeVideo.videoClipConfig';

const DEFAULT_VOICE_CONFIG: VoiceConfig = { voiceId: 'alloy' };
const DEFAULT_VIDEO_CLIP_CONFIG: VideoClipConfig = { duration: 5 };

const loadJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    /* ignore malformed local preferences */
  }
  return fallback;
};

const saveJson = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore storage quota and private browsing failures */
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const safeVoiceId = (value: unknown): string =>
  typeof value === 'string' && /^[a-z0-9_-]{1,128}$/iu.test(value) ? value : 'alloy';

const sanitizeVoiceConfig = (value: unknown): VoiceConfig => {
  const record = isRecord(value) ? value : {};
  return { voiceId: safeVoiceId(record.voiceId ?? record.voice ?? record.voice_id) };
};

const sanitizeVideoClipConfig = (value: unknown): VideoClipConfig => {
  const record = isRecord(value) ? value : {};
  return { duration: record.duration === 10 ? 10 : 5 };
};

export type UseMakeVideoConfig = {
  voiceConfig: VoiceConfig;
  videoClipConfig: VideoClipConfig;
  setVoiceConfig: (config: VoiceConfig) => void;
  setVideoClipConfig: (config: VideoClipConfig) => void;
  /** Whether a non-secret voice preference is available; Main still checks the configured TTS model. */
  voiceReady: boolean;
        /** Duration preference is ready; Main still requires a saved video model before egress. */
  videoClipReady: boolean;
};

export const useMakeVideoConfig = (): UseMakeVideoConfig => {
  const [voiceConfig, setVoiceConfigState] = useState<VoiceConfig>(() => {
    const safe = sanitizeVoiceConfig(loadJson<unknown>(VOICE_CONFIG_KEY, DEFAULT_VOICE_CONFIG));
    saveJson(VOICE_CONFIG_KEY, safe);
    return safe;
  });
  const [videoClipConfig, setVideoClipConfigState] = useState<VideoClipConfig>(() => {
    const safe = sanitizeVideoClipConfig(loadJson<unknown>(VIDEO_CLIP_CONFIG_KEY, DEFAULT_VIDEO_CLIP_CONFIG));
    saveJson(VIDEO_CLIP_CONFIG_KEY, safe);
    return safe;
  });

  const setVoiceConfig = useCallback((config: VoiceConfig) => {
    const safe = sanitizeVoiceConfig(config);
    setVoiceConfigState(safe);
    saveJson(VOICE_CONFIG_KEY, safe);
  }, []);

  const setVideoClipConfig = useCallback((config: VideoClipConfig) => {
    const safe = sanitizeVideoClipConfig(config);
    setVideoClipConfigState(safe);
    saveJson(VIDEO_CLIP_CONFIG_KEY, safe);
  }, []);

  const voiceReady = Boolean(voiceConfig.voiceId);
        const videoClipReady = true;

  return { voiceConfig, videoClipConfig, setVoiceConfig, setVideoClipConfig, voiceReady, videoClipReady };
};
