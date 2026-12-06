/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MarkdownView from '@/renderer/components/Markdown';

vi.mock('@/renderer/components/Markdown/ShadowView', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div data-testid='shadow-stub'>{children}</div>,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
afterEach(cleanup);

describe('Chat Markdown table adaptive integration', () => {
  it('renders a normal GFM table with an adaptive view selector without a tomni-ui JSON fence', () => {
    const sample = [
      '## So sánh tên lửa',
      '',
      '| Tên lửa | Mục đích | Tầng đẩy |',
      '| --- | --- | --- |',
      '| Saturn V | Apollo | Không |',
      '| Falcon 9 | Vệ tinh | Tầng 1 |',
    ].join('\n');
    const { container } = render(<MarkdownView>{sample}</MarkdownView>);
    expect(screen.getByTestId('tomni-adaptive')).toHaveAttribute('data-view', 'table');
    expect(screen.getByText('So sánh tên lửa')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Kiểu hiển thị' }), { target: { value: 'cards' } });
    expect(screen.getByTestId('tomni-adaptive-cards').textContent).toContain('Apollo');
    fireEvent.change(screen.getByRole('combobox', { name: 'Kiểu hiển thị' }), { target: { value: 'read' } });
    expect(screen.getByTestId('tomni-adaptive-read').textContent).toContain('Tầng 1');
    expect(container.querySelector('table')).toBeNull();
  });

  it('retains existing link rendering for Markdown tables with rich cells', () => {
    const source = [
      '| Tên | Nguồn |',
      '| --- | --- |',
      '| Falcon 9 | [SpaceX](https://www.spacex.com/) |',
    ].join('\n');
    const { container } = render(<MarkdownView>{source}</MarkdownView>);
    expect(container.querySelector('.tomni-adaptive')).toBeNull();
    expect(container.querySelector('.tomni-markdown-table-scroll table a')?.textContent).toBe('SpaceX');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://www.spacex.com/');
    // An inline cell border would override the shared 2px table grid and show only the outer frame.
    expect((container.querySelector('.tomni-markdown-table-scroll table td') as HTMLTableCellElement).style.border).toBe('');
  });
});
