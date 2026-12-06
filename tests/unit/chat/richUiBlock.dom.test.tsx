import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RichUiBlock from '@/renderer/components/Markdown/richUi/RichUiBlock';
import { ConversationProvider } from '@/renderer/hooks/context/ConversationContext';
import { emitter } from '@/renderer/utils/emitter';
const { saveHtml } = vi.hoisted(() => ({
  saveHtml: vi.fn().mockResolvedValue({ canceled: false, path: 'C:/exports/projectile-lab.html' }),
}));
vi.mock('@/common', () => ({ ipcBridge: { richUiExport: { saveHtml: { invoke: saveHtml } } } }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));

afterEach(cleanup);

describe('assistant rich UI renderer', () => {
  it('requires a valid form answer and hands a draft to only the current conversation',()=>{
    const listener=vi.fn((id:string,draft:string,ack:()=>void)=>{ack();});
    emitter.on('sendbox.appendReviewedDraft',listener);
    try {
      render(<ConversationProvider value={{conversation_id:'current-chat',type:'tomnyagentic'}}><RichUiBlock source={JSON.stringify({version:1,title:'Request',fallbackText:'Choose an option',blocks:[{type:'form',action:'draft',prompt:'Review configuration',fields:[{id:'choice',label:'Choice',kind:'select',options:['A','B'],required:true}]}]})}/></ConversationProvider>);
      const button=screen.getByRole('button',{name:'Soạn yêu cầu'});
      expect(button).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Choice *'),{target:{value:'B'}});
      fireEvent.click(button);
      expect(listener).toHaveBeenCalledWith('current-chat',expect.stringContaining('"value": "B"'),expect.any(Function));
      expect(screen.getByText('Kiểm tra nội dung trong ô chat trước khi gửi.')).toBeInTheDocument();
    } finally { emitter.off('sendbox.appendReviewedDraft',listener); }
  });
  it('composes an existing native chart renderer inside Rich UI',()=>{
    render(<RichUiBlock source={JSON.stringify({version:1,title:'Mixed UI',fallbackText:'A: 2, B: 5',blocks:[{type:'layout',direction:'column',children:[{type:'text',text:'Data'},{type:'chart',chart:{type:'bar',labels:['A','B'],series:[{name:'Count',data:[2,5]}]}}]}]})}/>);
    expect(screen.getByTestId('chart-block')).toBeInTheDocument();
  });
  it('renders composed native UI in the same rich message', () => {
    render(<RichUiBlock source={JSON.stringify({version:1,title:'Composition',fallbackText:'Readable',blocks:[{type:'layout',direction:'row',children:[{type:'text',text:'Context'},{type:'metrics',items:[{label:'Count',value:'42'}]}]}]})}/>);
    expect(screen.getByText('Context')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(document.querySelector('.tomni-rich-ui-layout[data-direction="row"]')).not.toBeNull();
  });
  it('updates a native interactive RAM model and resets without another chat turn', () => {
    render(<RichUiBlock source={JSON.stringify({version:1,title:'RAM',fallbackText:'Illustrative allocation',blocks:[{type:'interactive',controls:[{id:'ram',label:'RAM size',kind:'segmented',initial:16,options:[{label:'8 GB',value:8},{label:'16 GB',value:16}]},{id:'agents',label:'Agents',kind:'slider',initial:3,min:1,max:8,step:1}],outputs:[{label:'System',expr:4,unit:'GB'},{label:'Used by agents',expr:{op:'mul',args:[1.5,{ref:'agents'}]},unit:'GB'},{label:'Remaining',expr:{op:'sub',args:[{ref:'ram'},{op:'add',args:[4,{op:'mul',args:[1.5,{ref:'agents'}]}]}]},unit:'GB'}],bar:true}]})}/>);
    expect(screen.getByTestId('rich-ui-interactive')).toBeInTheDocument();
    expect(screen.getByText('7.5 GB')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Agents'),{target:{value:'4'}});
    expect(screen.getAllByText('6 GB')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button',{name:'8 GB'}));
    expect(screen.getByText('-2 GB')).toBeInTheDocument();
    expect(screen.getByText('Không thể biểu diễn tỷ lệ khi có giá trị âm hoặc không xác định.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Đặt lại'}));
    expect(screen.getByText('7.5 GB')).toBeInTheDocument();
  });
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
    const { container } = render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: '4 cải tiến nên làm tiếp theo',
          fallbackText: '1. Mermaid\n2. Thụt lề\n3. QuickView\n4. Kiểm thử',
          blocks: [
            {
              type: 'feature-list',
              items: [
                {
                  title: 'Hiển thị Mermaid và công thức toán học',
                  description: 'Render `sequenceDiagram` và công thức.',
                  icon: 'workflow',
                  badge: 'Ưu tiên 1',
                  tone: 'success',
                },
                { title: 'Phân cấp và thụt lề nội dung', description: 'Căn lề toàn bộ section.', icon: 'list-tree' },
                { title: 'Nâng cấp QuickView', description: 'Thêm mục lục và tìm kiếm.', icon: 'book' },
                { title: 'Kiểm thử giao diện', description: 'Đảm bảo responsive.', icon: 'monitor' },
              ],
            },
          ],
        })}
      />
    );
    const list = screen.getByTestId('rich-ui-feature-list');
    expect(list.tagName).toBe('OL');
    expect(list.querySelectorAll(':scope > li')).toHaveLength(4);
    expect(list.querySelectorAll('.tomni-rich-ui-feature-symbol svg')).toHaveLength(4);
    expect(list.querySelector('li .tomni-rich-ui-feature-heading strong')?.textContent).toBe(
      '1. Hiển thị Mermaid và công thức toán học'
    );
    expect(screen.getByText('Ưu tiên 1').className).toContain('tomni-rich-ui-feature-badge--success');
    expect(list.querySelectorAll('.tomni-rich-ui-feature-badge')).toHaveLength(1);
    expect(list.querySelector('code')?.textContent).toBe('sequenceDiagram');
    const editorial = container.querySelector('.tomni-rich-ui--feature-list');
    expect(editorial).not.toBeNull();
    expect(editorial?.querySelector(':scope > .tomni-rich-ui-header > strong')?.textContent).toBe(
      '4 cải tiến nên làm tiếp theo'
    );
    expect(
      editorial?.querySelector(':scope > .tomni-rich-ui-body > .tomni-adaptive > .tomni-rich-ui-features')
    ).not.toBeNull();
    expect(container.querySelector('.tomni-rich-ui--feature-list a, .tomni-rich-ui--feature-list img')).toBeNull();
    fireEvent.click(screen.getByText('Xem bản văn bản'));
    expect(screen.getByText(/1. Mermaid/)).toBeInTheDocument();
  });

  it('shows callouts, timeline, accordion and keyboard-accessible tabs from the same schema', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Visual Gallery',
          fallbackText: 'All blocks',
          blocks: [
            { type: 'callouts', items: [{ title: 'Chú ý', body: 'Cảnh báo an toàn', tone: 'warning' }] },
            {
              type: 'timeline',
              items: [
                { title: 'Design', description: 'Draft', when: 'Q1' },
                { title: 'Test', description: 'Validated' },
              ],
            },
            { type: 'accordion', items: [{ title: 'Xem chi tiết', body: 'Nội dung chi tiết' }] },
            {
              type: 'tabs',
              tabs: [
                { label: 'Tổng quan', body: 'Nội dung tab A' },
                { label: 'Kỹ thuật', body: 'Nội dung tab B' },
              ],
            },
          ],
        })}
      />
    );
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
          blocks: [
            {
              type: 'lesson',
              slides: [
                {
                  title: 'Bước 1: Chuẩn bị dữ liệu',
                  body: 'Dữ liệu là **nền tảng**.\n\n- **Dữ liệu thô**: văn bản, hình ảnh\n  - **Văn bản**: tập tin\n    - **Văn bản có nhãn**: CSV\n- **Làm sạch**: loại bỏ nhiễu',
                },
                { title: 'Bước 2', body: 'Huấn luyện' },
              ],
            },
          ],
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

    it('renders a single-column semantic table rather than dropping a valid list of values', () => {
    render(<RichUiBlock source={JSON.stringify({ version: 1, title: 'Values', fallbackText: 'Values', blocks: [{ type: 'table', columns: ['A'], rows: [['1'], ['2'], ['3']] }] })} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'A' })).toBeInTheDocument();
        expect(screen.getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['1', '2', '3']);
  });

  it('renders an interactive bounded projectile microsim and updates observables locally', () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Projectile lab',
          fallbackText: 'A projectile follows a parabolic path.',
          blocks: [
            {
              type: 'microsim',
              title: 'Predict the trajectory',
              prompt: 'Predict what changes when the speed increases.',
              speed: 10,
              angleDeg: 45,
              gravity: 10,
              assumptions: ['No air resistance', 'Level ground'],
            },
          ],
        })}
      />
    );

    const simulation = screen.getByTestId('projectile-microsim');
    expect(simulation).toBeInTheDocument();
    expect(screen.getByText('10.0 m')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('slider', { name: 'Launch speed' }), { target: { value: '20' } });
    expect(screen.getByText('40.0 m')).toBeInTheDocument();
    expect(simulation.querySelector('.tomni-microsim-path')?.getAttribute('d')).toContain('M80.0,410.0');
    expect(screen.getByText(/No air resistance; Level ground/)).toBeInTheDocument();
  });

  it('exports a projectile microsim as inert portable HTML through the native bridge', async () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Projectile lab',
          fallbackText: 'A projectile follows a parabolic path.',
          blocks: [
            {
              type: 'microsim',
              title: 'Predict the trajectory',
              prompt: 'Increase speed.',
              speed: 10,
              angleDeg: 45,
              gravity: 10,
              assumptions: ['No air resistance'],
            },
          ],
        })}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Xuất HTML' }));
    await waitFor(() => expect(saveHtml).toHaveBeenCalledTimes(1));
    const payload = saveHtml.mock.calls[0]?.[0] as { html: string; label: string };
    expect(payload.label).toBe('Projectile lab');
    expect(payload.html).toContain('<svg');
    expect(payload.html).toContain('No air resistance');
    expect(payload.html).not.toContain('<button');
    expect(payload.html).not.toContain('<input');
  });

  it('renders and exports a governed architecture diagram through the production renderer', async () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Governed architecture',
          fallbackText: 'The Hub enforces policy and writes an audit receipt.',
          blocks: [
            {
              type: 'diagram',
              title: 'Trust boundary',
              nodes: [
                { id: 'user', label: 'User', description: 'Goal and consent', x: 150, y: 280 },
                { id: 'hub', label: 'Hub policy', description: 'Capabilities', x: 420, y: 280, tone: 'warning' },
                {
                  id: 'receipt',
                  label: 'Audit receipt',
                  description: 'Durable evidence',
                  x: 720,
                  y: 280,
                  tone: 'success',
                },
              ],
              edges: [
                { from: 'user', to: 'hub' },
                { from: 'hub', to: 'receipt' },
              ],
              legend: ['Hub decides policy', 'Every run writes evidence'],
            },
          ],
        })}
      />
    );

    const diagram = screen.getByTestId('visual-diagram');
    expect(diagram.querySelectorAll('svg .tomni-visual-diagram-node')).toHaveLength(3);
    expect(diagram.querySelectorAll('svg .tomni-visual-diagram-edge')).toHaveLength(2);
    expect(screen.getByText('Hub decides policy')).toBeInTheDocument();
    const exportCallsBefore = saveHtml.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Xuất HTML' }));
    await waitFor(() => expect(saveHtml).toHaveBeenCalledTimes(exportCallsBefore + 1));
    const payload = saveHtml.mock.calls.at(-1)?.[0] as { html: string; label: string };
    expect(payload.label).toBe('Governed architecture');
    expect(payload.html).toContain('<svg');
    expect(payload.html).toContain('Audit receipt');
    expect(payload.html).not.toContain('<button');
  });
  it('renders and exports a bounded floor plan through the production renderer', async () => {
    render(
      <RichUiBlock
        source={JSON.stringify({
          version: 1,
          title: 'Passive home',
          fallbackText: 'A living space connects to a courtyard.',
          blocks: [
            {
              type: 'floor-plan',
              title: 'Daylight plan',
              rooms: [
                { id: 'living', label: 'Living', x: 80, y: 100, width: 280, height: 180, tone: 'info' },
                { id: 'courtyard', label: 'Courtyard', x: 440, y: 100, width: 220, height: 180, tone: 'success' },
              ],
              circulation: [{ from: 'living', to: 'courtyard' }],
              assumptions: ['Conceptual plan', 'Not for construction'],
            },
          ],
        })}
      />
    );
    const plan = screen.getByTestId('floor-plan');
    expect(plan.querySelectorAll('.tomni-floor-plan-room')).toHaveLength(2);
    expect(plan.querySelectorAll('.tomni-floor-plan-circulation')).toHaveLength(1);
    const exportCallsBefore = saveHtml.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Xuất HTML' }));
    await waitFor(() => expect(saveHtml).toHaveBeenCalledTimes(exportCallsBefore + 1));
    const payload = saveHtml.mock.calls.at(-1)?.[0] as { html: string };
    expect(payload.html).toContain('Courtyard');
    expect(payload.html).not.toContain('<button');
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
