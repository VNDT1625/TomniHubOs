/** Narrow, read-only Realtime IPC contract. No renderer-provided URLs or arbitrary API operations. */
export const REALTIME_CONTENT_CHANNEL = 'realtime-content.read' as const;
export const REALTIME_ARTICLE_CHANNEL = 'realtime-content.article' as const;
export const REALTIME_DISCOVER_CHANNEL = 'realtime-content.discover' as const;
/** User-chosen RSS/Atom feed or publicly crawlable homepage, never an executable plugin. */
export type RealtimeNewsSource = Readonly<{ id: string; title: string; url: string; mode: 'feed' | 'wordpress' | 'html' }>;
export const DEFAULT_REALTIME_NEWS_SOURCES: readonly RealtimeNewsSource[] = [
  { id: 'hacker-news', title: 'Hacker News', url: 'https://hnrss.org/frontpage', mode: 'feed' },
  { id: 'bbc-world', title: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', mode: 'feed' },
  { id: 'guardian', title: 'The Guardian', url: 'https://www.theguardian.com/world/rss', mode: 'feed' },
    { id: 'nytimes-world', title: 'The New York Times', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', mode: 'feed' },
    // Comet is a browser, not a news publisher. This is public Google News coverage of Comet, NOT an official Comet feed.
  { id: 'perplexity-comet', title: 'Comet · Tin về trình duyệt (Google News)', url: 'https://news.google.com/rss/search?q=Perplexity+Comet+browser&hl=en-US&gl=US&ceid=US:en', mode: 'feed' },
];
export type RealtimeDiscoverResult =
  | Readonly<{ ok: true; source: RealtimeNewsSource }>
  | Readonly<{ ok: false; code: 'INVALID' | 'DENIED' | 'OFFLINE' | 'UNAVAILABLE' | 'RATE_LIMITED' }>;
export type RealtimeSource = 'news' | 'github' | 'huggingface' | 'weather' | 'market';
export type RealtimeCity = 'hanoi' | 'hochiminh' | 'danang';
export type RealtimeMarketRange = '1d' | '1w' | '1m' | '1y' | '5y';
export type RealtimeHuggingFaceKind = 'models' | 'datasets' | 'spaces';
export type RealtimeTrendingPeriod = 'daily' | 'weekly' | 'monthly';
export type RealtimePoint = Readonly<{ time: string; value: number }>;
export type RealtimeCandle = Readonly<{
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}>;
export type RealtimeEntry = Readonly<{
  id: string;
  title: string;
  description: string;
  url?: string;
  language?: string;
  publishedAt?: string;
        sourceLabel?: string;
  /** Stable identity of the tracked website that supplied this entry. */
  sourceId?: string;
  /** Related independent publisher headlines; relevance is not fact verification. */
  sources?: readonly Readonly<{ label: string; url: string; title: string }>[];
  /** Verified provider readings, never synthetic series. */
    history?: readonly RealtimePoint[];
  ohlcv?: readonly RealtimeCandle[];
  forecast?: readonly RealtimePoint[];
  weatherCode?: number;
  value?: number;
  changePercent?: number;
    forks?: number;
  trendingRank?: number;
  starsGained?: number;
  rankingSource?: 'github-trending' | 'recent-search';
  trendPeriod?: RealtimeTrendingPeriod;
  unit?: string;
}>;
export type RealtimeReadRequest = Readonly<{
  source: RealtimeSource;
  city?: RealtimeCity;
  range?: RealtimeMarketRange;
  force?: boolean;
    kind?: RealtimeHuggingFaceKind;
    trend?: RealtimeTrendingPeriod;
  /** When set, only these sources may be fetched. [] explicitly disables all feeds. */
  newsSources?: readonly RealtimeNewsSource[];
}>;
export type RealtimeReadResult =
  | Readonly<{ ok: true; source: RealtimeSource; updatedAt: string; items: readonly RealtimeEntry[] }>
  | Readonly<{ ok: false; code: 'DENIED' | 'INVALID' | 'OFFLINE' | 'UNAVAILABLE' | 'RATE_LIMITED' }>;
export type RealtimeArticleReadRequest = Readonly<{ articleId: string }>;
export type RealtimeArticleReadResult =
  | Readonly<{ ok: true; paragraphs: readonly string[] }>
  | Readonly<{ ok: false; code: 'DENIED' | 'INVALID' | 'OFFLINE' | 'UNAVAILABLE' | 'RATE_LIMITED' }>;
export type RealtimeContentNativeAPI = Readonly<{
  read(request: RealtimeReadRequest): Promise<RealtimeReadResult>;
    readArticle(request: RealtimeArticleReadRequest): Promise<RealtimeArticleReadResult>;
  discoverWebsite(request: { url: string }): Promise<RealtimeDiscoverResult>;
}>;
