import type { RealtimeEntry, RealtimeNewsSource } from '@/common/types/platform/realtimeContent';

export type WebsiteFetch = (url: string, init?: RequestInit) => Promise<Response>;
const MAX_CONTENT = 1_048_576;
const MAX_STORIES = 24;
const clean = (value: string, limit = 600): string =>
  value
    .replace(/<!\[CDATA\[/gu, ' ')
    .replace(/\]\]>/gu, ' ')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&#x27;/giu, "'")
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, limit);

export const safeWebsiteUrl = (input: unknown): string | undefined => {
  if (typeof input !== 'string' || !input.length || input.length > 2048) return undefined;
  try {
    const u = new URL(input);
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.port ||
      u.hash ||
      u.hostname.length > 253 ||
      !u.hostname.includes('.') ||
      /^\d+\.\d+\.\d+\.\d+$/u.test(u.hostname) ||
      u.hostname.includes(':') ||
      u.hostname === 'localhost' ||
      u.hostname.endsWith('.local') ||
      u.hostname.endsWith('.internal') ||
      /\/(?:\.git|\.env|admin|login|wp-admin)(?:\/|$)/iu.test(u.pathname)
    )
      return undefined;
    return u.href;
  } catch {
    return undefined;
  }
};
export const validNewsSource = (input: unknown): RealtimeNewsSource | undefined => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const item = input as Record<string, unknown>;
  if (
    Object.keys(item).some((key) => !['id', 'title', 'url', 'mode'].includes(key)) ||
    typeof item.id !== 'string' ||
    !/^[\w.:-]{1,180}$/u.test(item.id) ||
    typeof item.title !== 'string' ||
    !item.title.trim() ||
    item.title.length > 120 ||
    (item.mode !== 'feed' && item.mode !== 'wordpress' && item.mode !== 'html')
  )
    return undefined;
  const url = safeWebsiteUrl(item.url);
  return url ? { id: item.id, title: item.title.trim(), url, mode: item.mode } : undefined;
};
const httpsFetch = async (fetchRemote: WebsiteFetch, url: string, accept: string): Promise<Response> => {
  if (!safeWebsiteUrl(url)) throw new Error('INVALID');
  const response = await fetchRemote(url, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Accept: accept,
      'User-Agent': 'TomniHubOS-Realtime/1.0',
    },
  });
  if (response.status === 403 || response.status === 429) throw new Error('RATE_LIMITED');
  if (!response.ok) throw new Error('OFFLINE');
  return response;
};
const boundedText = async (response: Response): Promise<string> => {
  const content = await response.text(); // Production pinned transport enforces the 1MB byte limit.
  if (content.length > MAX_CONTENT) throw new Error('UNAVAILABLE');
  return content;
};
const tag = (fragment: string, name: string): string =>
  new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'iu').exec(fragment)?.[1] ?? '';
const absolute = (candidate: string, base: string): string | undefined => {
  try {
    return safeWebsiteUrl(new URL(candidate, base).href);
  } catch {
    return undefined;
  }
};
const feedMarker = (raw: string): boolean => /<(?:rss|rdf:RDF|feed)(?:\s|>)/iu.test(raw.slice(0, 2500));
export const readSyndicationFeed = (raw: string, source: RealtimeNewsSource): RealtimeEntry[] => {
  if (!feedMarker(raw)) return [];
  const fragments = [
    ...raw.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/giu),
    ...raw.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/giu),
  ];
  return fragments.slice(0, MAX_STORIES).flatMap((match): RealtimeEntry[] => {
    const body = match[1] ?? '';
    const title = clean(tag(body, 'title'), 180);
    const link = tag(body, 'link').trim() || /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?\s*>/iu.exec(body)?.[1] || '';
    const url = absolute(link, source.url);
    if (!title || !url) return [];
    return [
      {
        id: url,
        title,
        url,
        sourceLabel: source.title,
        description: clean(tag(body, 'description') || tag(body, 'summary') || tag(body, 'content'), 600),
        publishedAt: clean(tag(body, 'pubDate') || tag(body, 'published') || tag(body, 'updated'), 80),
      },
    ];
  });
};

/** Conservative robots.txt check. HTML fallback denies if robots rules cannot be read. */
export const permittedByRobots = (raw: string, path: string): boolean => {
  const lines = raw.split(/\r?\n/u);
  let applies = false;
  let matchingLength = -1;
  let result = true;
  for (const value of lines) {
    const line = value.split('#')[0]?.trim() ?? '';
    if (!line) continue;
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const text = line.slice(separator + 1).trim();
    if (key === 'user-agent') {
      applies = text === '*' || text.toLowerCase() === 'tomnihubos-realtime';
      continue;
    }
    if (!applies || (key !== 'allow' && key !== 'disallow') || !text) continue;
    const normalized = text.replace(/\*.*$/u, '');
    if (path.startsWith(normalized) && normalized.length >= matchingLength) {
      matchingLength = normalized.length;
      result = key === 'allow';
    }
  }
  return result;
};
export const assertCrawlPermitted = async (fetchRemote: WebsiteFetch, url: string): Promise<void> => {
  const site = new URL(url);
  const robots = await httpsFetch(fetchRemote, `${site.origin}/robots.txt`, 'text/plain');
  const body = await boundedText(robots);
  if (!permittedByRobots(body, site.pathname || '/')) throw new Error('DENIED');
};

/** Only same-host, public article links inside article cards are indexed; no scripted DOM. */
export const readPublicHtmlHeadlines = (html: string, source: RealtimeNewsSource): RealtimeEntry[] => {
  const pieces = [...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/giu)].slice(0, 60);
  const items: RealtimeEntry[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    const body = piece[1] ?? '';
    const anchor = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/giu;
    for (const found of body.matchAll(anchor)) {
      const candidate = absolute(found[1] ?? '', source.url);
      if (
        !candidate ||
        new URL(candidate).hostname !== new URL(source.url).hostname ||
        candidate === source.url ||
        seen.has(candidate)
      )
        continue;
      const heading = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/iu.exec(body)?.[1] ?? found[2] ?? '';
      const title = clean(heading, 180);
      if (title.length < 12) continue;
      seen.add(candidate);
      items.push({
        id: candidate,
        title,
        url: candidate,
        sourceLabel: source.title,
        description: clean(/<p\b[^>]*>([\s\S]*?)<\/p>/iu.exec(body)?.[1] ?? ''),
      });
      break;
    }
    if (items.length >= MAX_STORIES) break;
  }
  return items;
};
export const readWordPressPosts = (raw: unknown, source: RealtimeNewsSource): RealtimeEntry[] => {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_STORIES).flatMap((value): RealtimeEntry[] => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const item = value as Record<string, unknown>;
    const titleObject = item.title && typeof item.title === 'object' ? (item.title as Record<string, unknown>) : {};
    const excerptObject =
      item.excerpt && typeof item.excerpt === 'object' ? (item.excerpt as Record<string, unknown>) : {};
    const title = typeof titleObject.rendered === 'string' ? clean(titleObject.rendered, 180) : '';
    const url = typeof item.link === 'string' ? absolute(item.link, source.url) : undefined;
    if (!title || !url || (item.status && item.status !== 'publish')) return [];
    return [
      {
        id: url,
        url,
        title,
        sourceLabel: source.title,
        description: typeof excerptObject.rendered === 'string' ? clean(excerptObject.rendered, 600) : '',
        publishedAt: typeof item.date === 'string' ? item.date.slice(0, 80) : '',
      },
    ];
  });
};
export const readTrackedWebsite = async (
  source: RealtimeNewsSource,
  fetchRemote: WebsiteFetch
): Promise<RealtimeEntry[]> => {
  if (!validNewsSource(source)) throw new Error('INVALID');
  if (source.mode === 'html') await assertCrawlPermitted(fetchRemote, source.url);
  const response = await httpsFetch(
    fetchRemote,
    source.url,
    source.mode === 'feed'
      ? 'application/rss+xml, application/atom+xml, application/xml, text/xml'
      : source.mode === 'wordpress'
        ? 'application/json'
        : 'text/html'
  );
  const body = await boundedText(response);
  if (source.mode === 'feed') return readSyndicationFeed(body, source);
  if (source.mode === 'wordpress') {
    try {
      return readWordPressPosts(JSON.parse(body) as unknown, source);
    } catch {
      throw new Error('UNAVAILABLE');
    }
  }
  const mime = response.headers.get('content-type') ?? '';
  if (mime && !mime.includes('text/html')) throw new Error('UNAVAILABLE');
  return readPublicHtmlHeadlines(body, source);
};
export const discoverTrackedWebsite = async (url: string, fetchRemote: WebsiteFetch): Promise<RealtimeNewsSource> => {
  const safe = safeWebsiteUrl(url);
  if (!safe) throw new Error('INVALID');
  const original = new URL(safe);
  const origin = original.origin;
  const id = `website:${original.hostname.replace(/[^a-z0-9.-]/giu, '')}:${original.pathname.replace(/[^a-z0-9]/giu, '').slice(0, 60)}`;
  const title = original.hostname.replace(/^www\./u, '');
  const candidate = (feedUrl: string): RealtimeNewsSource => ({ id, title, url: feedUrl, mode: 'feed' });
  let html: string | undefined;
  try {
    const response = await httpsFetch(fetchRemote, safe, 'text/html, application/rss+xml, application/atom+xml');
    const body = await boundedText(response);
    if (feedMarker(body)) return candidate(safe);
    if ((response.headers.get('content-type') ?? '').includes('html') || /<html\b/iu.test(body)) html = body;
  } catch {
    /* Discover known feed routes even if the homepage rejects a crawler. */
  }
  const discovered: string[] = [];
  for (const match of (html ?? '').matchAll(/<link\b[^>]*>/giu)) {
    const tagText = match[0];
    if (!/rel=["'][^"']*alternate/iu.test(tagText) || !/type=["']application\/(?:rss|atom)\+xml/iu.test(tagText))
      continue;
    const href = /href=["']([^"']+)["']/iu.exec(tagText)?.[1];
    if (href) {
      const candidateUrl = absolute(href, safe);
      if (candidateUrl) discovered.push(candidateUrl);
    }
  }
  discovered.push(`${origin}/feed/`, `${origin}/rss/`, `${origin}/feed.xml`);
  const feedChecks = await Promise.allSettled(
    [...new Set(discovered)].map(async (feedUrl) => {
      const response = await httpsFetch(
        fetchRemote,
        feedUrl,
        'application/rss+xml, application/atom+xml, application/xml'
      );
      return feedMarker(await boundedText(response)) ? feedUrl : undefined;
    })
  );
  for (const result of feedChecks) {
    if (result.status === 'fulfilled' && result.value) return candidate(result.value);
  }
  const apiUrl = `${origin}/wp-json/wp/v2/posts?per_page=20&_fields=date,link,title,excerpt,status`;
  try {
    const response = await httpsFetch(fetchRemote, apiUrl, 'application/json');
    const raw = await boundedText(response);
    const wordpressSource = { id, title, url: apiUrl, mode: 'wordpress' } as const;
    if (readWordPressPosts(JSON.parse(raw) as unknown, wordpressSource).length > 0) return wordpressSource;
  } catch {
    /* The public API is optional; never use private credentials. */
  }
  if (!html) throw new Error('UNAVAILABLE');
  await assertCrawlPermitted(fetchRemote, safe);
  const source = { id, title, url: safe, mode: 'html' } as const;
  if (readPublicHtmlHeadlines(html, source).length === 0) throw new Error('UNAVAILABLE');
  return source;
};
