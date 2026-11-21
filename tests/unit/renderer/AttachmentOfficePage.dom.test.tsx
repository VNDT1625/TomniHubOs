/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AttachmentOfficePage from '@/renderer/components/chat/AttachmentOfficePage';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => ({
    'common.attachmentQuickView.officeTextOnly': 'Bản xem trước dạng văn bản',
    'common.attachmentQuickView.part': 'Phần',
    'common.attachmentQuickView.slide': 'Trang chiếu',
    'common.attachmentQuickView.unavailable': 'Không thể xem',
    'preview.ppt.previousSlide': 'Trang trước',
    'preview.ppt.nextSlide': 'Trang sau',
  }[key] ?? key) }),
}));

describe('large Office section/slide Quick View', () => {
  it('shows a text-only notice and requests the next PowerPoint slide via admitted page', async () => {
    const onSelectPage = vi.fn(async (page: number) => ({
      kind: 'office-page' as const, format: 'pptx' as const, page, pageCount: 3, content: 'Second slide',
    }));
    render(<AttachmentOfficePage initial={{
      kind: 'office-page', format: 'pptx', page: 0, pageCount: 3, content: 'First slide',
    }} onSelectPage={onSelectPage} />);
    expect(screen.getByText('Bản xem trước dạng văn bản')).toBeDefined();
    expect(screen.getByText('First slide')).toBeDefined();
        expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
    await waitFor(() => expect(screen.getByText('Second slide')).toBeDefined());
    expect(onSelectPage).toHaveBeenCalledWith(1);
    expect(screen.getByRole('button', { name: 'Trang trước' }).hasAttribute('disabled')).toBe(false);
  });

  it('keeps Word sections navigable without rendering embedded Office content', () => {
    render(<AttachmentOfficePage initial={{
      kind: 'office-page', format: 'docx', page: 0, pageCount: 2, content: 'Chapter text',
    }} />);
        expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('1');
    expect(screen.getByText('Chapter text')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Trang sau' }).hasAttribute('disabled')).toBe(true);
  });
});
