/**
 * Local translation experiment: Chrome's on-device Translator API only.
 * Never sends content to an AI model, HTTP endpoint, or third-party translation service.
 * The runtime is feature-detected; Electron may not provide this browser API.
 * No model download occurs without an explicit user action.
 */
export type LocalTranslationState = 'available' | 'download-required' | 'unavailable';
type LanguagePair = Readonly<{ sourceLanguage: 'en'; targetLanguage: 'vi' }>;
type TranslatorInstance = { translate(text: string): Promise<string>; destroy?: () => void };
type BrowserTranslator = {
  availability(pair: LanguagePair): Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>;
  create(
    options: LanguagePair & {
      monitor?: (monitor: { addEventListener: (name: string, cb: () => void) => void }) => void;
    }
  ): Promise<TranslatorInstance>;
};
const PAIR: LanguagePair = { sourceLanguage: 'en', targetLanguage: 'vi' };
const CACHE_MAX = 300;
const CACHE_KEY = 'tomni.realtime.localTranslation.v1';
const version = 'en-vi-on-device-v1';
const cache = new Map<string, { source: string; result: string }>();
let engine: TranslatorInstance | undefined;
let booting: Promise<TranslatorInstance> | undefined;
let availabilityCheck: Promise<Awaited<ReturnType<BrowserTranslator['availability']>>> | undefined;
let availabilityAt = 0;
/** Electron 37 exposes the API but its language-pack availability may never settle. */
const bounded = <T>(work: Promise<T>, milliseconds: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('LOCAL_TRANSLATION_TIMEOUT')), milliseconds);
    void work.then(
      (result) => {
        window.clearTimeout(timeout);
        resolve(result);
      },
      (error: unknown) => {
        window.clearTimeout(timeout);
        reject(error);
      }
    );
  });
const availability = (api: BrowserTranslator): Promise<Awaited<ReturnType<BrowserTranslator['availability']>>> => {
  if (!availabilityCheck || Date.now() - availabilityAt > 60_000) {
    availabilityAt = Date.now();
    const check = bounded(api.availability(PAIR), 4_000);
    availabilityCheck = check;
    void check.catch(() => {
      if (availabilityCheck === check) availabilityCheck = undefined;
    });
  }
  return availabilityCheck;
};

const getBrowserTranslator = (): BrowserTranslator | undefined => {
  // Chrome exposes Translator on the window, but this is not guaranteed in Electron.
  const candidate = (window as unknown as { Translator?: BrowserTranslator }).Translator;
  return candidate && typeof candidate.availability === 'function' && typeof candidate.create === 'function'
    ? candidate
    : undefined;
};
const hash = (value: string): string => {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619) >>> 0;
  return h.toString(16);
};
const cacheId = (source: string): string => `${version}:${hash(source)}`;
const readCache = (source: string): string | undefined => {
  const key = cacheId(source);
  const hit = cache.get(key);
  if (hit?.source === source) return hit.result;
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw || raw.length > 250_000) return undefined;
    const values = JSON.parse(raw) as unknown;
    if (!Array.isArray(values)) return undefined;
    for (const entry of values.slice(0, CACHE_MAX)) {
      if (
        !Array.isArray(entry) ||
        typeof entry[0] !== 'string' ||
        typeof entry[1] !== 'string' ||
        typeof entry[2] !== 'string'
      )
        continue;
      cache.set(entry[0], { source: entry[1], result: entry[2] });
    }
  } catch {
    /* Cache is optional. */
  }
  return cache.get(key)?.source === source ? cache.get(key)?.result : undefined;
};
const saveCache = (source: string, result: string): void => {
  if (!result || result === source || source.length > 1_000 || result.length > 3_000) return;
  const key = cacheId(source);
  cache.delete(key);
  cache.set(key, { source, result });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  try {
    window.localStorage.setItem(
      CACHE_KEY,
      JSON.stringify(
        [...cache.entries()]
          .filter(([, item]) => item.source.length < 1_000)
          .map(([id, item]) => [id, item.source, item.result])
      )
    );
  } catch {
    /* Persistent cache is best effort. */
  }
};
export const isLikelyEnglish = (value: string): boolean => {
  const text = value.trim();
  if (text.length < 4 || /[À-ỹ]/u.test(text)) return false;
  const words = text.match(/[a-z]{2,}/giu) ?? [];
  return words.length >= 2 && /[a-z]/iu.test(text);
};
export const localTranslationState = async (): Promise<LocalTranslationState> => {
  if (engine) return 'available';
  const api = getBrowserTranslator();
  if (!api) return 'unavailable';
  try {
    const status = await availability(api);
    return status === 'available'
      ? 'available'
      : status === 'downloadable' || status === 'downloading'
        ? 'download-required'
        : 'unavailable';
  } catch {
    return 'unavailable';
  }
};
const initialize = (api: BrowserTranslator): Promise<TranslatorInstance> => {
  if (booting) return booting;
  const promise = bounded(api.create(PAIR), 60_000).then((created) => {
    engine = created;
    return created;
  });
  booting = promise;
  void promise
    .finally(() => {
      booting = undefined;
    })
    .catch((): void => {});
  return promise;
};
/** User gesture: explicitly consent to install a free language pack when Chromium offers one. */
export const enableLocalLanguagePack = async (): Promise<boolean> => {
  const api = getBrowserTranslator();
  if (!api) return false;
  try {
    if ((await availability(api)) === 'unavailable') return false;
    await initialize(api);
    availabilityCheck = undefined;
    return true;
  } catch {
    return false;
  }
};
export const translateLocally = async (text: string): Promise<string | undefined> => {
  if (!isLikelyEnglish(text) || text.length > 1_000) return undefined;
  const hit = readCache(text);
  if (hit) return hit;
  const api = getBrowserTranslator();
  if (!api) return undefined;
  try {
    if (!engine) {
      // Readiness check never authorizes a background language pack download.
      if ((await availability(api)) !== 'available') return undefined;
      await initialize(api);
    }
    const result = (await bounded(engine!.translate(text), 20_000)).trim();
    if (!result || result === text) return undefined;
    saveCache(text, result);
    return result;
  } catch {
    return undefined;
  }
};
export const resetLocalTranslationForTests = (): void => {
  engine?.destroy?.();
  engine = undefined;
  booting = undefined;
  cache.clear();
  availabilityCheck = undefined;
  availabilityAt = 0;
};
