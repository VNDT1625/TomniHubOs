/** @vitest-environment jsdom */
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RichUiBlock from '@/renderer/components/Markdown/richUi/RichUiBlock';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const makeSource = (block: object): string => JSON.stringify({
  version: 1,
  title: 'So sánh tên lửa',
  fallbackText: 'Saturn V, Falcon 9, Starship',
  blocks: [block],
});

describe('adaptive content presentation in a chat agent tile', () => {
  it('switches the same comparison between table, cards and reading and responds to tile resizing', () => {
    let resize: ResizeObserverCallback | undefined;
    class FakeResizeObserver {
      constructor(callback: ResizeObserverCallback) { resize = callback; }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const { container } = render(<RichUiBlock source={makeSource({
      type: 'table',
      columns: ['Tên', 'Công dụng', 'Giai đoạn'],
      rows: [
        ['Saturn V', 'Apollo', 'Lịch sử'],
        ['Falcon 9', 'ISS', 'Đang sử dụng'],
        ['Starship', 'Tải trọng lớn', 'Thử nghiệm'],
      ],
    })} />);
    const widget = screen.getByTestId('tomni-adaptive');
    const select = screen.getByRole('combobox', { name: 'Kiểu hiển thị' });
    expect(select).toHaveValue('auto');
    expect(widget).toHaveAttribute('data-view', 'table');
    expect(container.querySelectorAll('table tbody tr')).toHaveLength(3);

    const measure = (width: number) => act(() => {
      resize?.([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver);
    });
    measure(440);
    expect(widget).toHaveAttribute('data-view', 'cards');
    expect(screen.getAllByText('Falcon 9')).toHaveLength(1);
    expect(screen.getByTestId('tomni-adaptive-cards').textContent).toContain('Đang sử dụng');

    measure(290);
    expect(widget).toHaveAttribute('data-view', 'read');
    expect(screen.getByTestId('tomni-adaptive-read').textContent).toContain('Tải trọng lớn');

    fireEvent.change(select, { target: { value: 'table' } });
    expect(widget).toHaveAttribute('data-view', 'table');
    expect(container.querySelectorAll('table tbody tr')).toHaveLength(3);
    expect(container.querySelector('table')?.textContent).toContain('Đang sử dụng');

    fireEvent.change(select, { target: { value: 'auto' } });
    expect(widget).toHaveAttribute('data-view', 'read');
    measure(700);
    expect(widget).toHaveAttribute('data-view', 'table');
    expect(screen.getByText('So sánh tên lửa')).toBeInTheDocument();
  });

  it('transforms existing card tags to semantic table columns and preserves safe text', () => {
    const { container } = render(<RichUiBlock source={makeSource({
      type: 'cards',
      items: [
        { title: 'Falcon 9', description: 'Tầng đẩy **tái sử dụng**', tag: 'SpaceX' },
        { title: 'Saturn V', description: 'Apollo', tag: 'NASA' },
      ],
    })} />);
    expect(screen.getByTestId('tomni-adaptive-cards').textContent).toContain('SpaceX');
    fireEvent.change(screen.getByRole('combobox', { name: 'Kiểu hiển thị' }), { target: { value: 'table' } });
    expect(container.querySelectorAll('thead th')).toHaveLength(3);
    expect(container.querySelector('table')?.textContent).toContain('SpaceX');
    fireEvent.change(screen.getByRole('combobox', { name: 'Kiểu hiển thị' }), { target: { value: 'read' } });
    expect(screen.getByTestId('tomni-adaptive-read').textContent).toContain('Apollo');
    expect(container.querySelector('script, iframe')).toBeNull();
  });

  it('retains the existing icon list and badge; a compact tile can auto-switch to reading', () => {
    let notify: ResizeObserverCallback | undefined;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { notify = callback; }
      observe() {}
      disconnect() {}
    });
    const { container } = render(<RichUiBlock source={makeSource({
      type: 'feature-list',
      items: [
        { title: 'Tìm hiểu', description: 'Đọc **tài liệu**', icon: 'book', badge: 'Ưu tiên 1', tone: 'success' },
        { title: 'Kiểm thử', description: 'Chạy test', icon: 'check' },
      ],
    })} />);
    expect(screen.getByTestId('rich-ui-feature-list').querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('Ưu tiên 1')).toBeInTheDocument();
    act(() => notify?.([{ contentRect: { width: 280 } } as ResizeObserverEntry], {} as ResizeObserver));
    expect(screen.queryByTestId('rich-ui-feature-list')).toBeNull();
    expect(screen.getByTestId('tomni-adaptive-read').textContent).toContain('Ưu tiên 1');
    fireEvent.change(screen.getByRole('combobox', { name: 'Kiểu hiển thị' }), { target: { value: 'editorial' } });
    expect(screen.getByTestId('rich-ui-feature-list')).toBeInTheDocument();
    expect(container.querySelectorAll('.tomni-rich-ui-feature-icon')).toHaveLength(2);
  });
});
