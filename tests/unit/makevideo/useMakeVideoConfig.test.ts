// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useMakeVideoConfig } from '@/renderer/pages/studio/makevideo/useMakeVideoConfig';
import type { VoiceConfig } from '@/process/makevideo/makeVideoTypes';

const VOICE_KEY = 'studio.makeVideo.voiceConfig';
const VIDEO_KEY = 'studio.makeVideo.videoClipConfig';

describe('useMakeVideoConfig — non-secret preferences only', () => {
  beforeEach(() => localStorage.clear());

  it('strips legacy provider credentials, endpoints and model routes when loading preferences', () => {
    localStorage.setItem(VOICE_KEY, JSON.stringify({
      type: 'openai',
      base_url: 'https://untrusted.example',
      api_key: 'test-key-should-not-persist',
      model: 'tts-1',
      voice: 'nova',
      response_format: 'mp3',
    }));
    localStorage.setItem(VIDEO_KEY, JSON.stringify({
      type: 'fal',
      api_key: 'test-fal-key-should-not-persist',
      model_id: 'fal-ai/kling-video/v2.1/standard/image-to-video',
      duration: 10,
    }));

    const { result } = renderHook(() => useMakeVideoConfig());

    expect(result.current.voiceConfig).toEqual({ voiceId: 'nova' });
        expect(result.current.videoClipConfig).toEqual({ duration: 10 });
    expect(JSON.parse(localStorage.getItem(VIDEO_KEY)!)).toEqual({ duration: 10 });
    expect(result.current.videoClipReady).toBe(true);
    expect(localStorage.getItem(VOICE_KEY)).not.toContain('test-key-should-not-persist');
    expect(localStorage.getItem(VOICE_KEY)).not.toContain('untrusted.example');
    expect(localStorage.getItem(VOICE_KEY)).not.toContain('tts-1');
    expect(localStorage.getItem(VIDEO_KEY)).not.toContain('test-fal-key-should-not-persist');
  });

  it('sanitizes credentials and legacy provider fields again when preferences are changed', () => {
    const { result } = renderHook(() => useMakeVideoConfig());

    act(() => {
      result.current.setVoiceConfig({
        voiceId: 'Voice_123',
        api_key: 'test-key',
        base_url: 'https://untrusted.example',
        model: 'tts-1',
      } as unknown as VoiceConfig);
    });

    expect(result.current.voiceConfig).toEqual({ voiceId: 'Voice_123' });
    expect(localStorage.getItem(VOICE_KEY)).not.toContain('test-key');
    expect(localStorage.getItem(VOICE_KEY)).not.toContain('untrusted.example');
    expect(localStorage.getItem(VOICE_KEY)).not.toContain('tts-1');
  });
});
