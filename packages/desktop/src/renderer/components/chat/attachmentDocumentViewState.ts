import { readerStateKey } from './attachmentReaderState';

/** Only view preferences, never document content, searches or a raw filesystem path. */
export type DocumentViewState = Readonly<{ page: number; zoom: number; query: string; scrollTop?: number }>;
const DEFAULT: DocumentViewState = { page: 1, zoom: 100, query: '' };
const keyFor = (identity: string): string => readerStateKey(identity + ':office-pdf-view');
export const loadDocumentViewState = (identity?: string): DocumentViewState => {
  if (!identity || typeof localStorage === 'undefined') return DEFAULT;
  try {
    const state = JSON.parse(localStorage.getItem(keyFor(identity)) ?? 'null') as Partial<DocumentViewState> | null;
    if (!state || !Number.isSafeInteger(state.page) || state.page! < 1 || state.page! > 100000 ||
      !Number.isInteger(state.zoom) || state.zoom! < 50 || state.zoom! > 200 ||
            typeof state.query !== 'string' || state.query.length > 120 ||
      (state.scrollTop !== undefined && (!Number.isFinite(state.scrollTop) || state.scrollTop < 0))) return DEFAULT;
        return { page: state.page!, zoom: state.zoom!, query: state.query, scrollTop: state.scrollTop ?? 0 };
  } catch { return DEFAULT; }
};
export const saveDocumentViewState = (identity: string | undefined, state: DocumentViewState): void => {
  if (!identity || typeof localStorage === 'undefined') return;
  try { localStorage.setItem(keyFor(identity), JSON.stringify(state)); } catch { /* optional preference */ }
};
