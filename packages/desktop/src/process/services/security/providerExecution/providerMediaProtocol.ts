import type { ProviderDestinationBinding } from '@process/services/tomnyProviderStore';
import { supportsMediaModel, type ProviderMediaKind } from '@/common/config/providerMediaCapabilities';

export type { ProviderMediaKind } from '@/common/config/providerMediaCapabilities';

export type ProviderMediaRoute = Readonly<{
  kind: ProviderMediaKind;
  modelId: string;
  voiceId?: string;
  languageHint?: string;
}>;

const SAFE_VOICE_ID = /^[a-z0-9_-]{1,128}$/iu;

export class ProviderMediaProtocolError extends Error {
  public constructor(code: 'UNSUPPORTED_PROVIDER_MEDIA' | 'INVALID_PROVIDER_MEDIA_DESTINATION') {
    super(code);
    this.name = 'ProviderMediaProtocolError';
  }
}

export function supportsProviderMediaModel(
  provider: Readonly<{ platform?: string }>,
  kind: ProviderMediaKind,
  modelId: string
): boolean {
  return supportsMediaModel(provider.platform, kind, modelId);
}

function safeBaseUrl(binding: Pick<ProviderDestinationBinding, 'endpoint' | 'isFullUrl' | 'platform'>): URL {
  let url: URL;
  try {
    url = new URL(binding.endpoint);
  } catch {
    throw new ProviderMediaProtocolError('INVALID_PROVIDER_MEDIA_DESTINATION');
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new ProviderMediaProtocolError('INVALID_PROVIDER_MEDIA_DESTINATION');
  }
  return url;
}

function apiRoot(binding: Pick<ProviderDestinationBinding, 'endpoint' | 'isFullUrl' | 'platform'>, kind: ProviderMediaKind): URL {
  const url = safeBaseUrl(binding);
  const platform = binding.platform?.toLowerCase() ?? '';
  const path = url.pathname.replace(/\/+$/u, '');

  if (binding.isFullUrl) {
    const exactSuffixes: Partial<Record<ProviderMediaKind, RegExp>> = {
      tts: /\/(?:audio\/speech|text-to-speech\/[a-z0-9_-]+)$/iu,
      stt: /\/(?:audio\/transcriptions|speech-to-text|listen)$/iu,
      audioGeneration: /\/music$/iu,
      video: /\/(?:videos\/generations|fal-ai\/.+)$/iu,
    };
    if (exactSuffixes[kind]?.test(path)) return url;

    const chatSuffix = /\/(?:chat\/completions|responses|messages)$/iu;
    if (chatSuffix.test(path)) {
      url.pathname = path.replace(chatSuffix, '') || '/';
    } else if (!/\/(?:v1|api\/v1)$/iu.test(path) && path !== '') {
      throw new ProviderMediaProtocolError('INVALID_PROVIDER_MEDIA_DESTINATION');
    }
    return url;
  }

  if (!path || path === '/') {
    url.pathname = platform === 'fal' ? '/' : '/v1';
  } else {
    url.pathname = path;
  }
  return url;
}

/** Derive one provider-specific media endpoint from the saved provider URL. */
export function resolveProviderMediaDestination(
  binding: Pick<ProviderDestinationBinding, 'endpoint' | 'isFullUrl' | 'platform'>,
  route: ProviderMediaRoute
): string {
  const platform = binding.platform?.trim().toLowerCase() ?? '';
  if (!supportsProviderMediaModel({ platform }, route.kind, route.modelId)) {
    throw new ProviderMediaProtocolError('UNSUPPORTED_PROVIDER_MEDIA');
  }

  const base = apiRoot(binding, route.kind);
  const path = base.pathname.replace(/\/+$/u, '');

  if (route.kind === 'tts' && platform === 'elevenlabs') {
    if (!route.voiceId || !SAFE_VOICE_ID.test(route.voiceId)) {
      throw new ProviderMediaProtocolError('UNSUPPORTED_PROVIDER_MEDIA');
    }
    base.pathname = path.endsWith('/text-to-speech/' + route.voiceId)
      ? path
      : path + '/text-to-speech/' + encodeURIComponent(route.voiceId);
    base.searchParams.set('output_format', 'mp3_44100_128');
  } else if (route.kind === 'tts') {
    base.pathname = path.endsWith('/audio/speech') ? path : path + '/audio/speech';
  } else if (route.kind === 'stt' && platform === 'deepgram') {
    base.pathname = path.endsWith('/listen') ? path : path + '/listen';
    base.searchParams.set('model', route.modelId);
    base.searchParams.set('smart_format', 'true');
    if (route.languageHint) base.searchParams.set('language', route.languageHint);
    else base.searchParams.set('detect_language', 'true');
  } else if (route.kind === 'stt' && platform === 'elevenlabs') {
    base.pathname = path.endsWith('/speech-to-text') ? path : path + '/speech-to-text';
  } else if (route.kind === 'stt') {
    base.pathname = path.endsWith('/audio/transcriptions') ? path : path + '/audio/transcriptions';
  } else if (route.kind === 'audioGeneration') {
    base.pathname = path.endsWith('/music') ? path : path + '/music';
  } else if (route.kind === 'video' && platform === 'xai') {
    base.pathname = path.endsWith('/videos/generations') ? path : path + '/videos/generations';
  } else if (route.kind === 'video' && platform === 'fal') {
    base.pathname = path === '/' ? '/' + route.modelId : path + '/' + route.modelId;
  }

  return base.href;
}
