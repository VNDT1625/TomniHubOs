/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AttachmentPagedText from '@/renderer/components/chat/AttachmentPagedText';
import { readerStateKey } from '@/renderer/components/chat/attachmentReaderState';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => ({
    'common.attachmentQuickView.searchDocument': 'Find',
    'common.attachmentQuickView.searchEntireDocument': 'Find all',
    'common.attachmentQuickView.searchAllShort': 'Search all',
    'common.attachmentQuickView.searchResults': 'Search results',
    'common.attachmentQuickView.searchLimited': 'Partial',
    'common.attachmentQuickView.tableOfContents': 'Contents',
    'common.attachmentQuickView.increaseFont': 'Bigger',
    'common.attachmentQuickView.decreaseFont': 'Smaller',
    'common.attachmentQuickView.resetFont': 'Reset',
  }[key] ?? key) }),
}));

describe('Quick View full search and resumed reading', () => {
  beforeEach(() => localStorage.clear());

  it('searches beyond loaded text via Main, and jumps straight to the result byte offset', async () => {
    const search = vi.fn(async () => ({
      kind: 'search-results' as const, query: 'needle', complete: true, scannedBytes: 900_000,
      matches: [{ offset: 800_007, excerpt: 'chapter with needle in it' }],
    }));
    const read = vi.fn(async (offset: number) => {
      expect(offset).toBe(800_007);
      return { kind: 'text' as const, content: 'needle is here', truncated: true, nextOffset: 800_021 };
    });
    render(<AttachmentPagedText markdown={false} storageKey='C:/workspace/docs/README.md'
      onSearchAll={search} onLoadMore={read}
      initial={{ kind: 'text', content: 'First page', truncated: true, nextOffset: 10 }} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find' }), { target: { value: 'needle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find all' }));
    expect(await screen.findByText(/chapter with needle in it/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /chapter with needle in it/ }));
        await waitFor(() => expect(document.querySelector('pre')?.textContent).toContain('needle is here'));
    expect(search).toHaveBeenCalledWith('needle');
    expect(read).toHaveBeenCalledWith(800_007);
  });

  it('retains font, query, collapsed headings and scroll across closing and reopening', async () => {
    const key = 'C:/workspace/architecture.md';
    const initial = { kind: 'text' as const, content: '# Architecture\n\nLong design', truncated: false };
    const preview = render(<AttachmentPagedText markdown storageKey={key} initial={initial} />);
    fireEvent.click(screen.getByRole('button', { name: 'Bigger' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find' }), { target: { value: 'design' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.attachmentQuickView.toggleSection' }));
    const scroll = preview.container.querySelector<HTMLElement>('.attachment-quick-view__reader-scroll')!;
    Object.defineProperty(scroll, 'scrollTop', { value: 80, writable: true, configurable: true });
    fireEvent.scroll(scroll);
    const stored = localStorage.getItem(readerStateKey(key));
    expect(stored).not.toContain('C:/workspace/architecture.md');
    expect(stored).not.toContain('Long design');
    preview.unmount();
    render(<AttachmentPagedText markdown storageKey={key} initial={initial} />);
    expect(screen.getByRole('searchbox', { name: 'Find' })).toHaveProperty('value', 'design');
    expect(screen.getByText('110%')).toBeDefined();
    expect(screen.getByRole('button', { name: 'common.attachmentQuickView.toggleSection' }).getAttribute('aria-expanded')).toBe('false');
  });
});
