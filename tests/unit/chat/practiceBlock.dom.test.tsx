/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PracticeBlock, {
  normalizePracticeText,
  scoreSpokenAnswer,
} from '@/renderer/components/Markdown/richUi/PracticeBlock';
import type { RichUiPractice } from '@/renderer/components/Markdown/richUi/richUiSpec';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'vi-VN' },
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
afterEach(() => cleanup());

const practice = (input: Omit<RichUiPractice, 'type'>): RichUiPractice => ({ type: 'practice', ...input });

describe('practice helpers', () => {
  it('normalizes Vietnamese diacritics and punctuation', () => {
    expect(normalizePracticeText('Đây là Token!')).toBe('day la token');
    expect(normalizePracticeText('  Xin   chào, bạn. ')).toBe('xin chao ban');
    expect(normalizePracticeText('你好，世界')).toBe('你好 世界');
  });

  it('scores word recall and reports missing words without claiming phoneme accuracy', () => {
    expect(scoreSpokenAnswer('xin chào bạn', 'xin chao ban')?.score).toBe(100);
    const partial = scoreSpokenAnswer('xin chào bạn', 'xin chao');
    expect(partial?.matched).toEqual(['xin', 'chao']);
    expect(partial?.missing).toEqual(['ban']);
    expect(partial?.score).toBeGreaterThan(0);
    expect(partial?.score).toBeLessThan(100);
    expect(scoreSpokenAnswer('', 'anything')).toBeNull();
  });
});

describe('practice block interactions', () => {
  it('marks a choice answer and explains the result with only bounded local state', () => {
    render(<PracticeBlock practice={practice({ mode: 'choice', prompt: 'Bước đầu tiên?', options: ['Nhận yêu cầu', 'Trả lời'], answer: 'Nhận yêu cầu', explanation: 'Yêu cầu đến trước.' })} />);
    fireEvent.click(screen.getByRole('button', { name: /Trả lời/ }));
    expect(screen.getByRole('status').textContent).toContain('Chưa đúng.');
    expect(screen.getByRole('status').textContent).toContain('Yêu cầu đến trước.');
    fireEvent.click(screen.getByRole('button', { name: 'Làm lại' }));
    fireEvent.click(screen.getByRole('button', { name: /Nhận yêu cầu/ }));
    expect(screen.getByRole('status').textContent).toContain('Chính xác!');
  });

  it('checks typed answers and reveals the target when incorrect', () => {
    render(<PracticeBlock practice={practice({ mode: 'type', prompt: 'Viết từ còn thiếu', target: 'token' })} />);
    const input = screen.getByRole('textbox', { name: 'Viết từ còn thiếu' });
    fireEvent.change(input, { target: { value: 'to kn' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra' }));
    expect(screen.getByRole('status').textContent).toContain('Chưa đúng.');
    expect(screen.getByRole('status').textContent).toContain('token');
    fireEvent.click(screen.getByRole('button', { name: 'Làm lại' }));
    fireEvent.change(input, { target: { value: 'Token' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra' }));
    expect(screen.getByRole('status').textContent).toContain('Chính xác!');
  });

  it('builds an ordered answer from chips and validates the permutation', () => {
    render(<PracticeBlock practice={practice({ mode: 'order', prompt: 'Sắp xếp các bước', options: ['Một', 'Hai', 'Ba'], answerOrder: [1, 2, 0] })} />);
    const check = screen.getByRole('button', { name: 'Kiểm tra' });
    expect(check).toBeDisabled();
    for (const label of ['Hai', 'Ba']) fireEvent.click(screen.getByRole('button', { name: label }));
    expect(check).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Một' }));
    fireEvent.click(check);
    expect(screen.getByRole('status').textContent).toContain('Chính xác!');
  });

  it('falls back to a local audio file when live recording is unavailable', () => {
    render(<PracticeBlock practice={practice({ mode: 'speak', prompt: 'Đọc câu này', target: 'Xin chào' })} />);
    const mic = screen.getByRole('button', { name: 'Nhấn để nói' });
    expect(mic).toBeEnabled();
    expect(screen.getByText('Xin chào')).toBeInTheDocument();
    const openFile = vi.spyOn(HTMLInputElement.prototype, 'click');
    fireEvent.click(mic);
    expect(openFile).toHaveBeenCalled();
    openFile.mockRestore();
  });
});
