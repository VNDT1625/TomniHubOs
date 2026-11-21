/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AttachmentRichPreview from '@/renderer/components/chat/AttachmentRichPreview';
import { readerStateKey } from '@/renderer/components/chat/attachmentReaderState';

const fake = vi.hoisted(() => ({
  renderWord: vi.fn(async (_buffer: ArrayBuffer, element: HTMLElement) => { element.textContent = 'Overview architecture and design'; }),
  renderSlide: vi.fn(),
  destroy: vi.fn(),
  renderPowerPoint: vi.fn(async () => ({ slideCount: 3, currentIndex: 0,
    renderSingleSlide: fake.renderSlide, destroy: fake.destroy })),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key: string) => ({
    'common.attachmentQuickView.page': 'Page',
    'common.attachmentQuickView.searchDocument': 'Find',
    'common.attachmentQuickView.findInViewer': 'Find in viewer',
    'common.attachmentQuickView.increaseFont': 'Increase zoom',
    'common.attachmentQuickView.decreaseFont': 'Decrease zoom',
    'preview.ppt.nextSlide': 'Next page',
    'preview.ppt.previousSlide': 'Previous page',
  }[key] ?? key),
}) }));
vi.mock('@/renderer/components/chat/attachmentOfficeRenderers', () => ({
  renderWordQuickView: fake.renderWord,
  renderPowerPointQuickView: fake.renderPowerPoint,
}));

describe('unified PDF/Word/PowerPoint Quick View reader toolbar', () => {
  beforeEach(() => {
    localStorage.clear();
    fake.renderWord.mockClear(); fake.renderSlide.mockClear(); fake.renderPowerPoint.mockClear(); fake.destroy.mockClear();
  });

  it('offers PDF page/zoom/search controls and remembers the last page without storing file content', () => {
    const props = { label: 'my-report.pdf', storageKey: 'C:/private/my-report.pdf',
      result: { kind: 'document' as const, format: 'pdf' as const,
        streamUrl: 'http://127.0.0.1:48600/quick-view-media/capability' } };
    const view = render(<AttachmentRichPreview {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase zoom' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find' }), { target: { value: 'architecture' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find in viewer' }));
    expect(screen.getByLabelText('my-report.pdf').getAttribute('src')).toContain('#page=2&zoom=125&search=architecture');
    const saved = localStorage.getItem(readerStateKey('C:/private/my-report.pdf:office-pdf-view'))!;
    expect(saved).not.toContain('C:/private/');
    expect(saved).toContain('"page":2');
    view.unmount();
    render(<AttachmentRichPreview {...props} />);
    expect((screen.getByRole('spinbutton', { name: 'Page' }) as HTMLInputElement).value).toBe('2');
    expect(screen.getByText('125%')).toBeDefined();
  });

  it('does not re-render PowerPoint for each page and zoom change', async () => {
    render(<AttachmentRichPreview label='slides.pptx' storageKey='pptx-example'
      result={{ kind: 'document', format: 'pptx', base64: 'UEsDBA==' }} />);
    await waitFor(() => expect(fake.renderPowerPoint).toHaveBeenCalledOnce());
    await waitFor(() => expect((screen.getByRole('spinbutton', { name: 'Page' }) as HTMLInputElement).value).toBe('1'));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(fake.renderSlide).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: 'Increase zoom' }));
    expect(fake.renderPowerPoint).toHaveBeenCalledOnce();
    expect(screen.getByText('125%')).toBeDefined();
  });

  it('searches already rendered Word text without inserting executable HTML', async () => {
    render(<AttachmentRichPreview label='word.docx'
      result={{ kind: 'document', format: 'docx', base64: 'UEsDBA==' }} />);
    await waitFor(() => expect(fake.renderWord).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find' }), { target: { value: 'architecture' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find in viewer' }));
    expect(screen.getByText('1')).toBeDefined();
    expect(document.querySelector('.attachment-quick-view__office-canvas')?.textContent).toContain('Overview architecture');
  });
});
