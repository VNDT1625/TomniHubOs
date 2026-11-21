/** @vitest-environment jsdom */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentPagedText from '@/renderer/components/chat/AttachmentPagedText';

// Renderer-specific Mermaid behavior is covered separately; keep this test
// focused on the reader outline, heading gutters and large-text pagination.
vi.mock('@/renderer/components/Markdown/MermaidBlock', () => ({
  default: ({ code }: { code: string }) => <pre><code>{code}</code></pre>,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => ({
    'common.attachmentQuickView.loadMore': 'Xem thêm',
    'common.attachmentQuickView.olderHidden': 'Các đoạn trước tạm ẩn',
    'common.attachmentQuickView.loading': 'Đang tải',
    'common.attachmentQuickView.unavailable': 'Không thể tải',
  }[key] ?? key) }),
}));

describe('paged Markdown/text in Quick View', () => {
  afterEach(() => vi.clearAllMocks());

    it('renders nested Markdown sections and keeps the QuickView-specific heading gutters', () => {
    const content = [
      '## 3. KIẾN TRÚC KỸ THUẬT',
      '### 3.1. Foundation Kernel',
      '- **RunKernel**: running tasks',
            '- **EventStore**: write-ahead events',
      'A second paragraph after the list, still under Foundation Kernel.',
      '### 3.2. Trust Broker',
      '```mermaid',
      'sequenceDiagram',
      'A->>B: request',
      '```',
      '## 4. NEXT SECTION',
    ].join('\n\n');
    const { container } = render(<AttachmentPagedText markdown initial={{ kind: 'text', content, truncated: false }} />);
    const body = container.querySelector('.attachment-quick-view__markdown');
        expect(body?.querySelectorAll(':scope > .attachment-quick-view__section > h2')).toHaveLength(2);
    expect(body?.querySelectorAll(':scope > .attachment-quick-view__section > h3')).toHaveLength(2);
    const firstSubsection = body?.querySelector('.attachment-quick-view__section:has(> h3)');
    expect(firstSubsection?.querySelector('ul')?.textContent).toContain('RunKernel');
    expect(firstSubsection?.querySelectorAll('li')).toHaveLength(2);
    const diagramSection = body?.querySelectorAll('.attachment-quick-view__section:has(> h3)')[1];
    expect(diagramSection?.querySelector('.attachment-quick-view__diagram')).not.toBeNull();

    const css = fs.readFileSync(path.resolve(__dirname, '../../../packages/desktop/src/renderer/styles/tomni-ui.css'), 'utf8');
    expect(css).toContain('.attachment-quick-view__markdown > .attachment-quick-view__section:has(> h3) {');
    expect(css).toContain('width: calc(100% - 14px);');
    expect(css).toContain('width: calc(100% - 8px);');
    expect(css).toContain('width: calc(100% - 4px);');
    // The whole section is indented, so its siblings share the gutter.
    expect(firstSubsection?.querySelector('ul')).not.toBeNull();
        expect(firstSubsection?.querySelectorAll('li').length).toBe(2);
    expect([...(firstSubsection?.querySelectorAll('p') ?? [])].some((p) => p.textContent?.includes('second paragraph'))).toBe(true);

    // The whole section owns one gutter; its heading and first list must not
    // pick up a second margin from legacy QuickView heading rules.
    const start = css.indexOf('/* Document Reader splits headings');
    const end = css.indexOf('@container tomni-chat (max-width: 460px)', start);
    const resetStart = css.indexOf('/* Full-section indentation is owned', end);
    const resetEnd = css.indexOf('.attachment-quick-view__section { scroll-margin-top', resetStart);
    const style = document.createElement('style');
    style.textContent = css.slice(start, end) + '\n' + css.slice(resetStart, resetEnd);
    document.head.appendChild(style);
    try {
      expect(firstSubsection && getComputedStyle(firstSubsection).marginInlineStart).toBe('14px');
      expect(firstSubsection?.querySelector('h3') && getComputedStyle(firstSubsection.querySelector('h3')!).marginInlineStart).toBe('0px');
      expect(firstSubsection?.querySelector('ul') && getComputedStyle(firstSubsection.querySelector('ul')!).marginInlineStart).toBe('0px');
    } finally {
      style.remove();
    }
  });

    it('uses the requested larger QuickView reading scale for body, headings and code', () => {
    const content = '# H1\n\n## H2\n\n### H3\n\nBody text\n\n```ts\nconst x = 1;\n```';
    const { container } = render(<AttachmentPagedText markdown initial={{ kind: 'text', content, truncated: false }} />);
    const markdown = container.querySelector<HTMLElement>('.attachment-quick-view__markdown');
    const css = fs.readFileSync(path.resolve(__dirname, '../../../packages/desktop/src/renderer/styles/tomni-ui.css'), 'utf8');
    const rules = css.slice(css.indexOf('.attachment-quick-view__content {'), css.indexOf('/* QuickView uses a dedicated heading margin reset'));
    const style = document.createElement('style');
    style.textContent = rules;
    document.head.appendChild(style);
    try {
      expect(markdown && getComputedStyle(markdown).fontSize).toBe('15px');
      expect(getComputedStyle(screen.getByRole('heading', { name: 'H1' })).fontSize).toBe('22px');
      expect(getComputedStyle(screen.getByRole('heading', { name: 'H2' })).fontSize).toBe('19px');
      expect(getComputedStyle(screen.getByRole('heading', { name: 'H3' })).fontSize).toBe('16px');
      expect(getComputedStyle(container.querySelector('pre')!).fontSize).toBe('13.5px');
      expect(rules).toContain('.attachment-quick-view__content {');
      expect(rules).toContain('font-size: 13.5px;');
    } finally {
      style.remove();
    }
  });

  it('requests the next admitted offset on click, appending without losing Markdown rendering', async () => {
    const load = vi.fn(async (offset: number) => {
      expect(offset).toBe(6);
      return { kind: 'text' as const, content: '\n\n**more**', truncated: false };
    });
    render(<AttachmentPagedText markdown onLoadMore={load}
      initial={{ kind: 'text', content: '# Title', truncated: true, nextOffset: 6 }} />);
    expect(screen.getByRole('heading', { name: 'Title' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => expect(screen.getByText('more').tagName).toBe('STRONG'));
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
    expect(load).toHaveBeenCalledOnce();
  });

  it('keeps the UI responsive by hiding old sections after enough chunks', async () => {
    const load = vi.fn(async (_offset: number) => ({
      kind: 'text' as const, content: 'b'.repeat(160_001), nextOffset: 200_000, truncated: true,
    }));
    render(<AttachmentPagedText markdown={false} onLoadMore={load}
      initial={{ kind: 'text', content: 'first', nextOffset: 5, truncated: true }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    expect(await screen.findByText('Các đoạn trước tạm ẩn')).toBeDefined();
    const preview = screen.getByText((_, node) => node?.tagName === 'PRE');
    expect(preview.textContent?.length).toBeLessThanOrEqual(160_000);
  });

  it('shows a recoverable error and keeps the same offset after a failed read', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce({ kind: 'text', content: ' second', truncated: false });
    render(<AttachmentPagedText markdown={false} onLoadMore={load}
      initial={{ kind: 'text', content: 'first', nextOffset: 5, truncated: true }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    expect(await screen.findByRole('alert')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => expect(screen.getByText('first second')).toBeDefined());
    expect(load).toHaveBeenNthCalledWith(1, 5);
    expect(load).toHaveBeenNthCalledWith(2, 5);
  });
});
