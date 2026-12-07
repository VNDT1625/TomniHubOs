import { describe, expect, it } from 'vitest';
import type { IProvider } from '@/common/config/storage';
import { buildProviderMediaWireRequest, ProviderMediaPayloadError } from '@process/services/security/providerExecution/providerMediaPayload';

const provider = (platform: string, base_url: string): IProvider => ({
  id: 'provider-1',
  name: 'Provider test',
  platform,
  base_url,
  is_full_url: false,
  enabled: true,
  auth_type: 'api-key',
  api_key: 'test-only-key',
  models: [],
} as unknown as IProvider);

describe('provider media payload builder', () => {
  it('builds an OpenAI TTS request with a bounded voice and JSON payload', () => {
    const request = buildProviderMediaWireRequest(provider('openai', 'https://api.openai.com/v1'), {
      kind: 'tts',
      modelId: 'tts-1',
      text: 'Hello world',
    });
    expect(request.destination).toBe('https://api.openai.com/v1/audio/speech');
    expect(request.headers['content-type']).toBe('application/json');
    expect(JSON.parse(request.semanticPayload)).toMatchObject({
      model: 'tts-1',
      input: 'Hello world',
      voice: 'alloy',
      response_format: 'mp3',
    });
    expect(JSON.parse(request.body.toString('utf8'))).toMatchObject({ model: 'tts-1', input: 'Hello world', voice: 'alloy' });
    expect(request.bodySha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(JSON.parse(request.semanticPayload).wireBodySha256).toBe(request.bodySha256);
    expect(request.responseKind).toBe('audio');
  });

  it('builds ElevenLabs TTS and music generation payloads without embedding credentials', () => {
    const tts = buildProviderMediaWireRequest(provider('elevenlabs', 'https://api.elevenlabs.io/v1'), {
      kind: 'tts',
      modelId: 'eleven_multilingual_v2',
      voiceId: 'voice_123',
      text: 'Xin chào',
    });
    expect(tts.destination).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice_123?output_format=mp3_44100_128');
    expect(JSON.parse(tts.semanticPayload)).toMatchObject({
      text: 'Xin chào',
      model_id: 'eleven_multilingual_v2',
    });
    expect(tts.semanticPayload).not.toContain('test-only-key');

    const music = buildProviderMediaWireRequest(provider('elevenlabs', 'https://api.elevenlabs.io/v1'), {
      kind: 'audioGeneration',
      modelId: 'music_v2_5',
      prompt: 'Instrumental lo-fi beat',
      durationMs: 15_000,
    });
    expect(music.destination).toBe('https://api.elevenlabs.io/v1/music');
    expect(JSON.parse(music.semanticPayload)).toMatchObject({
      prompt: 'Instrumental lo-fi beat',
      model_id: 'music_v2_5',
      music_length_ms: 15_000,
    });
  });

  it('builds OpenAI multipart STT and audits a hash instead of raw audio bytes', () => {
    const audio = Buffer.from('sample speech bytes');
    const request = buildProviderMediaWireRequest(provider('openai', 'https://api.openai.com/v1'), {
      kind: 'stt',
      modelId: 'whisper-1',
      audioBytes: audio,
      fileName: 'voice sample.wav',
      mimeType: 'audio/wav',
      languageHint: 'vi',
    });
    expect(request.destination).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(request.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/u);
    expect(request.body.includes(audio)).toBe(true);
    expect(request.semanticPayload).toContain('audioSha256');
    expect(request.semanticPayload).toContain('voice_sample.wav');
    expect(request.semanticPayload).not.toContain(audio.toString('utf8'));
    expect(request.responseKind).toBe('json');
  });

  it('builds Deepgram raw-audio STT against the model-bound destination', () => {
    const audio = Buffer.from([1, 2, 3, 4]);
    const request = buildProviderMediaWireRequest(provider('deepgram', 'https://api.deepgram.com'), {
      kind: 'stt',
      modelId: 'nova-3',
      audioBytes: audio,
      fileName: 'voice.webm',
      mimeType: 'audio/webm',
    });
    const url = new URL(request.destination);
    expect(url.pathname).toBe('/v1/listen');
    expect(url.searchParams.get('model')).toBe('nova-3');
    expect(request.body).toEqual(audio);
    expect(request.headers['content-type']).toBe('audio/webm');
  });

  it('builds an xAI asynchronous video job and rejects invalid or oversized audio input', () => {
    const image = Buffer.from('small image bytes');
    const video = buildProviderMediaWireRequest(provider('xai', 'https://api.x.ai/v1'), {
      kind: 'video',
      modelId: 'grok-imagine-video-1.5',
      prompt: 'A slow cinematic aerial shot of a quiet coastline',
      imageBytes: image,
      imageMimeType: 'image/png',
    });
    expect(video.destination).toBe('https://api.x.ai/v1/videos/generations');
    const videoBody = JSON.parse(video.body.toString('utf8'));
    const videoAudit = JSON.parse(video.semanticPayload);
    expect(videoBody).toMatchObject({
      model: 'grok-imagine-video-1.5',
      duration: 8,
      resolution: '720p',
    });
    expect(videoBody.image.url).toMatch(/^data:image\/png;base64,/u);
    expect(videoAudit).toMatchObject({
      operation: 'video-generation',
      modelId: 'grok-imagine-video-1.5',
      image: { mimeType: 'image/png', bytes: image.byteLength },
    });
    expect(video.semanticPayload).not.toContain(image.toString('base64'));
    expect(video.bodySha256).toMatch(/^[a-f0-9]{64}$/u);

    expect(() => buildProviderMediaWireRequest(provider('openai', 'https://api.openai.com/v1'), {
      kind: 'stt',
      modelId: 'whisper-1',
      audioBytes: Buffer.alloc(0),
      fileName: 'empty.wav',
      mimeType: 'audio/wav',
    })).toThrowError(new ProviderMediaPayloadError('INVALID_MEDIA_INPUT'));

    expect(() => buildProviderMediaWireRequest(provider('openai', 'https://api.openai.com/v1'), {
      kind: 'stt',
      modelId: 'whisper-1',
      audioBytes: Buffer.alloc(25 * 1024 * 1024 + 1),
      fileName: 'large.wav',
      mimeType: 'audio/wav',
    })).toThrowError(new ProviderMediaPayloadError('MEDIA_INPUT_TOO_LARGE'));
  });
});
