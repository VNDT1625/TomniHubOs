import { describe, expect, it, vi } from 'vitest';
import { formatGatewayModelId } from '@/common/models/gatewayModelId';
import {
    createSpeechTranscriber,
  registerSpeechTranscriptionBridge,
  transcribeSpeech,
  type SpeechTranscriptionOptions,
} from '@process/services/contentExtract/speechTranscription';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const registerHandler = vi.hoisted(() => vi.fn());
vi.mock('@/common', () => ({ ipcBridge: { speechToText: { transcribe: { provider: registerHandler } } } }));

const request = {
  audioBuffer: [1, 2, 3],
  file_name: 'voice.webm',
  mimeType: 'audio/webm',
  languageHint: 'vi',
};

describe('Tomny speech transcription', () => {
  it('uses the exact saved media model and delegates consent, credentials and network to the Main broker', async () => {
    const resolveModel = vi.fn(async () => ({ providerId: 'provider-1', modelId: 'whisper-1' }));
    const executeMedia = vi.fn(async () => ({
      providerId: 'provider-1',
      model: 'provider-1::whisper-1',
      kind: 'stt' as const,
      platform: 'elevenlabs',
      evidenceRef: 'provider-egress:test',
      text: 'Xin chào Tomny.',
    }));
    const options: SpeechTranscriptionOptions = { resolveModel, executeMedia };

    await expect(createSpeechTranscriber(options)(request)).resolves.toEqual({
      provider: 'elevenlabs',
      model: 'provider-1::whisper-1',
      text: 'Xin chào Tomny.',
    });

    expect(resolveModel).toHaveBeenCalledOnce();
    expect(executeMedia).toHaveBeenCalledOnce();
    expect(executeMedia).toHaveBeenCalledWith({
      model: formatGatewayModelId('provider-1', 'whisper-1'),
      kind: 'stt',
      audioBytes: new Uint8Array([1, 2, 3]),
      fileName: 'voice.webm',
      mimeType: 'audio/webm',
      languageHint: 'vi',
    });
  });

  it('fails closed when no STT media model is configured and does not read the audio buffer', async () => {
    const audioBuffer = vi.fn(() => [1, 2, 3]);
    const protectedRequest = Object.defineProperty({ ...request }, 'audioBuffer', { get: audioBuffer });
    const executeMedia = vi.fn();
    const transcribe = createSpeechTranscriber({
      resolveModel: async () => undefined,
      executeMedia,
    });

    await expect(transcribe(protectedRequest)).rejects.toThrow('STT_MEDIA_MODEL_NOT_CONFIGURED');
    expect(audioBuffer).not.toHaveBeenCalled();
    expect(executeMedia).not.toHaveBeenCalled();
  });

  it('rejects malformed or oversized audio before calling the broker', async () => {
    const executeMedia = vi.fn();
    const transcribe = createSpeechTranscriber({
      resolveModel: async () => ({ providerId: 'provider-1', modelId: 'whisper-1' }),
      executeMedia,
    });
    await expect(transcribe({ ...request, audioBuffer: [1, 256] })).rejects.toThrow('STT_AUDIO_BUFFER_INVALID');
    await expect(transcribe({ ...request, audioBuffer: new Uint8Array(25 * 1024 * 1024 + 1) })).rejects.toThrow(
      'STT_AUDIO_SIZE_INVALID'
    );
    expect(executeMedia).not.toHaveBeenCalled();
  });

    it('keeps the gateway export fail closed before Main bootstrap, then routes both callers through the same configured broker', async () => {
    await expect(transcribeSpeech(request)).rejects.toThrow('PROVIDER_EXECUTION_BROKER_REQUIRED');
    const executeMedia = vi.fn(async () => ({
      providerId: 'saved-stt', model: 'whisper-1', kind: 'stt' as const,
      platform: 'openai', evidenceRef: 'provider-egress:test', text: 'Fixture transcript',
    }));
    registerSpeechTranscriptionBridge({
      resolveModel: async () => ({ providerId: 'saved-stt', modelId: 'whisper-1' }), executeMedia,
    });
    expect(registerHandler).toHaveBeenCalledWith(transcribeSpeech);
    await expect(transcribeSpeech(request)).resolves.toMatchObject({ text: 'Fixture transcript', provider: 'openai' });
    expect(executeMedia).toHaveBeenCalledWith(expect.objectContaining({ kind: 'stt', model: formatGatewayModelId('saved-stt', 'whisper-1') }));
  });

  it('keeps the remote boundary free of direct provider transport and credential handling', async () => {
    const source = await readFile(
      path.join(process.cwd(), 'packages/desktop/src/process/services/contentExtract/speechTranscription.ts'),
      'utf8'
    );

    expect(source).not.toContain('await fetch(');
    expect(source).not.toContain('ProcessConfig.get(');
    expect(source).not.toContain('api_key');
    expect(source).not.toContain('STT_REMOTE_TRANSPORT_DISABLED');
    expect(source).toContain('executeMedia');
  });

  it('keeps the desktop bridge free of the legacy STT route', async () => {
    const source = await readFile(path.join(process.cwd(), 'packages/desktop/src/common/adapter/ipcBridge.ts'), 'utf8');
    expect(source).not.toContain("'/api/stt'");
    expect(source).toContain("'speech.transcribe'");
  });
});
