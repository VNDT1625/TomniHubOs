import { describe, expect, it } from 'vitest';
import { buildDocumentSections, findDocumentMatches } from '@/renderer/components/chat/attachmentDocumentOutline';

describe('Quick View document outline parser', () => {
  it('builds hierarchical navigation from README headings but ignores code fences and YAML', () => {
    const doc = [
      '---', 'title: Demo', '---', '',
      '# Architecture', '',
      'Introduction', '',
      '## Runtime', 'Main', '',
      '```md', '# Not a heading', '```', '',
      '### Security', 'Approved', '',
      '## Storage', 'Data', '',
      '~~~~markdown', '## Hidden in tilde fence', '~~~~', '',
    ].join('\n');
    const sections = buildDocumentSections(doc);
    const titles = sections.filter((item) => item.level).map((item) => item.title);
    expect(titles).toEqual(['Architecture', 'Runtime', 'Security', 'Storage']);
    expect(sections[1].level).toBe(1);
    expect(sections[2].parentId).toBe(sections[1].id);
    expect(sections[3].parentId).toBe(sections[2].id);
    expect(sections[4].parentId).toBe(sections[1].id);
    expect(sections[2].body).toContain('# Not a heading');
    expect(sections[1].heading).toBe('# Architecture');
  });

  it('handles Setext headings, duplicate titles and empty documents', () => {
    expect(buildDocumentSections('Intro\n===\n\nSub\n---\n')).toMatchObject([
      { id: 'section-1', level: 1, title: 'Intro' },
      { id: 'section-2', level: 2, title: 'Sub', parentId: 'section-1' },
    ]);
    expect(buildDocumentSections('# Same\n\n# Same').map((item) => item.id)).toEqual(['section-1', 'section-2']);
    expect(buildDocumentSections('')).toHaveLength(1);
  });

  it('limits search results and searches only the provided loaded content', () => {
    const content = 'Runtime runtime RUNTIME\nFuture not loaded';
    expect(findDocumentMatches(content, 'runtime')).toEqual([0, 8, 16]);
    expect(findDocumentMatches(content, 'RUNTIME', 2)).toHaveLength(2);
    expect(findDocumentMatches(content, '')).toEqual([]);
    expect(findDocumentMatches(content.slice(0, 8), 'future')).toEqual([]);
  });
});
