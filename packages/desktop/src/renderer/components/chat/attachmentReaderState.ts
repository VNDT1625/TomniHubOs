/** Persist only small reader preferences and relative position, never file content or raw paths. */
export type SavedQuickViewReader = Readonly<{
  version: 2;
  fontScale: number;
  query: string;
  outlineOpen: boolean;
  collapsedTitles: readonly string[];
  scrollTop: number;
  offset: number;
  updatedAt: number;
}>;
const PREFIX = 'tomni.quickview.reader.v2.';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Stable hashed UI key; raw absolute filesystem paths are not written to storage. */
export const readerStateKey = (identity: string): string => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < identity.length; i++) {
    hash ^= identity.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return PREFIX + (hash >>> 0).toString(16).padStart(8, '0');
};

const valid = (value: unknown): value is SavedQuickViewReader => {
  if (!value || typeof value !== 'object') return false;
  const state = value as Partial<SavedQuickViewReader>;
  return state.version === 2 && typeof state.fontScale === 'number' && state.fontScale >= 0.8 &&
    state.fontScale <= 1.5 && typeof state.query === 'string' && state.query.length <= 120 &&
    typeof state.outlineOpen === 'boolean' && Array.isArray(state.collapsedTitles) &&
    state.collapsedTitles.length <= 200 && state.collapsedTitles.every((item) => typeof item === 'string' && item.length <= 180) &&
    typeof state.scrollTop === 'number' && state.scrollTop >= 0 && Number.isFinite(state.scrollTop) &&
    typeof state.offset === 'number' && Number.isSafeInteger(state.offset) && state.offset >= 0 &&
    typeof state.updatedAt === 'number' && Date.now() - state.updatedAt < MAX_AGE_MS;
};
export const readQuickViewReaderState = (identity?: string): SavedQuickViewReader | undefined => {
  if (!identity || typeof localStorage === 'undefined') return undefined;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(readerStateKey(identity)) ?? 'null');
    return valid(stored) ? stored : undefined;
  } catch { return undefined; }
};
export const saveQuickViewReaderState = (identity: string | undefined,
  state: Omit<SavedQuickViewReader, 'version' | 'updatedAt'>): void => {
  if (!identity || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(readerStateKey(identity), JSON.stringify({
      version: 2, ...state, updatedAt: Date.now(),
    }));
  } catch { /* persistence is best-effort; preview stays usable */ }
};
