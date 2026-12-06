import { DEFAULT_REALTIME_NEWS_SOURCES, type RealtimeNewsSource } from '@/common/types/platform/realtimeContent';

export type FollowedNewsSource = Readonly<{ source: RealtimeNewsSource; enabled: boolean; preset: boolean }>;
const KEY = 'tomni.realtime.followedNewsSources.v1';
export const NEWS_SOURCES_CHANGED = 'tomni-realtime-news-sources-changed';

const isSafeSource = (input: unknown): input is RealtimeNewsSource => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const source = input as Record<string, unknown>;
  if (
    typeof source.id !== 'string' ||
    !/^[\w.:-]{1,180}$/u.test(source.id) ||
    typeof source.title !== 'string' ||
    source.title.length < 1 ||
    source.title.length > 120 ||
    typeof source.url !== 'string' ||
    source.url.length > 2048 ||
    (source.mode !== 'feed' && source.mode !== 'wordpress' && source.mode !== 'html')
  )
    return false;
  try {
    const url = new URL(source.url);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.hostname.includes('.') &&
      !url.hostname.includes(':') &&
      !url.hash
    );
  } catch {
    return false;
  }
};

/** Defaults are always present on first launch, but explicit off selections persist. */
export const readFollowedNewsSources = (): FollowedNewsSource[] => {
  const defaults = DEFAULT_REALTIME_NEWS_SOURCES.map((source) => ({ source, enabled: true, preset: true }));
  let raw: unknown;
  try {
    raw = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as unknown;
  } catch {
    return defaults;
  }
  if (!Array.isArray(raw)) return defaults;
    const choices = new Map<string, FollowedNewsSource>();
  for (const input of raw.slice(0, 24)) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) continue;
    const record = input as Record<string, unknown>;
    const source = record.source;
    if (!isSafeSource(source) || typeof record.enabled !== 'boolean') continue;
    const preset = DEFAULT_REALTIME_NEWS_SOURCES.find((item) => item.id === source.id);
    if (preset) choices.set(preset.id, { source: preset, enabled: record.enabled, preset: true });
        else if (source.id.startsWith('website:') && [...choices.values()].filter(item => !item.preset).length < 16 - defaults.length) {
      choices.set(source.id, { source, enabled: record.enabled, preset: false });
    }
  }
    for (const entry of defaults) if (!choices.has(entry.source.id)) choices.set(entry.source.id, entry);
  return [...choices.values()].slice(0, 16);
};
export const saveFollowedNewsSources = (items: readonly FollowedNewsSource[]): void => {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(items.slice(0, 16)));
    window.dispatchEvent(new Event(NEWS_SOURCES_CHANGED));
  } catch {
    /* Storage unavailable: keep session-level state in the component. */
  }
};
/** Move one source to another source's existing slot, retaining enabled/preset flags. */
export function moveFollowedNewsSource(items: readonly FollowedNewsSource[], fromId: string, toId: string): FollowedNewsSource[] {
  const next = [...items];
  const from = next.findIndex(item => item.source.id === fromId);
  const to = next.findIndex(item => item.source.id === toId);
  if (from < 0 || to < 0 || from === to) return next;
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
export const enabledNewsSources = (items: readonly FollowedNewsSource[]): RealtimeNewsSource[] =>
  items.filter((item) => item.enabled).map((item) => item.source);
