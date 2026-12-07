export type ProviderMediaKind = 'video' | 'audioGeneration' | 'tts' | 'stt';

const OPENAI_TTS_MODELS = /^(?:tts-1(?:-hd)?|gpt-4o-mini-tts)$/iu;
const OPENAI_STT_MODELS = /^(?:whisper-1|gpt-4o-(?:mini-)?transcribe(?:-diarize)?)$/iu;
const ELEVENLABS_TTS_MODELS = /^eleven_(?:multilingual_v2|turbo_v2_5|flash_v2_5|v3|v4)$/iu;
const ELEVENLABS_STT_MODELS = /^scribe_v[12]$/iu;
const DEEPGRAM_STT_MODELS = /^(?:nova-[23]|whisper)$/iu;
const SAFE_MODEL_ID = /^[a-z0-9][a-z0-9._:/-]{0,255}$/iu;

export function supportsMediaModel(
  platformValue: string | undefined,
  kind: ProviderMediaKind,
  modelId: string,
): boolean {
  if (!SAFE_MODEL_ID.test(modelId)) return false;
  const platform = (platformValue ?? '').trim().toLowerCase();
  switch (kind) {
    case 'tts':
      return (
        ((platform === 'openai' || platform === 'openai-compatible' || platform === 'custom') && OPENAI_TTS_MODELS.test(modelId)) ||
        (platform === 'elevenlabs' && ELEVENLABS_TTS_MODELS.test(modelId))
      );
    case 'stt':
      return (
        ((platform === 'openai' || platform === 'openai-compatible' || platform === 'custom') && OPENAI_STT_MODELS.test(modelId)) ||
        (platform === 'deepgram' && DEEPGRAM_STT_MODELS.test(modelId)) ||
        (platform === 'elevenlabs' && ELEVENLABS_STT_MODELS.test(modelId))
      );
    case 'audioGeneration':
      return platform === 'elevenlabs' && /^(?:music_v1|music_v2|music_v2_5)$/iu.test(modelId);
    case 'video':
      return platform === 'xai' && /^(?:grok-imagine-video|grok-imagine-video-1\.5(?:-lite)?)$/iu.test(modelId);
  }
}
