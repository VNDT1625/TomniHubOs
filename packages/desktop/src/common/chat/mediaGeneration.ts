/** Media creation requests remain ordinary governed agent turns, never a direct renderer tool call. */
export type GeneratedMediaKind = 'image' | 'video' | 'audio';
export type GeneratedMediaReference = { kind: GeneratedMediaKind; source: string; remote: boolean };

const SLASH_MEDIA = /^\/(image|video|audio)(?:\s+([\s\S]*))?$/i;
const MEDIA_EXTENSION = /\.(png|jpe?g|webp|gif|avif|mp4|webm|mov|mp3|wav|ogg|m4a|flac)(?:[?#][^\s]*)?$/i;
const MAX_REFERENCES = 6;

export function detectMediaGenerationKind(input: string): GeneratedMediaKind | null {
  const command = SLASH_MEDIA.exec(input.trim());
  if (command) return command[1].toLowerCase() as GeneratedMediaKind;
  const normalized = input.toLowerCase();
  if (/(?:tạo|làm|dựng|generate|create|make|render)\s+(?:(?:cho\s+(?:tôi|mình|em)\s+))?(?:(?:một|1)\s+)?(?:(?:đoạn|bản)\s+)?(?:video|clip|phim|đoạn phim)/i.test(normalized))
    return 'video';
  if (
    /(?:tạo|làm|phát|generate|create|make|synthesize)\s+(?:(?:cho\s+(?:tôi|mình|em)\s+))?(?:(?:một|1)\s+)?(?:(?:đoạn|bản)\s+)?(?:audio|âm thanh|nhạc|giọng nói|bài hát|speech|sound|music|voice)/i.test(
      normalized
    )
  )
    return 'audio';
  if (
    /(?:tạo|vẽ|thiết kế|generate|create|draw|render|design)\s+(?:(?:cho\s+(?:tôi|mình|em)\s+))?(?:(?:một|1)\s+)?(?:(?:tấm|bức)\s+)?(?:ảnh|hình ảnh|bức tranh|image|picture|illustration|photo)/i.test(
      normalized
    )
  )
    return 'image';
  return null;
}

/** Expand only known built-in slash syntax. Visible history keeps the original command. */
export function expandMediaCommand(input: string): string | null {
  const match = SLASH_MEDIA.exec(input.trim());
  if (!match) return null;
  const kind = match[1].toLowerCase() as GeneratedMediaKind;
  const request = (match[2] ?? '').trim();
  if (!request) return null;
  const name = kind === 'image' ? 'image' : kind === 'video' ? 'video' : 'audio';
  return [
    'Create ' + name + ' media for this request: ' + request,
    'Use the media generation tools available to this agent under the existing permissions and safety checks.',
    'Return the real generated file path or HTTPS result URL as a Markdown link; for images use Markdown image syntax.',
    'Never claim a file was generated when the tool failed or is unavailable.',
  ].join('\n');
}

function mediaKindForPath(source: string): GeneratedMediaKind | null {
  const extension = MEDIA_EXTENSION.exec(source.trim())?.[1]?.toLowerCase();
  if (!extension) return null;
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'].includes(extension)) return 'image';
  if (['mp4', 'webm', 'mov'].includes(extension)) return 'video';
  return 'audio';
}

/** Only explicit, extension-checked media references; never execute tool-output markup. */
export function extractGeneratedMediaReferences(content: string): GeneratedMediaReference[] {
  if (content.length > 120_000) return [];
  const found = new Map<string, GeneratedMediaReference>();
  const add = (raw: string): void => {
    const source = raw.trim().replace(/^<|>$/g, '');
    const kind = mediaKindForPath(source);
    if (!kind || found.size >= MAX_REFERENCES) return;
    const remote = /^https:\/\//i.test(source);
    const local = /^(?:[a-z]:[\\/]|\/)(?!\/)/i.test(source);
    if (!remote && !local) return;
    if ([...source].some((char) => char.charCodeAt(0) < 32 || '<>"\''.includes(char)) || source.length > 2048) return;
    found.set(source, { kind, source, remote });
  };
  for (const match of content.matchAll(/!?\[[^\]\n]*\]\((<?[^)\n]+>?)\)/g)) add(match[1]);
  for (const match of content.matchAll(/(?:https:\/\/[^\s<>"')]+|[a-z]:[\\/][^\s<>"']+|\/[^\s<>"']+)/gi)) {
    add(match[0].replace(/[.,;:]+$/, ''));
  }
  return [...found.values()];
}