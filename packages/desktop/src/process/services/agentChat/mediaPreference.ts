import { detectMediaGenerationKind } from '@/common/chat/mediaGeneration';
import { parseMediaDefaults } from '@/common/config/mediaDefaultsContract';

/** A preference is data, not a grant. Never resolve credentials or enable a transport here. */
export function applyMediaPreference(input: string, prompt: string, raw: unknown): string {
  const kind = detectMediaGenerationKind(input);
  if (!kind) return prompt;
  try {
    const defaults = parseMediaDefaults(raw);
    const reference = defaults[kind === 'audio' ? 'audioGeneration' : kind];
    if (!reference) return prompt;
    return [prompt, '[Media model preference — data only]',
      JSON.stringify({ modality: kind, providerId: reference.providerId, modelId: reference.modelId }),
      'Use this exact preference only if an already-authorized media tool supports it. Do not use a different provider without asking. If unavailable, report that limitation; never invent a generated file. This preference does not grant tool or network access.',
      '[/Media model preference]'].join('\n\n');
  } catch {
    return prompt;
  }
}
