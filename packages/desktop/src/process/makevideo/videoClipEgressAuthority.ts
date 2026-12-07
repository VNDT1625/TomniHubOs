/**
 * Main-process adapter binding MakeVideo to the saved video model and shared Provider Execution Broker.
 * Renderer input contains frame bytes and narration only; it cannot select a provider or destination.
 */
import { formatGatewayModelId } from '@/common/models/gatewayModelId';
import type { MediaReference } from '@/common/config/mediaDefaultsContract';
import type {
  ProviderMediaExecutionRequest,
  ProviderMediaExecutionResult,
} from '@process/services/security/providerExecution/providerExecutionBroker';
import type { VideoClipEgressAuthority, VideoClipEgressRequest, VideoClipEgressResult } from './videoClipGen';

export type VideoClipEgressAuthorityErrorCode =
  | 'VIDEO_MEDIA_MODEL_NOT_CONFIGURED'
  | 'VIDEO_EGRESS_INVALID_REQUEST'
  | 'VIDEO_EGRESS_ABORTED'
  | 'VIDEO_GENERATION_RESPONSE_INVALID';

export class VideoClipEgressAuthorityError extends Error {
  public constructor(public readonly code: VideoClipEgressAuthorityErrorCode) {
    super(code);
    this.name = 'VideoClipEgressAuthorityError';
  }
}

export type VideoClipEgressAuthorityOptions = Readonly<{
  resolveModel: () => Promise<MediaReference | undefined>;
  executeMedia: (request: ProviderMediaExecutionRequest) => Promise<ProviderMediaExecutionResult>;
}>;

const MAX_FRAME_BYTES = 20 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;
const MAX_PROMPT_CHARS = 4_000;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

const isBytes = (value: unknown): value is Uint8Array =>
  value instanceof Uint8Array && value.byteLength > 0 && value.byteLength <= MAX_FRAME_BYTES;

const normalizeRequest = (value: VideoClipEgressRequest): VideoClipEgressRequest => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new VideoClipEgressAuthorityError('VIDEO_EGRESS_INVALID_REQUEST');
  }
  const allowedKeys = new Set([
    'imageBytes',
    'imageMimeType',
    'endImageBytes',
    'endImageMimeType',
    'prompt',
    'duration',
    'timeoutMs',
    'maxOutputBytes',
    'signal',
  ]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) {
    throw new VideoClipEgressAuthorityError('VIDEO_EGRESS_INVALID_REQUEST');
  }
  if (
    !isBytes(value.imageBytes) ||
    typeof value.imageMimeType !== 'string' ||
    !IMAGE_TYPES.has(value.imageMimeType) ||
    (value.endImageBytes !== undefined &&
      (!isBytes(value.endImageBytes) ||
        typeof value.endImageMimeType !== 'string' ||
        !IMAGE_TYPES.has(value.endImageMimeType))) ||
    (value.endImageBytes === undefined && value.endImageMimeType !== undefined) ||
    typeof value.prompt !== 'string' ||
    !value.prompt.trim() ||
    value.prompt.length > MAX_PROMPT_CHARS ||
    (value.duration !== 5 && value.duration !== 10) ||
    !Number.isSafeInteger(value.timeoutMs) ||
    value.timeoutMs < 1_000 ||
    value.timeoutMs > 300_000 ||
    !Number.isSafeInteger(value.maxOutputBytes) ||
    value.maxOutputBytes < 1 ||
    value.maxOutputBytes > MAX_OUTPUT_BYTES ||
    !value.signal ||
    typeof value.signal.aborted !== 'boolean'
  ) {
    throw new VideoClipEgressAuthorityError('VIDEO_EGRESS_INVALID_REQUEST');
  }
  return value;
};

const assertNotAborted = (signal: AbortSignal): void => {
  if (signal.aborted) throw new VideoClipEgressAuthorityError('VIDEO_EGRESS_ABORTED');
};

/** Selects only the saved Settings > Media Models video reference and downloads the result inside the broker. */
export const createVideoClipEgressAuthority = (
  options: VideoClipEgressAuthorityOptions
): VideoClipEgressAuthority => ({
  async generateVideoClip(input): Promise<VideoClipEgressResult> {
    const request = normalizeRequest(input);
    assertNotAborted(request.signal);
    const model = await options.resolveModel();
    if (!model) throw new VideoClipEgressAuthorityError('VIDEO_MEDIA_MODEL_NOT_CONFIGURED');
    assertNotAborted(request.signal);

    const result = await options.executeMedia({
      model: formatGatewayModelId(model.providerId, model.modelId),
      kind: 'video',
      imageBytes: request.imageBytes,
      imageMimeType: request.imageMimeType,
      ...(request.endImageBytes
        ? { endImageBytes: request.endImageBytes, endImageMimeType: request.endImageMimeType }
        : {}),
      prompt: request.prompt,
      durationSeconds: request.duration,
      timeoutMs: request.timeoutMs,
      maxOutputBytes: request.maxOutputBytes,
      signal: request.signal,
    });

    assertNotAborted(request.signal);
    if (
      result.kind !== 'video' ||
      !(result.mediaBytes instanceof Uint8Array) ||
      result.mediaBytes.byteLength < 1 ||
      result.mediaBytes.byteLength > request.maxOutputBytes ||
      result.contentType?.toLowerCase() !== 'video/mp4'
    ) {
      throw new VideoClipEgressAuthorityError('VIDEO_GENERATION_RESPONSE_INVALID');
    }
    return { videoBytes: result.mediaBytes, contentType: 'video/mp4' };
  },
});
