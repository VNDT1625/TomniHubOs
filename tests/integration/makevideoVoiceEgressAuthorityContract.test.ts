import { describe, expect, it, vi } from 'vitest';

import { createVoiceEgressAuthority } from '@/process/makevideo/voiceEgressAuthority';
import { generateVoice } from '@/process/makevideo/voiceGen';
import type { ProviderMediaExecutionRequest } from '@/process/services/security/providerExecution/providerExecutionBroker';

describe('MakeVideo governed TTS authority contract', () => {
  it('persists binary output only after the saved-model Main broker returns audio bytes', async () => {
    const writes: Array<{ path: string; bytes: number }> = [];
    const executeMedia = vi.fn(async (_request: ProviderMediaExecutionRequest) => ({
      providerId: 'saved-openai',
      model: 'tomny-provider:saved-openai/tts-1',
      kind: 'tts' as const,
      platform: 'openai',
      evidenceRef: 'provider-egress:test',
      mediaBytes: new Uint8Array([1, 2, 3, 4]),
      contentType: 'audio/mpeg',
    }));
    const authority = createVoiceEgressAuthority({
      resolveModel: async () => ({ providerId: 'saved-openai', modelId: 'tts-1' }),
      executeMedia,
    });

    const output = await generateVoice('Narrate this safely.', { voiceId: 'nova' }, 'project-1', 'scene-1', {
      audioDir: '/audio',
      egressAuthority: authority,
      fs: {
        mkdir: vi.fn(async () => undefined),
        writeFile: vi.fn(async (filePath: string, bytes: Buffer) => {
          writes.push({ path: filePath, bytes: bytes.length });
        }),
      },
    });

    expect(output).toMatch(/voice-project-1-scene-1\.mp3$/u);
    expect(writes).toEqual([{ path: output, bytes: 4 }]);
    expect(executeMedia).toHaveBeenCalledOnce();
    expect(executeMedia).toHaveBeenCalledWith(expect.objectContaining({
      model: 'tomny-provider:saved-openai/tts-1',
      kind: 'tts',
      text: 'Narrate this safely.',
      voiceId: 'nova',
    }));
    const outbound = JSON.stringify(executeMedia.mock.calls);
    expect(outbound).not.toContain('api_key');
    expect(outbound).not.toContain('base_url');
    expect(outbound).not.toContain('https://api.openai.com');
  });
});
