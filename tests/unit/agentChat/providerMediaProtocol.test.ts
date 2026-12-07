import { describe, expect, it } from 'vitest';
import {
  ProviderMediaProtocolError,
  resolveProviderMediaDestination,
  supportsProviderMediaModel,
  type ProviderMediaRoute,
} from '@process/services/security/providerExecution/providerMediaProtocol';

const binding = (platform: string, endpoint: string, isFullUrl = false) => ({
  providerId: platform,
  endpoint,
  isFullUrl,
  platform,
  version: 1,
});

describe('provider media protocol', () => {
  it('supports only known model families for each real provider transport', () => {
    expect(supportsProviderMediaModel({ platform: 'openai' }, 'tts', 'tts-1')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'openai' }, 'stt', 'gpt-4o-mini-transcribe')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'deepgram' }, 'stt', 'nova-3')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'elevenlabs' }, 'tts', 'eleven_multilingual_v2')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'elevenlabs' }, 'audioGeneration', 'music_v1')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'elevenlabs' }, 'audioGeneration', 'music_v2_5')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'elevenlabs' }, 'tts', 'eleven_v4')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'xai' }, 'video', 'grok-imagine-video-1.5')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'xai' }, 'video', 'grok-imagine-video-1.5-lite')).toBe(true);
    expect(supportsProviderMediaModel({ platform: 'fal' }, 'video', 'fal-ai/kling-video/v2/image-to-video')).toBe(false);
    expect(supportsProviderMediaModel({ platform: 'openai' }, 'video', 'grok-imagine-video')).toBe(false);
    expect(supportsProviderMediaModel({ platform: 'deepgram' }, 'tts', 'nova-3')).toBe(false);
    expect(supportsProviderMediaModel({ platform: 'elevenlabs' }, 'audioGeneration', 'eleven_multilingual_v2')).toBe(false);
  });

  it('derives OpenAI TTS and STT endpoints from a saved chat endpoint or API root', () => {
    expect(
      resolveProviderMediaDestination(
        binding('openai', 'https://api.openai.com/v1/chat/completions', true),
        { kind: 'tts', modelId: 'tts-1' },
      ),
    ).toBe('https://api.openai.com/v1/audio/speech');
    expect(
      resolveProviderMediaDestination(
        binding('openai', 'https://api.openai.com/v1'),
        { kind: 'stt', modelId: 'whisper-1' },
      ),
    ).toBe('https://api.openai.com/v1/audio/transcriptions');
  });

  it('derives Deepgram STT with a model-bound query string', () => {
    const destination = new URL(
      resolveProviderMediaDestination(
        binding('deepgram', 'https://api.deepgram.com'),
        { kind: 'stt', modelId: 'nova-3', languageHint: 'vi' },
      ),
    );
    expect(destination.origin + destination.pathname).toBe('https://api.deepgram.com/v1/listen');
    expect(destination.searchParams.get('model')).toBe('nova-3');
    expect(destination.searchParams.get('language')).toBe('vi');
    expect(destination.searchParams.get('detect_language')).toBeNull();
    expect(destination.searchParams.get('smart_format')).toBe('true');
  });

  it('requires a validated voice id for ElevenLabs TTS and maps music generation separately', () => {
    expect(() =>
      resolveProviderMediaDestination(
        binding('elevenlabs', 'https://api.elevenlabs.io/v1'),
        { kind: 'tts', modelId: 'eleven_multilingual_v2' },
      ),
    ).toThrowError(new ProviderMediaProtocolError('UNSUPPORTED_PROVIDER_MEDIA'));
    expect(
      resolveProviderMediaDestination(
        binding('elevenlabs', 'https://api.elevenlabs.io/v1'),
        { kind: 'tts', modelId: 'eleven_multilingual_v2', voiceId: 'voice_123' },
      ),
    ).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice_123?output_format=mp3_44100_128');
    expect(
      resolveProviderMediaDestination(
        binding('elevenlabs', 'https://api.elevenlabs.io/v1'),
        { kind: 'audioGeneration', modelId: 'music_v1' },
      ),
    ).toBe('https://api.elevenlabs.io/v1/music');
  });

  it('derives xAI video destinations only from the saved provider and exact model', () => {
    expect(
      resolveProviderMediaDestination(
        binding('xai', 'https://api.x.ai/v1/chat/completions', true),
        { kind: 'video', modelId: 'grok-imagine-video-1.5' },
      ),
    ).toBe('https://api.x.ai/v1/videos/generations');
  });

  it('rejects unsupported providers, malformed model ids and unsafe saved destinations', () => {
    const cases: Array<[Parameters<typeof resolveProviderMediaDestination>[0], ProviderMediaRoute]> = [
      [binding('anthropic', 'https://api.anthropic.com/v1'), { kind: 'tts', modelId: 'tts-1' }],
      [binding('openai', 'https://api.openai.com/v1'), { kind: 'stt', modelId: '../whisper-1' }],
      [binding('openai', 'https://user:pass@api.openai.com/v1'), { kind: 'tts', modelId: 'tts-1' }],
      [binding('openai', 'https://api.openai.com/v1?key=secret'), { kind: 'tts', modelId: 'tts-1' }],
    ];
    for (const [provider, route] of cases) {
      expect(() => resolveProviderMediaDestination(provider, route)).toThrow();
    }
  });
});
