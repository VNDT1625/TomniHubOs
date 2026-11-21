import { describe, expect, it } from 'vitest';
import { groupRelatedNews } from '../../../packages/desktop/src/process/services/realtime/newsCorroboration';
import type { RealtimeEntry } from '../../../packages/desktop/src/common/types/platform/realtimeContent';

const entry = (label: string, url: string, title: string, date = '2026-10-16T10:00:00Z'): RealtimeEntry => ({
  id: url,
  sourceLabel: label,
  url,
  title,
  description: '',
  publishedAt: date,
});
describe('Independent publisher news grouping', () => {
  it('links closely matching publisher headlines without rewriting their content', () => {
    const report = 'Researchers announce major reusable satellite technology for coastal flood prediction';
    const groups = groupRelatedNews([
      entry('BBC', 'https://bbc.example/story', report),
      entry('Guardian', 'https://guardian.example/story', report + ' today'),
      entry('Hacker News', 'https://hn.example/other', 'New TypeScript compiler reaches version seventeen'),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.sources).toHaveLength(2);
    expect(groups[0]?.title).toBe(report);
    expect(groups[0]?.sources?.[1]?.url).toBe('https://guardian.example/story');
  });
  it('does not group unrelated stories or two reports from the same publisher', () => {
    const headline = 'Researchers announce major reusable satellite technology for coastal flood prediction';
    const groups = groupRelatedNews([
      entry('BBC', 'https://bbc.example/a', headline),
      entry('BBC', 'https://bbc.example/b', headline),
      entry(
        'Guardian',
        'https://guardian.example/a',
        'Market analysts predict historic technology investments this quarter'
      ),
    ]);
    expect(groups).toHaveLength(3);
  });
  it('rejects matching stories outside the 48-hour publication window', () => {
    const headline = 'Researchers announce major reusable satellite technology for coastal flood prediction';
    const groups = groupRelatedNews([
      entry('BBC', 'https://bbc.example/a', headline, '2026-10-13T10:00:00Z'),
      entry('Guardian', 'https://guardian.example/a', headline, '2026-10-16T10:00:00Z'),
    ]);
    expect(groups).toHaveLength(2);
  });
});
