import { createHash, randomUUID } from 'node:crypto';
import type { IProvider } from '@/common/config/storage';
import {
  resolveProviderMediaDestination,
  type ProviderMediaRoute,
} from './providerMediaProtocol';

export type ProviderMediaInput = Readonly<{
  kind: ProviderMediaRoute['kind'];
  modelId: string;
  text?: string;
  prompt?: string;
  voiceId?: string;
  audioBytes?: Uint8Array;
  fileName?: string;
  mimeType?: string;
  imageBytes?: Uint8Array;
  imageMimeType?: string;
  endImageBytes?: Uint8Array;
  endImageMimeType?: string;
  languageHint?: string;
  durationSeconds?: number;
  durationMs?: number;
  timeoutMs?: number;
      pollIntervalMs?: number;
  /** Main-owned maximum returned video bytes; capped again by the broker. */
  maxOutputBytes?: number;
}>;

export type ProviderMediaWireRequest = Readonly<{
  destination: string;
  body: Buffer;
  bodySha256: string;
  headers: Readonly<Record<string, string>>;
  /** Secret-free semantic projection; binary media is represented by size and SHA-256. */
  semanticPayload: string;
  responseKind: 'audio' | 'json';
  maxRequestBytes: number;
  maxResponseBytes: number;
}>;

const MAX_AUDIO_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_REQUEST_BYTES = 36 * 1024 * 1024;
const MAX_JSON_REQUEST_BYTES = 1024 * 1024;
const MAX_MEDIA_OUTPUT_BYTES = 32 * 1024 * 1024;
const MAX_MEDIA_JSON_BYTES = 2 * 1024 * 1024;
const AUDIO_MIME_TYPES = new Set([
  'audio/aac',
  'audio/flac',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/opus',
  'audio/wav',
  'audio/webm',
  'audio/x-m4a',
  'audio/x-wav',
]);
const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const OPENAI_VOICES = new Set([
  'alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'marin', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'cedar',
]);

export class ProviderMediaPayloadError extends Error {
  public constructor(code: 'INVALID_MEDIA_INPUT' | 'MEDIA_INPUT_TOO_LARGE' | 'MEDIA_MIME_UNSUPPORTED') {
    super(code);
    this.name = 'ProviderMediaPayloadError';
  }
}

const hash = (value: Uint8Array): string => createHash('sha256').update(Buffer.from(value)).digest('hex');

const jsonBody = (
  value: Record<string, unknown>,
  semanticValue: Record<string, unknown> = value,
): Pick<ProviderMediaWireRequest, 'body' | 'bodySha256' | 'semanticPayload'> => {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  const bodySha256 = hash(body);
  return {
    body,
    bodySha256,
    semanticPayload: JSON.stringify({ ...semanticValue, wireBodySha256: bodySha256 }),
  };
};

const safeFileName = (value: string): string => {
  const leaf = value.replace(/\\/gu, '/').split('/').pop() ?? '';
  const normalized = leaf.replace(/[^a-z0-9._-]/giu, '_').slice(0, 120);
  return normalized || 'audio-upload';
};

const safeLanguage = (value: string | undefined): string | undefined => {
  if (!value) return undefined;
  const normalized = value.trim();
  if (!/^[a-z]{2,3}(?:-[A-Z]{2})?$/u.test(normalized)) {
    throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
  }
  return normalized;
};

const buildMultipart = (input: ProviderMediaInput, fieldName: 'model' | 'model_id'): {
  body: Buffer;
  boundary: string;
} => {
  const audio = input.audioBytes;
  const mimeType = input.mimeType?.toLowerCase().trim() ?? '';
  if (!audio || audio.byteLength < 1) throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
  if (audio.byteLength > MAX_AUDIO_INPUT_BYTES) throw new ProviderMediaPayloadError('MEDIA_INPUT_TOO_LARGE');
  if (!AUDIO_MIME_TYPES.has(mimeType)) throw new ProviderMediaPayloadError('MEDIA_MIME_UNSUPPORTED');

  const boundary = '----TomnyMedia' + randomUUID().replace(/-/gu, '');
  const fileName = safeFileName(input.fileName ?? 'audio-upload');
  const chunks: Buffer[] = [];
  const field = (name: string, value: string): void => {
    chunks.push(Buffer.from(
      '--' + boundary + '\r\n' +
      'Content-Disposition: form-data; name="' + name + '"\r\n\r\n' +
      value + '\r\n',
      'utf8',
    ));
  };

  chunks.push(Buffer.from(
    '--' + boundary + '\r\n' +
    'Content-Disposition: form-data; name="file"; filename="' + fileName + '"\r\n' +
    'Content-Type: ' + mimeType + '\r\n\r\n',
    'utf8',
  ));
  chunks.push(Buffer.from(audio));
  chunks.push(Buffer.from('\r\n', 'utf8'));
  field(fieldName, input.modelId);
  const language = safeLanguage(input.languageHint);
  if (language) field(fieldName === 'model' ? 'language' : 'language_code', language);
  if (fieldName === 'model') field('response_format', 'json');
  chunks.push(Buffer.from('--' + boundary + '--\r\n', 'utf8'));
  return { body: Buffer.concat(chunks), boundary };
};

const imageDataUri = (bytes: Uint8Array | undefined, mimeValue: string | undefined): {
  dataUri: string;
  mimeType: string;
  sha256: string;
} | undefined => {
  if (!bytes) return undefined;
  const mimeType = mimeValue?.toLowerCase().trim() ?? '';
  if (!IMAGE_MIME_TYPES.has(mimeType)) throw new ProviderMediaPayloadError('MEDIA_MIME_UNSUPPORTED');
  if (bytes.byteLength < 1) throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
  if (bytes.byteLength > MAX_VIDEO_IMAGE_BYTES) throw new ProviderMediaPayloadError('MEDIA_INPUT_TOO_LARGE');
  return {
    dataUri: 'data:' + mimeType + ';base64,' + Buffer.from(bytes).toString('base64'),
    mimeType,
    sha256: hash(bytes),
  };
};

export function buildProviderMediaWireRequest(
  provider: IProvider,
  input: ProviderMediaInput,
): ProviderMediaWireRequest {
  const route: ProviderMediaRoute = {
    kind: input.kind,
    modelId: input.modelId,
    ...(input.voiceId ? { voiceId: input.voiceId } : {}),
    ...(input.languageHint ? { languageHint: input.languageHint } : {}),
  };
  const destination = resolveProviderMediaDestination({
    endpoint: provider.base_url,
    isFullUrl: provider.is_full_url === true,
    platform: provider.platform,
  }, route);
  const platform = provider.platform.toLowerCase();

  if (input.kind === 'tts') {
    const text = input.text?.trim() ?? '';
    if (!text || text.length > 16_000) throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
    if (platform === 'elevenlabs') {
      const payload = jsonBody({ text, model_id: input.modelId });
      return {
        destination,
        ...payload,
        headers: { 'content-type': 'application/json', accept: 'audio/mpeg' },
        responseKind: 'audio',
        maxRequestBytes: MAX_JSON_REQUEST_BYTES,
        maxResponseBytes: MAX_MEDIA_OUTPUT_BYTES,
      };
    }
    const voice = input.voiceId ?? 'alloy';
    if (!OPENAI_VOICES.has(voice)) throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
    const payload = jsonBody({
      model: input.modelId,
      input: text,
      voice,
      response_format: 'mp3',
    });
    return {
      destination,
      ...payload,
      headers: { 'content-type': 'application/json', accept: 'audio/mpeg' },
      responseKind: 'audio',
      maxRequestBytes: MAX_JSON_REQUEST_BYTES,
      maxResponseBytes: MAX_MEDIA_OUTPUT_BYTES,
    };
  }

  if (input.kind === 'audioGeneration') {
    const prompt = input.prompt?.trim() ?? '';
    if (!prompt || prompt.length > 4_100) throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
    const durationMs = Math.max(3_000, Math.min(600_000, Math.round(input.durationMs ?? 30_000)));
    const payload = jsonBody({
      prompt,
      model_id: input.modelId,
      music_length_ms: durationMs,
    });
    return {
      destination,
      ...payload,
      headers: { 'content-type': 'application/json', accept: 'audio/mpeg' },
      responseKind: 'audio',
      maxRequestBytes: MAX_JSON_REQUEST_BYTES,
      maxResponseBytes: MAX_MEDIA_OUTPUT_BYTES,
    };
  }

  if (input.kind === 'stt') {
    const audio = input.audioBytes;
    const mimeType = input.mimeType?.toLowerCase().trim() ?? '';
    if (!audio || audio.byteLength < 1) throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
    if (audio.byteLength > MAX_AUDIO_INPUT_BYTES) throw new ProviderMediaPayloadError('MEDIA_INPUT_TOO_LARGE');
    if (!AUDIO_MIME_TYPES.has(mimeType)) throw new ProviderMediaPayloadError('MEDIA_MIME_UNSUPPORTED');
    const fileName = safeFileName(input.fileName ?? 'audio-upload');
    const audioSha256 = hash(audio);
    if (platform === 'deepgram') {
      const body = Buffer.from(audio);
      const bodySha256 = hash(body);
      return {
        destination,
        body,
        bodySha256,
        semanticPayload: JSON.stringify({
          operation: 'speech-to-text',
          providerId: provider.id,
          modelId: input.modelId,
          fileName,
          mimeType,
          audioBytes: audio.byteLength,
          audioSha256,
          wireBodySha256: bodySha256,
          languageHint: safeLanguage(input.languageHint) ?? null,
        }),
        headers: { 'content-type': mimeType, accept: 'application/json' },
        responseKind: 'json',
        maxRequestBytes: MAX_AUDIO_INPUT_BYTES,
        maxResponseBytes: MAX_MEDIA_JSON_BYTES,
      };
    }
    const fieldName = platform === 'elevenlabs' ? 'model_id' : 'model';
    const { body, boundary } = buildMultipart(input, fieldName);
    const bodySha256 = hash(body);
    return {
      destination,
      body,
      bodySha256,
      semanticPayload: JSON.stringify({
        operation: 'speech-to-text',
        providerId: provider.id,
        modelId: input.modelId,
        fileName,
        mimeType,
        audioBytes: audio.byteLength,
        audioSha256,
        wireBodySha256: bodySha256,
        languageHint: safeLanguage(input.languageHint) ?? null,
      }),
      headers: {
        'content-type': 'multipart/form-data; boundary=' + boundary,
        accept: 'application/json',
      },
      responseKind: 'json',
      maxRequestBytes: MAX_AUDIO_INPUT_BYTES + 64 * 1024,
      maxResponseBytes: MAX_MEDIA_JSON_BYTES,
    };
  }

  if (input.kind === 'video') {
    const prompt = input.prompt?.trim() ?? '';
    const image = imageDataUri(input.imageBytes, input.imageMimeType);
    const lastFrame = imageDataUri(input.endImageBytes, input.endImageMimeType);
    if ((!prompt && !image) || prompt.length > 16_000 || (lastFrame && !image)) {
      throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
    }
    const duration = Math.max(1, Math.min(15, Math.round(input.durationSeconds ?? 8)));
    const requestBody: Record<string, unknown> = {
      model: input.modelId,
      ...(prompt ? { prompt } : {}),
      ...(image ? { image: { url: image.dataUri } } : {}),
      ...(lastFrame ? { last_frame: { url: lastFrame.dataUri } } : {}),
      duration,
      ...(image ? {} : { aspect_ratio: '16:9' }),
      resolution: '720p',
    };
    const payload = jsonBody(requestBody, {
      operation: 'video-generation',
      providerId: provider.id,
      modelId: input.modelId,
      prompt,
      durationSeconds: duration,
      image: image ? { mimeType: image.mimeType, bytes: input.imageBytes?.byteLength ?? 0, sha256: image.sha256 } : null,
      lastFrame: lastFrame
        ? { mimeType: lastFrame.mimeType, bytes: input.endImageBytes?.byteLength ?? 0, sha256: lastFrame.sha256 }
        : null,
            resolution: '720p',
      maxOutputBytes: input.maxOutputBytes ?? null,
    });
    return {
      destination,
      ...payload,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      responseKind: 'json',
      maxRequestBytes: MAX_VIDEO_REQUEST_BYTES,
      maxResponseBytes: MAX_MEDIA_JSON_BYTES,
    };
  }

  throw new ProviderMediaPayloadError('INVALID_MEDIA_INPUT');
}
