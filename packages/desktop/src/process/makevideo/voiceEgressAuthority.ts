/**
 * Main-process adapter that binds MakeVideo TTS preferences to the shared
 * Provider Execution Broker. It owns no credentials, endpoint, or transport.
 */
import { formatGatewayModelId } from '@/common/models/gatewayModelId';
import type { MediaReference } from '@/common/config/mediaDefaultsContract';
import type {
  ProviderMediaExecutionRequest,
  ProviderMediaExecutionResult,
} from '@process/services/security/providerExecution/providerExecutionBroker';
import type { VoiceEgressAuthority, VoiceGenerationRequest } from './voiceGen';

export type VoiceEgressAuthorityErrorCode =
  | 'VOICE_EGRESS_ABORTED'
  | 'VOICE_EGRESS_INVALID_REQUEST'
  | 'VOICE_MEDIA_MODEL_NOT_CONFIGURED'
  | 'VOICE_GENERATION_RESPONSE_INVALID';

export class VoiceEgressAuthorityError extends Error {
  public constructor(public readonly code: VoiceEgressAuthorityErrorCode) {
    super(code);
    this.name = 'VoiceEgressAuthorityError';
  }
}

export type VoiceEgressAuthorityOptions = Readonly<{
  resolveModel: () => Promise<MediaReference | undefined>;
  executeMedia: (request: ProviderMediaExecutionRequest) => Promise<ProviderMediaExecutionResult>;
}>;

const normalize = (request: VoiceGenerationRequest): VoiceGenerationRequest => {
  const keys = Object.keys(request);
  if (
    keys.length !== 2 ||
    !keys.includes('text') ||
    !keys.includes('voiceId') ||
    typeof request.text !== 'string' ||
    !request.text.trim() ||
    request.text.length > 16_000 ||
    typeof request.voiceId !== 'string' ||
    !/^[a-z0-9_-]{1,128}$/iu.test(request.voiceId)
  ) {
    throw new VoiceEgressAuthorityError('VOICE_EGRESS_INVALID_REQUEST');
  }
  return { text: request.text, voiceId: request.voiceId };
};

const assertNotAborted = (signal: AbortSignal): void => {
  if (signal.aborted) throw new VoiceEgressAuthorityError('VOICE_EGRESS_ABORTED');
};

/** Uses the saved TTS model and delegates consent, Trust, secret lease, DNS and audit to the broker. */
export const createVoiceEgressAuthority = (options: VoiceEgressAuthorityOptions): VoiceEgressAuthority => ({
  async synthesize(request, transportOptions): Promise<Uint8Array> {
    assertNotAborted(transportOptions.signal);
    const normalized = normalize(request);
    const model = await options.resolveModel();
    if (!model) throw new VoiceEgressAuthorityError('VOICE_MEDIA_MODEL_NOT_CONFIGURED');
    assertNotAborted(transportOptions.signal);
    const result = await options.executeMedia({
      model: formatGatewayModelId(model.providerId, model.modelId),
      kind: 'tts',
      text: normalized.text,
      voiceId: normalized.voiceId,
      signal: transportOptions.signal,
      timeoutMs: transportOptions.timeoutMs,
    });
    assertNotAborted(transportOptions.signal);
    if (result.kind !== 'tts' || !result.mediaBytes || result.mediaBytes.byteLength < 1) {
      throw new VoiceEgressAuthorityError('VOICE_GENERATION_RESPONSE_INVALID');
    }
    return result.mediaBytes;
  },
});
