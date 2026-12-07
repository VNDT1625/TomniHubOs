import { describe, expect, it, vi } from 'vitest';
import { runD027MediaCheck, type CheckKind } from '../../../docs/core/tomny-check/d027-media-acceptance';
import type { ProviderMediaExecutionResult } from '@/process/services/security/providerExecution/providerExecutionBroker';

const reference = { providerId: 'saved-fixture', modelId: 'fixture-model' };
const fixtures = { audio: new Uint8Array([1,2,3]), audioMime: 'audio/wav', audioFile: 'fixture.wav', expectedTranscriptFragment: 'Tomny Check' };
const result = (kind: CheckKind): ProviderMediaExecutionResult => ({
  ...reference, model: reference.modelId, kind, platform: 'fixture', evidenceRef: 'provider-egress:fixture',
  ...(kind === 'stt' ? { text: 'Tomny Check' } : {
    contentType: kind === 'video' ? 'video/mp4' : 'audio/mpeg',
    mediaBytes: Buffer.from(kind === 'video' ? [0,0,0,16,102,116,121,112] : [1,2,3]),
  }),
});
describe('Deferred D-027 acceptance runner (unit fixture only)', () => {
  it('does nothing unless the future test run is explicitly authorized', async () => {
    const executeMedia = vi.fn();
    await expect(runD027MediaCheck({ confirmedTestRun: false, kind: 'stt', reference, fixtures, executeMedia })).rejects.toThrow('CHECK_RUN_NOT_AUTHORIZED');
    expect(executeMedia).not.toHaveBeenCalled();
  });
  it.each(['video','audioGeneration','tts','stt'] as const)('routes %s once to the exact saved model and returns evidence without raw media or transcript', async kind => {
    const executeMedia = vi.fn(async () => result(kind));
    const evidence = await runD027MediaCheck({ confirmedTestRun: true, kind, reference, fixtures, executeMedia });
    expect(executeMedia).toHaveBeenCalledOnce();
    expect(executeMedia).toHaveBeenCalledWith(expect.objectContaining({ kind, model: 'tomny-provider:saved-fixture/fixture-model' }));
    expect(evidence).toMatchObject({ status: 'PASS', kind, outputSha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(evidence).not.toHaveProperty('mediaBytes');
    expect(evidence).not.toHaveProperty('text');
  });
  it('rejects a different returned model without retrying', async () => {
    const executeMedia = vi.fn(async () => ({ ...result('tts'), model: 'different' }));
    await expect(runD027MediaCheck({ confirmedTestRun: true, kind: 'tts', reference, fixtures, executeMedia })).rejects.toThrow('CHECK_EXACT_MODEL_OR_RESULT_MISMATCH');
    expect(executeMedia).toHaveBeenCalledOnce();
  });
  it('rejects invalid MP4 content rather than reporting PASS', async () => {
    const executeMedia = vi.fn(async () => ({ ...result('video'), mediaBytes: Buffer.from('not a video') }));
    await expect(runD027MediaCheck({ confirmedTestRun: true, kind: 'video', reference, fixtures, executeMedia })).rejects.toThrow('CHECK_MP4_HEADER_INVALID');
  });
  it('rejects an already-aborted run before broker execution', async () => {
    const controller = new AbortController();
    controller.abort();
    const executeMedia = vi.fn();
    await expect(runD027MediaCheck({ confirmedTestRun: true, kind: 'tts', reference, fixtures, executeMedia, signal: controller.signal })).rejects.toThrow('CHECK_PREREQUISITE_MISSING');
    expect(executeMedia).not.toHaveBeenCalled();
  });
  it('rejects an STT transcript that does not contain the fixture phrase', async () => {
    const executeMedia = vi.fn(async () => ({ ...result('stt'), text: 'unrelated fixture output' }));
    await expect(runD027MediaCheck({ confirmedTestRun: true, kind: 'stt', reference, fixtures, executeMedia })).rejects.toThrow('CHECK_STT_TRANSCRIPT_MISMATCH');
  });
  it('rejects missing saved provider/model before broker execution', async () => {
    const executeMedia = vi.fn();
    await expect(runD027MediaCheck({ confirmedTestRun: true, kind: 'tts', reference: { providerId: '', modelId: 'fixture-model' }, fixtures, executeMedia })).rejects.toThrow('CHECK_PREREQUISITE_MISSING');
    expect(executeMedia).not.toHaveBeenCalled();
  });
});
