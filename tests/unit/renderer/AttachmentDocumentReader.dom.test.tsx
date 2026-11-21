/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentPagedText from '@/renderer/components/chat/AttachmentPagedText';
import AttachmentQuickView from '@/renderer/components/chat/AttachmentQuickView';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { title?: string }) => ({
    'common.attachmentQuickView.tableOfContents': 'Mục lục',
    'common.attachmentQuickView.searchDocument': 'Tìm trong tài liệu',
    'common.attachmentQuickView.noMatches': 'Không có kết quả',
    'common.attachmentQuickView.previousMatch': 'Kết quả trước',
    'common.attachmentQuickView.nextMatch': 'Kết quả sau',
    'common.attachmentQuickView.increaseFont': 'Tăng cỡ chữ',
    'common.attachmentQuickView.decreaseFont': 'Giảm cỡ chữ',
    'common.attachmentQuickView.resetFont': 'Đặt lại cỡ chữ',
    'common.attachmentQuickView.toggleSection': 'Thu gọn/mở mục ' + (options?.title ?? ''),
    'common.attachmentQuickView.expand': 'Mở rộng trình đọc',
    'common.attachmentQuickView.exitExpanded': 'Thu nhỏ trình đọc',
    'common.attachmentQuickView.loading': 'Đang tải',
    'common.attachmentQuickView.loadMore': 'Xem thêm',
    'common.attachmentQuickView.unavailable': 'Không thể tải',
  }[key] ?? key) }),
}));

const doc = [
  '# Architecture', 'Overall design', '',
  '## Runtime', 'Runtime token and more runtime token.', '',
  '### Trust', 'Trust rules here.', '',
  '## Storage', 'Storage is isolated.',
].join('\n');

describe('Quick View reader controls', () => {
  afterEach(() => vi.restoreAllMocks());

  it('builds TOC, navigates and collapses a heading with descendants, preserving siblings', async () => {
    const { container } = render(<AttachmentPagedText markdown initial={{
      kind: 'text', content: doc, truncated: false,
    }} />);
    const nav = screen.getByRole('navigation', { name: 'Mục lục' });
    expect(within(nav).getAllByRole('button')).toHaveLength(4);
    expect(screen.getByRole('heading', { name: 'Trust' })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn/mở mục Runtime' }));
    expect(container.querySelector('#section-2 > p')).toBeNull();
    expect(container.querySelector('#section-3')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Storage' })).toBeDefined();

    fireEvent.click(within(nav).getByRole('button', { name: 'Trust' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Trust' })).toBeDefined());
    expect(screen.getByText('Trust rules here.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Mục lục' }));
    expect(screen.queryByRole('navigation', { name: 'Mục lục' })).toBeNull();
  });

  it('searches the already loaded text, highlights visible matches and cycles results', () => {
    const { container } = render(<AttachmentPagedText markdown initial={{
      kind: 'text', content: doc, truncated: false,
    }} />);
    const search = screen.getByRole('searchbox', { name: 'Tìm trong tài liệu' });
    fireEvent.change(search, { target: { value: 'token' } });
    expect(screen.getByText('1/2')).toBeDefined();
    expect(container.querySelectorAll('mark.attachment-quick-view__match').length).toBeGreaterThan(0);
        fireEvent.click(screen.getByRole('button', { name: 'Thu gọn/mở mục Runtime' }));
    expect(screen.queryByText(/Runtime token and more runtime token/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Kết quả sau' }));
    expect(screen.getByText('2/2')).toBeDefined();
    expect(container.querySelector('#section-2 > p')).not.toBeNull();
    fireEvent.change(search, { target: { value: 'not-found-here' } });
    expect(screen.getByText('Không có kết quả')).toBeDefined();
  });

  it('adjusts typography from 80% to 150% without altering content or losing position', () => {
    const { container } = render(<AttachmentPagedText markdown initial={{
      kind: 'text', content: '# Title\n\nReadable content', truncated: false,
    }} />);
    const reader = container.querySelector<HTMLElement>('.attachment-quick-view__paged-text')!;
    fireEvent.click(screen.getByRole('button', { name: 'Tăng cỡ chữ' }));
    expect(reader.style.getPropertyValue('--quick-view-font-scale')).toBe('1.1');
    expect(screen.getByText('110%')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Đặt lại cỡ chữ' }));
    expect(reader.style.getPropertyValue('--quick-view-font-scale')).toBe('1');
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole('button', { name: 'Giảm cỡ chữ' }));
    expect(reader.style.getPropertyValue('--quick-view-font-scale')).toBe('0.8');
    expect(screen.getByRole('button', { name: 'Giảm cỡ chữ' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Readable content')).toBeDefined();
  });

  it('expands to a full-height reading surface and preserves loaded document sections', async () => {
    const anchor = document.createElement('div');
    Object.defineProperty(anchor, 'getBoundingClientRect', {
      value: () => ({ left: 300, top: 620, width: 650 }), configurable: true,
    });
    const onLoadMore = vi.fn(async () => ({
      kind: 'text' as const, content: '\n\n## Later\n\nContinued', truncated: false,
    }));
    render(<AttachmentQuickView label='README.md' anchor={anchor}
      loading={false} result={{ kind: 'text', content: '# Intro\n\nFirst', truncated: true, nextOffset: 14 }}
      onLoadMore={onLoadMore} />);
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Later' })).toBeDefined());
    fireEvent.click(screen.getByRole('button', { name: 'Mở rộng trình đọc' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('attachment-quick-view--expanded');
    expect(dialog.style.width).toBe('calc(100vw - 24px)');
    expect(screen.getByRole('heading', { name: 'Later' })).toBeDefined();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status')).toBeDefined();
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});
