/**
 * Deferred Tomny Check acceptance runner. This module performs no work on import.
 * Run in the initialized Main process with the existing Provider Execution Broker.
 * Never supply a raw API URL or credential; consent remains inside executeMedia.
 */
import { createHash } from 'node:crypto';
import { formatGatewayModelId } from '../../../packages/desktop/src/common/models/gatewayModelId';
import type { MediaReference } from '../../../packages/desktop/src/common/config/mediaDefaultsContract';
import type { ProviderMediaExecutionRequest, ProviderMediaExecutionResult } from '../../../packages/desktop/src/process/services/security/providerExecution/providerExecutionBroker';

export type CheckKind = ProviderMediaExecutionRequest['kind'];
type CheckFixtures = Readonly<{ audio: Uint8Array; audioMime: string; audioFile: string; expectedTranscriptFragment: string; voiceId?: string }>;
type RunOptions = Readonly<{
  confirmedTestRun: boolean;
  kind: CheckKind;
  reference: MediaReference;
  fixtures: CheckFixtures;
  executeMedia: (request: ProviderMediaExecutionRequest) => Promise<ProviderMediaExecutionResult>;
  signal?: AbortSignal;
}>;
const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');

/** Run exactly one case. The real Broker still independently prompts for one-time user consent. */
export async function runD027MediaCheck(options: RunOptions) {
  if (!options.confirmedTestRun) throw new Error('CHECK_RUN_NOT_AUTHORIZED');
  const { reference, kind, signal, fixtures } = options;
  if (!reference.providerId || !reference.modelId || signal?.aborted) throw new Error('CHECK_PREREQUISITE_MISSING');
  const base = { model: formatGatewayModelId(reference.providerId, reference.modelId), signal };
  let request: ProviderMediaExecutionRequest;
  switch (kind) {
    case 'video':
      request = { ...base, kind, prompt: 'A static camera view of a white paper cube turning slowly on a table.', durationSeconds: 5 };
      break;
    case 'audioGeneration':
      request = { ...base, kind, prompt: 'A short instrumental piano tone sequence, without vocals.', durationMs: 3000 };
      break;
    case 'tts':
      request = { ...base, kind, text: 'Tomny Check test phrase.', voiceId: fixtures.voiceId ?? 'alloy' };
      break;
    case 'stt':
      if (!fixtures.audio.byteLength || !fixtures.expectedTranscriptFragment.trim()) throw new Error('CHECK_STT_FIXTURE_MISSING');
      request = { ...base, kind, audioBytes: fixtures.audio, mimeType: fixtures.audioMime, fileName: fixtures.audioFile };
      break;
  }
  const start = Date.now();
  const result = await options.executeMedia(request);
  if (signal?.aborted || result.kind !== kind || result.providerId !== reference.providerId || result.model !== reference.modelId || !result.evidenceRef) {
    throw new Error('CHECK_EXACT_MODEL_OR_RESULT_MISMATCH');
  }
  const common = { kind, modelId: reference.modelId, providerId: reference.providerId, durationMs: Date.now() - start, evidenceRef: result.evidenceRef };
  if (kind === 'stt') {
    const transcript = result.text?.trim() ?? '';
    if (!transcript.toLowerCase().includes(fixtures.expectedTranscriptFragment.trim().toLowerCase())) {
      throw new Error('CHECK_STT_TRANSCRIPT_MISMATCH');
    }
    return { ...common, status: 'PASS' as const, inputSha256: digest(fixtures.audio), outputSha256: digest(transcript) };
  }
  const bytes = result.mediaBytes;
  const mime = result.contentType?.toLowerCase() ?? '';
  if (!bytes?.byteLength || (kind === 'video' ? mime !== 'video/mp4' : !mime.startsWith('audio/'))) throw new Error('CHECK_MEDIA_RESULT_INVALID');
  if (kind === 'video' && Buffer.from(bytes.subarray(4, 8)).toString('ascii') !== 'ftyp') throw new Error('CHECK_MP4_HEADER_INVALID');
  return { ...common, status: 'PASS' as const, contentType: mime, bytes: bytes.byteLength, outputSha256: digest(bytes) };
}
