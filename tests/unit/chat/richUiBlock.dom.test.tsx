import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RichUiBlock from '@/renderer/components/Markdown/richUi/RichUiBlock';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));

afterEach(cleanup);

describe('assistant rich UI renderer', () => {
  it('renders metrics and parallel workflow without interpreting agent HTML', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'MCP flow',
          fallbackText: 'AI -> Gateway -> Read + Search',
          blocks: [
            { type: 'metrics', items: [{ label: 'Latency', value: '2.5s' }] },
            {
              type: 'flow',
              steps: [{ title: 'AI' }, { title: 'Gateway', parallel: ['Read', 'Search'] }, { title: 'Done' }],
            },
            { type: 'cards', items: [{ title: '<script>alert(1)</script>', description: 'No execution' }] },
          ],
        })}
      />
    );
    expect(screen.getByTestId('rich-ui-block')).toBeInTheDocument();
    expect(screen.getByText('Latency')).toBeInTheDocument();
    expect(screen.getByText('Read')).toBeInTheDocument();
    expect(screen.queryByRole('script')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
    fireEvent.click(screen.getByText('Xem bản văn bản'));
    expect(screen.getByText('AI -> Gateway -> Read + Search')).toBeInTheDocument();
  });

    it('renders a responsive editorial list with icons, one meaningful badge, dividers and a safe text fallback', () => {
    const { container } = render(<RichUiBlock source={JSON.stringify({
      version: 1,
      title: '4 cải tiến nên làm tiếp theo',
      fallbackText: '1. Mermaid\n2. Thụt lề\n3. QuickView\n4. Kiểm thử',
      blocks: [{ type: 'feature-list', items: [
        { title: 'Hiển thị Mermaid và công thức toán học', description: 'Render `sequenceDiagram` và công thức.', icon: 'workflow', badge: 'Ưu tiên 1', tone: 'success' },
        { title: 'Phân cấp và thụt lề nội dung', description: 'Căn lề toàn bộ section.', icon: 'list-tree' },
        { title: 'Nâng cấp QuickView', description: 'Thêm mục lục và tìm kiếm.', icon: 'book' },
        { title: 'Kiểm thử giao diện', description: 'Đảm bảo responsive.', icon: 'monitor' },
      ] }],
    })} />);
    const list = screen.getByTestId('rich-ui-feature-list');
    expect(list.tagName).toBe('OL');
    expect(list.querySelectorAll(':scope > li')).toHaveLength(4);
    expect(list.querySelectorAll('.tomni-rich-ui-feature-symbol svg')).toHaveLength(4);
    expect(list.querySelector('li .tomni-rich-ui-feature-heading strong')?.textContent).toBe('1. Hiển thị Mermaid và công thức toán học');
    expect(screen.getByText('Ưu tiên 1').className).toContain('tomni-rich-ui-feature-badge--success');
    expect(list.querySelectorAll('.tomni-rich-ui-feature-badge')).toHaveLength(1);
    expect(list.querySelector('code')?.textContent).toBe('sequenceDiagram');
        const editorial = container.querySelector('.tomni-rich-ui--feature-list');
    expect(editorial).not.toBeNull();
    expect(editorial?.querySelector(':scope > .tomni-rich-ui-header > strong')?.textContent).toBe('4 cải tiến nên làm tiếp theo');
    expect(editorial?.querySelector(':scope > .tomni-rich-ui-body > .tomni-adaptive > .tomni-rich-ui-features')).not.toBeNull();
    expect(container.querySelector('.tomni-rich-ui--feature-list a, .tomni-rich-ui--feature-list img')).toBeNull();
    fireEvent.click(screen.getByText('Xem bản văn bản'));
    expect(screen.getByText(/1. Mermaid/)).toBeInTheDocument();
  });

    it('shows callouts, timeline, accordion and keyboard-accessible tabs from the same schema', () => {
    render(<RichUiBlock source={JSON.stringify({
      version: 1, title: 'Visual Gallery', fallbackText: 'All blocks',
      blocks: [
        { type: 'callouts', items: [{ title: 'Chú ý', body: 'Cảnh báo an toàn', tone: 'warning' }] },
        { type: 'timeline', items: [{ title: 'Design', description: 'Draft', when: 'Q1' }, { title: 'Test', description: 'Validated' }] },
        { type: 'accordion', items: [{ title: 'Xem chi tiết', body: 'Nội dung chi tiết' }] },
        { type: 'tabs', tabs: [{ label: 'Tổng quan', body: 'Nội dung tab A' }, { label: 'Kỹ thuật', body: 'Nội dung tab B' }] },
      ],
    })} />);
    expect(screen.getByTestId('rich-ui-callouts')).toBeInTheDocument();
    expect(screen.getByTestId('rich-ui-timeline').querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByTestId('rich-ui-accordion').querySelector('details')).not.toBeNull();
    const tabs = screen.getByRole('tablist');
    expect(tabs.querySelectorAll('[role="tab"]')).toHaveLength(2);
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Nội dung tab A');
    fireEvent.click(screen.getByRole('tab', { name: 'Kỹ thuật' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Nội dung tab B');
    expect(screen.getByRole('tab', { name: 'Kỹ thuật' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Kỹ thuật' }), { key: 'Home' });
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Nội dung tab A');
  });

  it('renders a bounded, accessible interactive lesson with reveal and navigation', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Làm quen MCP',
          fallbackText: 'MCP là giao thức kết nối.',
          blocks: [
            {
              type: 'lesson',
              slides: [
                { title: 'Câu 1', body: 'Gateway làm gì?', reveal: 'Điều phối và kiểm tra quyền.' },
                { title: 'Câu 2', body: 'Công cụ chạy thế nào?', reveal: 'Có thể chạy đồng thời.' },
              ],
            },
          ],
        })}
      />
    );
    expect(screen.getByTestId('rich-ui-lesson')).toBeInTheDocument();
    expect(screen.getByText('Câu 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hiện giải thích / đáp án' }));
    expect(screen.getByText('Điều phối và kiểm tra quyền.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
    expect(screen.getByText('Câu 2')).toBeInTheDocument();
    expect(screen.queryByText('Điều phối và kiểm tra quyền.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
    expect(screen.getByText('Câu 1')).toBeInTheDocument();
  });

    it('keeps parent and child list labels semantic while normal bold stays separate in lessons', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Dữ liệu AI',
          fallbackText: 'Dữ liệu thô và làm sạch',
          blocks: [{
            type: 'lesson',
            slides: [
              {
                title: 'Bước 1: Chuẩn bị dữ liệu',
                body: 'Dữ liệu là **nền tảng**.\n\n- **Dữ liệu thô**: văn bản, hình ảnh\n  - **Văn bản**: tập tin\n    - **Văn bản có nhãn**: CSV\n- **Làm sạch**: loại bỏ nhiễu',
              },
              { title: 'Bước 2', body: 'Huấn luyện' },
            ],
          }],
        })}
      />
    );
    const lesson = screen.getByTestId('rich-ui-lesson');
    expect(lesson.querySelector('.tomni-rich-ui-lesson-slide > strong')?.textContent).toBe('Bước 1: Chuẩn bị dữ liệu');
    const list = lesson.querySelector('.tomni-rich-ui-lesson-copy > ul');
        expect(list?.querySelector('li strong')?.textContent).toBe('Dữ liệu thô');
    expect(list?.querySelector('li ul li strong')?.textContent).toBe('Văn bản');
    expect(list?.querySelector('li ul li ul li strong')?.textContent).toBe('Văn bản có nhãn');
    expect(lesson.querySelector('.tomni-rich-ui-lesson-copy > p > strong')?.textContent).toBe('nền tảng');
  });

  it('renders long Markdown safely and lets the learner choose, check and revisit a multiple-choice answer', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'MCP quiz',
          fallbackText: 'MCP choices',
          blocks: [
            {
              type: 'lesson',
              slides: [
                {
                  title: 'MCQ',
                  body: '### Kiến thức **quan trọng**\n\nĐoạn dài không có khoảng trống: ' + 'x'.repeat(250),
                  question: 'MCP là gì?',
                  options: ['API đóng', 'Giao thức mở', 'Game engine', 'Trình duyệt'],
                  correctIndex: 1,
                  reveal: '**MCP** là giao thức mở.',
                },
                { title: 'Bài tiếp', body: 'Nội dung thứ hai' },
              ],
            },
          ],
        })}
      />
    );
    expect(screen.getByRole('heading', { name: /Kiến thức quan trọng/ })).toBeInTheDocument();
    expect(screen.queryByText('### Kiến thức')).toBeNull();
    expect(screen.getByText(/Đoạn dài không có khoảng trống/)).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Kiểm tra đáp án' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Giao thức mở/));
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra đáp án' }));
    expect(screen.getByText('Chính xác!')).toBeInTheDocument();
    expect(screen.getByText(/là giao thức mở/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
    expect(screen.getByText('Chính xác!')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Trả lời lại' }));
    expect(screen.getByRole('button', { name: 'Kiểm tra đáp án' })).toBeDisabled();
  });

  it('accepts free-form answers without falsely auto-grading them', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Viết',
          fallbackText: 'Tự luận',
          blocks: [
            {
              type: 'lesson',
              slides: [
                {
                  title: 'Tự luận',
                  body: 'Giải thích cách hoạt động.',
                  question: 'Bạn hiểu thế nào?',
                  allowTextAnswer: true,
                  reveal: 'Một câu trả lời tham khảo.',
                },
                { title: 'Kết thúc', body: 'Hoàn thành!' },
              ],
            },
          ],
        })}
      />
    );
    const input = screen.getByRole('textbox', { name: 'Câu trả lời của bạn' });
    fireEvent.change(input, { target: { value: 'Trả lời của tôi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi câu trả lời' }));
    expect(screen.getByText(/Đã ghi nhận câu trả lời/)).toBeInTheDocument();
    expect(screen.getByText('Một câu trả lời tham khảo.')).toBeInTheDocument();
  });

  it('renders a structured comparison as a semantic table', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Compare',
          fallbackText: 'Read faster',
          blocks: [
            {
              type: 'table',
              columns: ['Tool', 'Time'],
              rows: [
                ['Read', '1.6s'],
                ['Map', '2s'],
              ],
            },
          ],
        })}
      />
    );
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Time' })).toBeInTheDocument();
  });

  it('falls back to text for malformed or unsupported component input', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 99,
          title: 'Unknown',
          fallbackText: 'Readable fallback',
          blocks: [{ type: 'custom', code: 'alert(1)' }],
        })}
      />
    );
    expect(screen.getByTestId('rich-ui-fallback')).toBeInTheDocument();
    expect(screen.getByText('Readable fallback')).toBeInTheDocument();
  });
});
