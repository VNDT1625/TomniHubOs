import { useEffect, useSyncExternalStore } from 'react';
import type {
  RealtimeCity,
  RealtimeMarketRange,
  RealtimeHuggingFaceKind,
  RealtimeTrendingPeriod,
  RealtimeEntry,
  RealtimeReadResult,
  RealtimeSource,
  RealtimeNewsSource,
} from '@/common/types/platform/realtimeContent';

export type RealtimeState = Readonly<{
  status: 'idle' | 'loading' | 'ready' | 'error';
  items: readonly RealtimeEntry[];
  updatedAt?: string;
  error?: string;
}>;
const INITIAL: RealtimeState = { status: 'idle', items: [] };
const TTL = 300_000;
type CacheEntry = {
  state: RealtimeState;
  listeners: Set<() => void>;
  inflight?: Promise<void>;
  nextRefresh: number;
};
const records = new Map<string, CacheEntry>();
const MAX_INACTIVE_CACHE = 32;
const trimInactive = (): void => {
  const inactive = [...records].filter(([, record]) => record.listeners.size === 0 && !record.inflight);
  for (const [key] of inactive.slice(0, Math.max(0, inactive.length - MAX_INACTIVE_CACHE))) records.delete(key);
};
// Source order is a presentation preference, not a different crawl request.
const newsConfigKey = (sources?: readonly RealtimeNewsSource[]) =>
  sources ? JSON.stringify([...sources].sort((a,b)=>a.id.localeCompare(b.id))) : '';
const keyFor = (
  source: RealtimeSource,
  city?: RealtimeCity,
  range?: RealtimeMarketRange,
  kind?: RealtimeHuggingFaceKind,
  trend?: RealtimeTrendingPeriod,
  newsSources?: readonly RealtimeNewsSource[]
): string =>
  `${source}:${city ?? ''}:${range ?? ''}:${kind ?? ''}:${trend ?? ''}:${newsConfigKey(newsSources)}`;
const entryFor = (key: string): CacheEntry => {
  let entry = records.get(key);
  if (!entry) {
    entry = { state: INITIAL, listeners: new Set(), nextRefresh: 0 };
    records.set(key, entry);
  }
  return entry;
};
const emit = (entry: CacheEntry, state: RealtimeState): void => {
  entry.state = state;
  entry.listeners.forEach((notify) => notify());
};
const failCode = (result: RealtimeReadResult): string => ('code' in result ? result.code : '');
export const refreshRealtime = (
  source: RealtimeSource,
  city?: RealtimeCity,
  force = false,
  range?: RealtimeMarketRange,
  kind?: RealtimeHuggingFaceKind,
  trend?: RealtimeTrendingPeriod,
  newsSources?: readonly RealtimeNewsSource[]
): Promise<void> => {
  const entry = entryFor(keyFor(source, city, range, kind, trend, newsSources));
  if (entry.inflight) return entry.inflight;
  if (!force && entry.nextRefresh > Date.now()) return Promise.resolve();
  emit(entry, { ...entry.state, status: entry.state.items.length > 0 ? 'ready' : 'loading', error: undefined });
  const request = window.electronAPI?.realtimeContent?.read;
  const job = (async () => {
    let result: RealtimeReadResult;
    try {
      result = request
        ? await request({
            source,
            ...(city ? { city } : {}),
            ...(range ? { range } : {}),
            ...(force ? { force: true } : {}),
            ...(kind ? { kind } : {}),
            ...(trend ? { trend } : {}),
            ...(newsSources ? { newsSources } : {}),
          })
        : { ok: false, code: 'UNAVAILABLE' };
    } catch {
      result = { ok: false, code: 'OFFLINE' };
    }
    entry.nextRefresh = Date.now() + (result.ok ? TTL : 60_000);
    if (result.ok) {
      emit(entry, { status: 'ready', items: result.items, updatedAt: result.updatedAt });
    } else {
            const code = failCode(result);
      // Permission failures must never keep previously admitted content visible.
      const retain = code !== 'DENIED' && code !== 'INVALID' && code !== 'UNAVAILABLE';
      emit(entry, {
        status: 'error',
        items: retain ? entry.state.items : [],
        updatedAt: retain ? entry.state.updatedAt : undefined,
        error: code,
      });
    }
  })();
  entry.inflight = job;
  void job.finally(() => {
        entry.inflight = undefined;
    trimInactive();
  });
  return job;
};
/** One shared renderer cache per source: rail widgets and centre views see the same verified Main response. */
export const useRealtimeSource = (
  source: RealtimeSource,
  city?: RealtimeCity,
  range?: RealtimeMarketRange,
  kind?: RealtimeHuggingFaceKind,
  trend?: RealtimeTrendingPeriod,
  newsSources?: readonly RealtimeNewsSource[]
): RealtimeState => {
  const configKey = newsConfigKey(newsSources);
  const key = keyFor(source, city, range, kind, trend, newsSources);
  const state = useSyncExternalStore(
    (notify) => {
      const entry = entryFor(key);
      entry.listeners.add(notify);
      return () => {
        entry.listeners.delete(notify);
      };
    },
    () => entryFor(key).state,
    () => INITIAL
  );
  useEffect(() => {
    void refreshRealtime(source, city, false, range, kind, trend, newsSources);
        const refreshVisible = (): void => {
      if (document.visibilityState !== 'hidden') void refreshRealtime(source, city, false, range, kind, trend, newsSources);
    };
    const interval = window.setInterval(refreshVisible, 60_000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', refreshVisible); };
  }, [source, city, range, kind, trend, configKey]);
  return state;
};
