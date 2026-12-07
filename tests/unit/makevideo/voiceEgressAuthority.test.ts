import { describe, expect, it, vi } from 'vitest';

import {
  createVoiceEgressAuthority,
  VoiceEgressAuthorityError,
} from '@/process/makevideo/voiceEgressAuthority';
import type { ProviderMediaExecutionRequest, ProviderMediaExecutionResult } from '@/process/services/security/providerExecution/providerExecutionBroker';
import type { VoiceGenerationRequest } from '@/process/makevideo/voiceGen';

const REQUEST: VoiceGenerationRequest = { text: 'A governed narration.', voiceId: 'nova' };
const MEDIA_MODEL = { providerId: 'saved-openai', modelId: 'tts-1' };
const RESULT: ProviderMediaExecutionResult = {
  providerId: 'saved-openai',
  model: 'tomny-provider:saved-openai/tts-1',
  kind: 'tts',
  platform: 'openai',
  evidenceRef: 'provider-egress:test',
  mediaBytes: new Uint8Array([1, 2, 3]),
  contentType: 'audio/mpeg',
};

const createOptions = (overrides: {
  model?: typeof MEDIA_MODEL | undefined;
  executeMedia?: (request: ProviderMediaExecutionRequest) => Promise<ProviderMediaExecutionResult>;
} = {}) => ({
    resolveModel: vi.fn(async () => Object.hasOwn(overrides, 'model') ? overrides.model : MEDIA_MODEL),
  executeMedia: vi.fn(overrides.executeMedia ?? (async () => RESULT)),
});

describe('MakeVideo VoiceEgressAuthority — shared Provider Execution Broker', () => {
  it('uses the exact saved TTS model and returns only brokered binary audio', async () => {
    const options = createOptions();
    const authority = createVoiceEgressAuthority(options);
    const signal = new AbortController().signal;

    await expect(authority.synthesize(REQUEST, { signal, timeoutMs: 30_000 })).resolves.toEqual(
      new Uint8Array([1, 2, 3]),
    );

    expect(options.resolveModel).toHaveBeenCalledOnce();
    expect(options.executeMedia).toHaveBeenCalledOnce();
    expect(options.executeMedia).toHaveBeenCalledWith({
      model: 'tomny-provider:saved-openai/tts-1',
      kind: 'tts',
      text: 'A governed narration.',
      voiceId: 'nova',
      signal,
      timeoutMs: 30_000,
    });
    const serialized = JSON.stringify(options.executeMedia.mock.calls);
    expect(serialized).not.toContain('api_key');
    expect(serialized).not.toContain('base_url');
    expect(serialized).not.toContain('https://api.openai.com');
  });

  it('fails closed when no Main-owned TTS media model is configured', async () => {
    const options = createOptions({ model: undefined });
    const authority = createVoiceEgressAuthority(options);

    await expect(
      authority.synthesize(REQUEST, { signal: new AbortController().signal, timeoutMs: 30_000 }),
    ).rejects.toMatchObject({ code: 'VOICE_MEDIA_MODEL_NOT_CONFIGURED' });

    expect(options.executeMedia).not.toHaveBeenCalled();
  });

  it('rejects a request that attempts to smuggle provider credentials or endpoint fields', async () => {
    const options = createOptions();
    const authority = createVoiceEgressAuthority(options);
    const malformed = { ...REQUEST, api_key: 'not-a-secret' } as VoiceGenerationRequest;

    await expect(
      authority.synthesize(malformed, { signal: new AbortController().signal, timeoutMs: 30_000 }),
    ).rejects.toMatchObject({ code: 'VOICE_EGRESS_INVALID_REQUEST' });

    expect(options.resolveModel).not.toHaveBeenCalled();
    expect(options.executeMedia).not.toHaveBeenCalled();
  });

  it('does not start model resolution or broker work after cancellation', async () => {
    const options = createOptions();
    const authority = createVoiceEgressAuthority(options);
    const controller = new AbortController();
    controller.abort();

    await expect(
      authority.synthesize(REQUEST, { signal: controller.signal, timeoutMs: 30_000 }),
    ).rejects.toBeInstanceOf(VoiceEgressAuthorityError);

    expect(options.resolveModel).not.toHaveBeenCalled();
    expect(options.executeMedia).not.toHaveBeenCalled();
  });

  it('rejects a non-audio broker result rather than persisting an invalid artifact', async () => {
    const options = createOptions({
      executeMedia: async () => ({ ...RESULT, kind: 'stt', mediaBytes: undefined, text: 'not audio' }),
    });
    const authority = createVoiceEgressAuthority(options);

    await expect(
      authority.synthesize(REQUEST, { signal: new AbortController().signal, timeoutMs: 30_000 }),
    ).rejects.toMatchObject({ code: 'VOICE_GENERATION_RESPONSE_INVALID' });
  });
});
