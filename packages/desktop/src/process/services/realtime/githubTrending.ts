import type { RealtimeEntry } from '@/common/types/platform/realtimeContent';
import type { RealtimeTrendingPeriod } from '@/common/types/platform/realtimeContent';

const plain = (value: string): string =>
  value
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;|&#x27;/giu, "'")
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 400);

const count = (value?: string): number | undefined => {
  if (!value) return undefined;
  const parsed = Number(value.replaceAll(',', ''));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
};

/**
 * Parses GitHub's public /trending markup. Missing/changed markup yields an
 * empty array; caller must label its API search fallback differently.
 */
export const parseGitHubTrending = (html: string, period: RealtimeTrendingPeriod): RealtimeEntry[] => {
  const articles = [...html.matchAll(/<article\s+class="Box-row"[^>]*>([\s\S]*?)<\/article>/giu)];
  const result: RealtimeEntry[] = [];
  for (const match of articles.slice(0, 24)) {
    const body = match[1] ?? '';
    const head = /<h2\b[^>]*>[\s\S]*?<a\b[^>]*href="\/([\w.-]+)\/([\w.-]+)"[^>]*>/iu.exec(body);
    if (!head) continue;
    const name = `${head[1]}/${head[2]}`;
    const repoPath = `/${name}`;
    const stargazers = new RegExp(`<a\\b[^>]*href="${repoPath}/stargazers"[^>]*>([\\s\\S]*?)<\\/a>`, 'iu').exec(body);
    const forks = new RegExp(`<a\\b[^>]*href="${repoPath}/forks"[^>]*>([\\s\\S]*?)<\\/a>`, 'iu').exec(body);
    const stars = count(/([\d,]+)\s*$/u.exec(plain(stargazers?.[1] ?? ''))?.[1]);
    const forkCount = count(/([\d,]+)\s*$/u.exec(plain(forks?.[1] ?? ''))?.[1]);
    const paragraph = /<p\b[^>]*class="[^"]*color-fg-muted[^"]*"[^>]*>([\s\S]*?)<\/p>/iu.exec(body);
    const language = /<span\s+itemprop="programmingLanguage"[^>]*>([^<]+)<\/span>/iu.exec(body);
    const growth = /([\d,]+)\s+stars\s+(today|this week|this month)/iu.exec(plain(body));
    result.push({
      id: name,
      title: name,
      description: plain(paragraph?.[1] ?? ''),
      language: plain(language?.[1] ?? '').slice(0, 60),
      url: `https://github.com/${name}`,
      value: stars,
      forks: forkCount,
      starsGained: count(growth?.[1]),
      trendingRank: result.length + 1,
      rankingSource: 'github-trending',
      trendPeriod: period,
      unit: 'stars',
    });
  }
  return result;
};
