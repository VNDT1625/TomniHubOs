/** @vitest-environment jsdom */
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdaptiveMarkdownTable, {
  projectMarkdownTable, type MarkdownTableNode,
} from '@/renderer/components/Markdown/AdaptiveMarkdownTable';
import QuickViewRichMarkdown from '@/renderer/components/chat/QuickViewRichMarkdown';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
vi.mock('@/renderer/components/Markdown/MermaidBlock', () => ({
  default: () => <div>diagram</div>,
}));

const e = (tagName: string, children: MarkdownTableNode[] = [], properties?: Record<string, unknown>): MarkdownTableNode =>
  ({ type: 'element', tagName, children, ...(properties ? { properties } : {}) });
const text = (value: string): MarkdownTableNode => ({ type: 'text', value });
const fixture = () => e('table', [
  e('thead', [e('tr', [e('th', [text('Tên')]), e('th', [text('Vai trò')]), e('th', [text('Ghi chú')])])]),
  e('tbody', [
    e('tr', [e('td', [text('Falcon 9')]), e('td', [text('Phóng vệ tinh')]), e('td', [text('Tầng 1')])]),
    e('tr', [e('td', [text('Saturn V')]), e('td', [text('Apollo')]), e('td', [text('Không')])]),
  ]),
]);
afterEach(cleanup);

describe('Markdown table to adaptive presentation', () => {
  it('extracts bounded plain-text GFM tables without changing any cell or row order', () => {
    expect(projectMarkdownTable(fixture())).toEqual({
      type: 'table',
      columns: ['Tên', 'Vai trò', 'Ghi chú'],
      rows: [['Falcon 9', 'Phóng vệ tinh', 'Tầng 1'], ['Saturn V', 'Apollo', 'Không']],
    });
  });

  it('retains original semantic markup for rich cells, merged columns and unsupported layouts', () => {
    const linkTable = fixture();
    linkTable.children![1].children![0].children![0].children = [e('a', [text('Falcon 9')])];
    expect(projectMarkdownTable(linkTable)).toBeNull();

        const aligned = fixture();
    aligned.children![0].children![0].children![1].properties = { align: 'right' };
    expect(projectMarkdownTable(aligned)).toBeNull();

    const merged = fixture();
    merged.children![0].children![0].children![0].properties = { colSpan: 2 };
    expect(projectMarkdownTable(merged)).toBeNull();

    expect(projectMarkdownTable(e('table', [e('tbody', [e('tr', [e('td', [text('A')])])])]))).toBeNull();
    expect(projectMarkdownTable(null)).toBeNull();
    const oversized = fixture();
    oversized.children![1].children = Array.from({ length: 17 }, () => fixture().children![1].children![0]);
    expect(projectMarkdownTable(oversized)).toBeNull();
    expect(projectMarkdownTable(e('table', [e('thead', []), e('tbody', []), e('script', [text('alert(1)')])]))).toBeNull();
  });

  it('renders original table for complex Markdown cells without dropping inline links', () => {
    const rich = fixture();
    rich.children![1].children![0].children![0].children = [e('a', [text('Falcon 9')])];
    const { container } = render(<AdaptiveMarkdownTable node={rich}>
      <thead><tr><th>Tên</th><th>Vai trò</th><th>Ghi chú</th></tr></thead>
      <tbody><tr><td><a href='https://example.com'>Falcon 9</a></td><td>Phóng vệ tinh</td><td>Tầng 1</td></tr></tbody>
    </AdaptiveMarkdownTable>);
    expect(container.querySelector('.tomni-markdown-table-scroll table a')).toHaveAttribute('href', 'https://example.com');
    expect(container.querySelector('.tomni-adaptive')).toBeNull();
  });

  it('converts a normal Markdown table in QuickView into table, cards and reading modes', () => {
    const markdown = [
      '| Tên lửa | Vai trò | Tái sử dụng |',
      '| :--- | :--- | :--- |',
      '| Saturn V | Apollo | Không |',
      '| Falcon 9 | Phóng vệ tinh | Tầng 1 |',
    ].join('\n');
    const { container } = render(<QuickViewRichMarkdown source={markdown} />);
    expect(screen.getByTestId('tomni-adaptive')).toHaveAttribute('data-view', 'table');
    const mode = screen.getByRole('combobox', { name: 'Kiểu hiển thị' });
    fireEvent.change(mode, { target: { value: 'cards' } });
    expect(screen.getByTestId('tomni-adaptive-cards').textContent).toContain('Tầng 1');
    fireEvent.change(mode, { target: { value: 'read' } });
    expect(screen.getByTestId('tomni-adaptive-read').textContent).toContain('Saturn V');
    fireEvent.change(mode, { target: { value: 'table' } });
    expect(container.querySelector('table thead')?.textContent).toContain('Tái sử dụng');
  });

  it('keeps a linked Markdown table as ordinary HTML table through safe QuickView link rendering', () => {
    const markdown = [
      '| Tên | Nguồn |',
      '| --- | --- |',
      '| Falcon 9 | [Nguồn](https://example.com) |',
    ].join('\n');
    const { container } = render(<QuickViewRichMarkdown source={markdown} />);
    expect(container.querySelector('.tomni-adaptive')).toBeNull();
    expect(container.querySelector('table')).not.toBeNull();
    expect(container.querySelector('table span.attachment-quick-view__link')?.textContent).toBe('Nguồn');
    expect(container.querySelector('a[href]')).toBeNull();
  });
});
