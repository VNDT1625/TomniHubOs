/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */
/** Accept only ordinary first-party video watch links returned by the
 * existing public search provider. Never use metadata URLs as iframe src.
 */
export type VideoSearchResult = Readonly<{
  provider: 'youtube' | 'vimeo'; id: string; title: string; snippet: string; watchUrl: string;
}>;
export const parseVideoSearchLink = (value: string): { provider: 'youtube' | 'vimeo'; id: string } | null => {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/u, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (host === 'youtu.be') {
      const id = url.pathname.slice(1);
      return /^[a-zA-Z0-9_-]{11}$/u.test(id) ? { provider: 'youtube', id } : null;
    }
    if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
      const id = url.pathname === '/watch' ? url.searchParams.get('v') :
        url.pathname.startsWith('/shorts/') ? url.pathname.slice(8) : null;
      return id && /^[a-zA-Z0-9_-]{11}$/u.test(id) ? { provider: 'youtube', id } : null;
    }
    if (host === 'vimeo.com' || host === 'www.vimeo.com') {
      const id = url.pathname.slice(1);
      return /^\d{5,12}$/u.test(id) ? { provider: 'vimeo', id } : null;
    }
    return null;
  } catch { return null; }
};
export const normalizeVideoResults = (
  candidates: readonly Readonly<{ url: string; title: string; snippet: string }>[],
  limit: number
): VideoSearchResult[] => {
  const found: VideoSearchResult[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    const parsed = parseVideoSearchLink(item.url);
    if (!parsed || seen.has(parsed.provider + parsed.id)) continue;
    seen.add(parsed.provider + parsed.id);
    found.push({ ...parsed, title: item.title.slice(0, 160), snippet: item.snippet.slice(0, 700),
      watchUrl: parsed.provider === 'youtube' ? `https://www.youtube.com/watch?v=${parsed.id}` :
        `https://vimeo.com/${parsed.id}` });
    if (found.length >= limit) break;
  }
  return found;
};
