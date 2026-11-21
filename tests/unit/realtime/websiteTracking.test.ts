import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_REALTIME_NEWS_SOURCES } from '../../../packages/desktop/src/common/types/platform/realtimeContent';
import {
  discoverTrackedWebsite,
  permittedByRobots,
  readTrackedWebsite,
  readSyndicationFeed,
  readWordPressPosts,
  safeWebsiteUrl,
} from '../../../packages/desktop/src/process/services/realtime/websiteTracking';

const fixture =
  '<rss version="2.0"><channel><item><title>New funding &amp; technology launch</title>' +
  '<link>https://techcrunch.com/2026/10/17/new-startup/</link>' +
  '<description><![CDATA[Hello <b>world</b> funding!]]></description><pubDate>Sat, 17 Oct 2026 00:00:00 GMT</pubDate>' +
  '</item></channel></rss>';
describe('Realtime website tracking', () => {
  it('ships visible defaults but rejects private IPs, ports, credentials and non-HTTPS URLs', () => {
    expect(DEFAULT_REALTIME_NEWS_SOURCES).toHaveLength(5);
    for (const value of [
      'http://techcrunch.com',
      'https://127.0.0.1/private',
      'https://localhost/',
      'https://internal.local/',
      'https://techcrunch.com:444/',
      'https://username@techcrunch.com/',
      'https://techcrunch.com/.git/config',
    ])
      expect(safeWebsiteUrl(value)).toBeUndefined();
    expect(safeWebsiteUrl('https://techcrunch.com')).toBe('https://techcrunch.com/');
  });
  it('discovers TechCrunch RSS through the public feed route and preserves its true source', async () => {
    const fetchRemote = vi.fn(async (url: string) =>
      url === 'https://techcrunch.com/feed/'
        ? new Response(fixture, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
        : new Response('<html><head></head></html>', { status: 200, headers: { 'content-type': 'text/html' } })
    );
    const source = await discoverTrackedWebsite('https://techcrunch.com', fetchRemote);
    expect(source).toMatchObject({ mode: 'feed', title: 'techcrunch.com', url: 'https://techcrunch.com/feed/' });
    expect((await readTrackedWebsite(source, fetchRemote))[0]).toMatchObject({
      title: 'New funding & technology launch',
      description: 'Hello world funding!',
      url: 'https://techcrunch.com/2026/10/17/new-startup/',
    });
    expect(fetchRemote).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'manual' }));
  });
  it('parses Atom entries with HTTPS article links', () => {
    const source = { id: 'atom', title: 'Atom publisher', url: 'https://example.com/feed', mode: 'feed' } as const;
    const xml =
      '<feed xmlns="http://www.w3.org/2005/Atom"><entry>' +
      '<title>Public science research update</title><link href="https://example.com/story"/>' +
      '<summary>A summary of this update</summary></entry></feed>';
    expect(readSyndicationFeed(xml, source)[0]?.url).toBe('https://example.com/story');
  });
  it('detects a public WordPress API when no RSS feed is available', async () => {
    const posts = [
      {
        link: 'https://example.org/public-story',
        date: '2026-10-17',
        status: 'publish',
        title: { rendered: 'A meaningful public research update' },
        excerpt: { rendered: '<p>Verified publisher text</p>' },
      },
    ];
    const fetchRemote = vi.fn(async (url: string) =>
      url.includes('/wp-json/wp/v2/posts')
        ? new Response(JSON.stringify(posts), { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response('<html><head></head></html>', { status: 200, headers: { 'content-type': 'text/html' } })
    );
    const result = await discoverTrackedWebsite('https://example.org', fetchRemote);
    expect(result.mode).toBe('wordpress');
    expect(readWordPressPosts(posts, result)[0]?.title).toBe('A meaningful public research update');
    expect((await readTrackedWebsite(result, fetchRemote))[0]?.url).toBe('https://example.org/public-story');
  });
  it('honors robots disallow for HTML fallback and never fetches prohibited HTML', async () => {
    expect(permittedByRobots('User-agent: *\nDisallow: /news\nAllow: /news/public', '/news/private')).toBe(false);
    const source = { id: 'website:test', title: 'Site', url: 'https://example.com/news', mode: 'html' } as const;
    const fetchRemote = vi.fn(async () => new Response('User-agent: *\nDisallow: /news', { status: 200 }));
    await expect(readTrackedWebsite(source, fetchRemote)).rejects.toThrow('DENIED');
    expect(fetchRemote).toHaveBeenCalledTimes(1);
  });
  it('reads only same-host article anchors in permitted public HTML', async () => {
    const source = { id: 'website:test', title: 'Site', url: 'https://example.com/', mode: 'html' } as const;
    const html =
      '<article><h2>Public breakthrough in open research</h2>' +
      '<a href="https://example.com/story-1">Read more</a><p>Fresh news</p></article>' +
      '<article><h2>Adversarial cross-host redirect</h2><a href="https://evil.test/">Other</a></article>';
    const fetched: string[] = [];
    const items = await readTrackedWebsite(source, async (url) => {
      fetched.push(url);
      return new Response(url.endsWith('robots.txt') ? 'User-agent: *\nAllow: /' : html, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    });
    expect(fetched).toEqual(['https://example.com/robots.txt', 'https://example.com/']);
    expect(items).toHaveLength(1);
    expect(items[0]?.url).toBe('https://example.com/story-1');
  });
});
