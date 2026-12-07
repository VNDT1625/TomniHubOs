import { describe, expect, it, vi } from 'vitest';

import {
  createVideoClipEgressAuthority,
  VideoClipEgressAuthorityError,
} from '@/process/makevideo/videoClipEgressAuthority';
import type { ProviderMediaExecutionRequest, ProviderMediaExecutionResult } from '@/process/services/security/providerExecution/providerExecutionBroker';
import type { VideoClipEgressRequest } from '@/process/makevideo/videoClipGen';

const MODEL = { providerId: 'saved-xai', modelId: 'grok-imagine-video-1.5' };
const VIDEO_BYTES = Buffer.from('bounded-mp4-bytes');
const RESULT: ProviderMediaExecutionResult = {
  providerId: 'saved-xai',
  model: 'tomny-provider:saved-xai/grok-imagine-video-1.5',
  kind: 'video',
  platform: 'xai',
  evidenceRef: 'provider-egress:test',
  mediaBytes: VIDEO_BYTES,
  contentType: 'video/mp4',
};

const request = (signal = new AbortController().signal): VideoClipEgressRequest => ({
  imageBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  imageMimeType: 'image/png',
  prompt: 'Slow camera movement over a quiet coastline.',
  duration: 5,
  timeoutMs: 60_000,
  maxOutputBytes: 8 * 1024 * 1024,
  signal,
});

const createOptions = (overrides: {
  model?: typeof MODEL | undefined;
  executeMedia?: (input: ProviderMediaExecutionRequest) => Promise<ProviderMediaExecutionResult>;
} = {}) => ({
  resolveModel: vi.fn(async () => Object.hasOwn(overrides, 'model') ? overrides.model : MODEL),
  executeMedia: vi.fn(overrides.executeMedia ?? (async () => RESULT)),
});

describe('VideoClipEgressAuthority — saved model and shared Broker', () => {
  it('uses the saved video model and returns only bounded MP4 bytes from the Broker', async () => {
    const options = createOptions();
    const authority = createVideoClipEgressAuthority(options);
    const input = request();

    await expect(authority.generateVideoClip(input)).resolves.toEqual({
      videoBytes: VIDEO_BYTES,
      contentType: 'video/mp4',
    });

    expect(options.resolveModel).toHaveBeenCalledOnce();
    expect(options.executeMedia).toHaveBeenCalledOnce();
    expect(options.executeMedia).toHaveBeenCalledWith({
      model: 'tomny-provider:saved-xai/grok-imagine-video-1.5',
      kind: 'video',
      imageBytes: input.imageBytes,
      imageMimeType: 'image/png',
      prompt: input.prompt,
      durationSeconds: 5,
      timeoutMs: 60_000,
      maxOutputBytes: 8 * 1024 * 1024,
      signal: input.signal,
    });
    const serialized = JSON.stringify(options.executeMedia.mock.calls);
    expect(serialized).not.toContain('api_key');
    expect(serialized).not.toContain('base_url');
    expect(serialized).not.toContain('vidgen.x.ai');
  });

  it('fails closed when no Main-owned video model is configured', async () => {
    const options = createOptions({ model: undefined });
    const authority = createVideoClipEgressAuthority(options);

    await expect(authority.generateVideoClip(request())).rejects.toMatchObject({
      code: 'VIDEO_MEDIA_MODEL_NOT_CONFIGURED',
    });
    expect(options.executeMedia).not.toHaveBeenCalled();
  });

  it('rejects credential, model, or endpoint fields smuggled through renderer input', async () => {
    const options = createOptions();
    const authority = createVideoClipEgressAuthority(options);
    const malformed = { ...request(), api_key: 'not-a-secret', modelId: 'attacker-model' } as VideoClipEgressRequest;

    await expect(authority.generateVideoClip(malformed)).rejects.toMatchObject({
      code: 'VIDEO_EGRESS_INVALID_REQUEST',
    });
    expect(options.resolveModel).not.toHaveBeenCalled();
    expect(options.executeMedia).not.toHaveBeenCalled();
  });

  it('rejects oversized or invalid frame input before model resolution', async () => {
    const options = createOptions();
    const authority = createVideoClipEgressAuthority(options);
    const malformed = { ...request(), imageBytes: new Uint8Array(20 * 1024 * 1024 + 1) };

    await expect(authority.generateVideoClip(malformed)).rejects.toMatchObject({
      code: 'VIDEO_EGRESS_INVALID_REQUEST',
    });
    expect(options.resolveModel).not.toHaveBeenCalled();
  });

  it('does not start model resolution or broker work after cancellation', async () => {
    const options = createOptions();
    const authority = createVideoClipEgressAuthority(options);
    const controller = new AbortController();
    controller.abort();

    await expect(authority.generateVideoClip(request(controller.signal))).rejects.toBeInstanceOf(
      VideoClipEgressAuthorityError,
    );
    expect(options.resolveModel).not.toHaveBeenCalled();
    expect(options.executeMedia).not.toHaveBeenCalled();
  });

  it('rejects a non-video or oversized Broker result', async () => {
    const options = createOptions({
      executeMedia: async () => ({ ...RESULT, kind: 'stt', mediaBytes: undefined, text: 'not video' }),
    });
    const authority = createVideoClipEgressAuthority(options);

    await expect(authority.generateVideoClip(request())).rejects.toMatchObject({
      code: 'VIDEO_GENERATION_RESPONSE_INVALID',
    });
  });
});
