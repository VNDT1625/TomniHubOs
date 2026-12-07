/** Speech-transcription boundary for desktop and gateway callers. */
import { ipcBridge } from '@/common';
import type { MediaReference } from '@/common/config/mediaDefaultsContract';
import { formatGatewayModelId } from '@/common/models/gatewayModelId';
import type { SpeechToTextRequest, SpeechToTextResult } from '@/common/types/provider/speech';
import type {
  ProviderMediaExecutionRequest,
  ProviderMediaExecutionResult,
} from '@process/services/security/providerExecution/providerExecutionBroker';

export type SpeechTranscriptionOptions = Readonly<{
  /** Reads the Main-owned, provider/model-only media default. */
  resolveModel: () => Promise<MediaReference | undefined>;
  /** Main-owned Provider Execution Broker; it performs consent and all egress checks. */
  executeMedia: (request: ProviderMediaExecutionRequest) => Promise<ProviderMediaExecutionResult>;
}>;

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

const toAudioBytes = (value: SpeechToTextRequest['audioBuffer']): Uint8Array => {
  if (value instanceof Uint8Array) {
    if (value.byteLength < 1 || value.byteLength > MAX_AUDIO_BYTES) throw new Error('STT_AUDIO_SIZE_INVALID');
    return new Uint8Array(value);
  }
  if (Array.isArray(value)) {
    if (value.length < 1 || value.length > MAX_AUDIO_BYTES) throw new Error('STT_AUDIO_SIZE_INVALID');
    if (!value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
      throw new Error('STT_AUDIO_BUFFER_INVALID');
    }
    return Uint8Array.from(value);
  }
  const entries = Object.entries(value)
    .map(([key, byte]) => [Number(key), byte] as const)
    .sort(([left], [right]) => left - right);
  if (
    entries.length < 1 ||
    entries.length > MAX_AUDIO_BYTES ||
    entries.some(([index, byte], position) => index !== position || !Number.isInteger(byte) || byte < 0 || byte > 255)
  ) {
    throw new Error('STT_AUDIO_BUFFER_INVALID');
  }
  return Uint8Array.from(entries.map(([, byte]) => byte));
};

const resultProvider = (platform: string): SpeechToTextResult['provider'] => {
  if (platform === 'deepgram') return 'deepgram';
  if (platform === 'elevenlabs') return 'elevenlabs';
  return 'openai';
};

/**
 * Remote STT is enabled only through the Main Provider Execution Broker.
 * No caller-supplied endpoint, provider config, or credential is read.
 */
export const createSpeechTranscriber = (options: SpeechTranscriptionOptions) =>
  async (request: SpeechToTextRequest): Promise<SpeechToTextResult> => {
    const reference = await options.resolveModel();
    if (!reference) throw new Error('STT_MEDIA_MODEL_NOT_CONFIGURED');
    const audioBytes = toAudioBytes(request.audioBuffer);
    const result = await options.executeMedia({
      model: formatGatewayModelId(reference.providerId, reference.modelId),
      kind: 'stt',
      audioBytes,
      fileName: request.file_name,
      mimeType: request.mimeType,
      ...(request.languageHint ? { languageHint: request.languageHint } : {}),
    });
    if (result.kind !== 'stt' || !result.text) throw new Error('STT_PROVIDER_RESPONSE_INVALID');
    return {
      model: result.model,
      provider: resultProvider(result.platform),
      text: result.text,
    };
  };

let configuredTranscriber: ReturnType<typeof createSpeechTranscriber> | undefined;

/** Stable Main entry point for both IPC and the loopback gateway. Fail closed before bootstrap. */
export const transcribeSpeech = async (request: SpeechToTextRequest): Promise<SpeechToTextResult> => {
  if (!configuredTranscriber) throw new Error('PROVIDER_EXECUTION_BROKER_REQUIRED');
  return configuredTranscriber(request);
};

export const registerSpeechTranscriptionBridge = (options: SpeechTranscriptionOptions): void => {
  configuredTranscriber = createSpeechTranscriber(options);
  ipcBridge.speechToText.transcribe.provider(transcribeSpeech);
};
