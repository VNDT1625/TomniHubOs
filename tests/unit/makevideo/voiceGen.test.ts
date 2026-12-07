/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 *
 * MakeVideo TTS persists provider bytes only after Main-owned broker approval.
 */
import { describe, expect, it, vi } from 'vitest';
import { generateVoice, type VoiceEgressAuthority } from '@/process/makevideo/voiceGen';
import type { VoiceConfig } from '@/process/makevideo/makeVideoTypes';

const memFs = () => {
  const writes: Array<{ path: string; size: number }> = [];
  return {
    writes,
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async (filePath: string, data: Buffer) => {
      writes.push({ path: filePath, size: data.length });
    }),
  };
};

const authority = (impl: VoiceEgressAuthority['synthesize'] = async () => new Uint8Array([1, 2, 3, 4])) => ({
  synthesize: vi.fn(impl),
});

const VOICE: VoiceConfig = { voiceId: 'nova' };

describe('generateVoice — governed TTS', () => {
  it('fails closed before any artifact write when no Main-owned egress authority exists', async () => {
    const fs = memFs();
    await expect(generateVoice('Hello world', VOICE, 'p1', 's1', { audioDir: '/aud', fs })).rejects.toMatchObject({
      code: 'VOICE_EGRESS_AUTHORITY_REQUIRED',
    });
    expect(fs.mkdir).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('passes only narration and voice preference to the Main authority and persists its MP3 bytes', async () => {
    const fs = memFs();
    const egressAuthority = authority();
    const out = await generateVoice('Hello world', VOICE, 'p1', 's1', {
      audioDir: '/aud',
      fs,
      egressAuthority,
    });

    expect(out).toMatch(/voice-p1-s1\.mp3$/u);
    expect(egressAuthority.synthesize).toHaveBeenCalledWith(
      { text: 'Hello world', voiceId: 'nova' },
      expect.objectContaining({ timeoutMs: 90_000, signal: expect.any(AbortSignal) }),
    );
    expect(JSON.stringify(egressAuthority.synthesize.mock.calls)).not.toContain('api_key');
    expect(JSON.stringify(egressAuthority.synthesize.mock.calls)).not.toContain('base_url');
    expect(fs.writes[0]).toMatchObject({ size: 4 });
  });

  it('does not construct a provider or model route in the renderer preference', async () => {
    const egressAuthority = authority();
    await generateVoice('Bonjour', { voiceId: 'VOICE123' }, 'p2', 's2', {
      audioDir: '/aud',
      fs: memFs(),
      egressAuthority,
    });
    expect(egressAuthority.synthesize).toHaveBeenCalledWith(
      { text: 'Bonjour', voiceId: 'VOICE123' },
      expect.anything(),
    );
    expect(JSON.stringify(egressAuthority.synthesize.mock.calls)).not.toContain('elevenlabs.io');
    expect(JSON.stringify(egressAuthority.synthesize.mock.calls)).not.toContain('api.openai.com');
  });

  it('cancels before calling the authority', async () => {
    const controller = new AbortController();
    controller.abort();
    const egressAuthority = authority();
    await expect(
      generateVoice('Hello world', VOICE, 'p1', 's1', { fs: memFs(), egressAuthority, signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'VOICE_GENERATION_ABORTED' });
    expect(egressAuthority.synthesize).not.toHaveBeenCalled();
  });

  it('cancels a pending authority call and writes no artifact', async () => {
    const controller = new AbortController();
    const fs = memFs();
    const egressAuthority = authority(
      async (_request, options) =>
        new Promise<Uint8Array>((resolve) => {
          options.signal.addEventListener('abort', () => resolve(new Uint8Array([1, 2, 3, 4])), { once: true });
        }),
    );
    const result = generateVoice('Hello world', VOICE, 'p1', 's1', {
      audioDir: '/aud',
      fs,
      egressAuthority,
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: 'VOICE_GENERATION_ABORTED' });
    expect(fs.mkdir).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('maps transport errors to a stable error without leaking provider details', async () => {
    const egressAuthority = authority(async () => {
      throw new Error('upstream failed with Authorization: Bearer sk-test');
    });
    await expect(
      generateVoice('Hello world', VOICE, 'p1', 's1', { fs: memFs(), egressAuthority, audioDir: '/aud' }),
    ).rejects.toMatchObject({ code: 'VOICE_GENERATION_FAILED' });
  });
});
