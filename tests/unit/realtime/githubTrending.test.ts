import { describe, expect, it } from 'vitest';
import { parseGitHubTrending } from '../../../packages/desktop/src/process/services/realtime/githubTrending';

const html = `
<article class="Box-row">
  <h2 class="h3 lh-condensed">
    <a data-view-component="true" class="Link" href="/example/first-project">example / first-project</a>
  </h2>
  <p class="col-9 color-fg-muted my-1">Real repository <strong>with tools</strong>.</p>
  <span itemprop="programmingLanguage">Rust</span>
  <a href="/example/first-project/stargazers"><svg></svg> 1,204</a>
  <a href="/example/first-project/forks"><svg></svg> 143</a>
  <span>85 stars today</span>
</article>
<article class="Box-row">
  <h2 class="h3"><a href="/org/second-project">org / second-project</a></h2>
  <p class="col-9 color-fg-muted my-1">Second repository</p>
  <span itemprop="programmingLanguage">TypeScript</span>
  <span>20 stars today</span>
</article>`;
describe('GitHub Trending source parser', () => {
  it('uses only the actual public Trending ranking, star data and metadata', () => {
    const rows = parseGitHubTrending(html, 'daily');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: 'example/first-project',
      url: 'https://github.com/example/first-project',
      trendingRank: 1,
      rankingSource: 'github-trending',
      trendPeriod: 'daily',
      value: 1204,
      forks: 143,
      starsGained: 85,
      language: 'Rust',
    });
    expect(rows[0]?.description).toBe('Real repository with tools .');
    expect(rows[1]?.trendingRank).toBe(2);
  });
  it('fails closed on altered or hostile source markup', () => {
    const rows = parseGitHubTrending(
      '<article class="Box-row"><h2><a href="http://localhost/private">x</a></h2></article>',
      'daily'
    );
    expect(rows).toEqual([]);
  });
});
