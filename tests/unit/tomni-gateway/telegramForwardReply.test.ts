import { describe, expect, it, vi } from 'vitest';
import { forwardTelegramAgentEvent, renderTelegramAgentToolActivity } from '@process/services/telegram/forwardAgentReply';

describe('Telegram completed-turn event routing', () => {
  it.each([
    ['tomny_read', 'Executing', { filePath: 'C:\\work\\docs\\README.md' }, '📖 Đang đọc README.md'],
    ['ide_read_file', 'Success', { filePath: 'src/App.tsx' }, '✅ Đã đọc App.tsx'],
    ['tomny_team_edit', 'Executing', { relPath: 'src/Home.tsx' }, '✏️ Đang chỉnh sửa Home.tsx'],
    ['tomny_search', 'Executing', { query: 'private search phrase' }, '🔎 Đang tìm trong dự án'],
    ['tomny_glob', 'Executing', { pattern: '**/*' }, '🔎 Đang liệt kê tệp trong dự án'],
    ['ide_map', 'Executing', {}, '🔄 Đang xem cấu trúc dự án'],
    ['workflow_run', 'Executing', { steps: [{ command: 'private command' }] }, '🔄 Đang thực hiện quy trình'],
    ['browser_open', 'Executing', { url: 'https://private.example.com/private' }, '🌐 Đang mở trang web'],
    ['desktop_type', 'Executing', { text: 'private typed text' }, '🖥️ Đang nhập văn bản'],
    ['desktop_screenshot', 'Executing', {}, '🖥️ Đang kiểm tra màn hình'],
    ['desktop_launch_app', 'Error', { app: 'private app name' }, '⚠️ Không thể mở ứng dụng'],
        ['unknown_tool', 'Executing', { note: 'private' }, '🔄 Đang xử lý tác vụ'],
    ['Read fixture file', 'Executing', { path: 'src/README.md' }, '📖 Đang đọc README.md'],
    ['fileChange', 'Executing', { file_path: 'src/Home.tsx' }, '✏️ Đang chỉnh sửa Home.tsx'],
    ['commandExecution', 'Executing', { command: 'echo secret' }, '🔄 Đang chạy lệnh'],
    ['browser_click', 'Executing', { url: 'https://private.example' }, '🌐 Đang thao tác trên trang web'],
  ] as const)('describes %s as an activity without forwarding raw arguments',
    (name, status, input, expected) => {
      expect(renderTelegramAgentToolActivity({ call_id: 'call-1', name, status, input })).toBe(expected);
    });

    it('never emits untrusted freeform ACP tool titles or injected text', () => {
    const rendered = renderTelegramAgentToolActivity({ call_id: 'acp-1', name: 'TOKENSECRET unusual action', status: 'Executing', input: {} });
    expect(rendered).toBe('🔄 Đang xử lý tác vụ');
    expect(rendered).not.toContain('TOKENSECRET');
  });

  it.each([
    '.env',
    'my_api_token.json',
    'credentials.txt',
    'private.key',
    'README.md?key=abc',
    'line\ninjection.md',
    'payslip.pdf',
  ])('hides a private or malformed basename rather than leaking %s', (name) => {
    expect(renderTelegramAgentToolActivity({
      call_id: 'call-1', name: 'tomny_read', status: 'Executing',
      input: { filePath: 'C:/private/folder/' + name },
    })).toBe('📖 Đang đọc tệp');
  });

  it('screens full paths, user queries, tool outputs, and private fields before sending', () => {
    const events = [
      { call_id: 'a', name: 'tomny_read', status: 'Executing',
        input: { filePath: '/confidential/path/README.md', api_key: 'SENSITIVE_CREDENTIAL_XX' },
        description: 'SENSITIVE_CREDENTIAL_XX', result_display: 'SENSITIVE_CREDENTIAL_XX' },
      { call_id: 'b', name: 'tomny_command', status: 'Executing',
        input: { command: 'echo SENSITIVE_CREDENTIAL_XX' } },
      { call_id: 'c', name: 'browser_open', status: 'Executing',
        input: { url: 'https://secret.example/SENSITIVE_CREDENTIAL_XX' } },
      { call_id: 'd', name: 'ide_search', status: 'Executing',
        input: { query: 'SENSITIVE_CREDENTIAL_XX' } },
    ];
    const rendered = events.map(renderTelegramAgentToolActivity).join('\n');
    expect(rendered).toContain('Đang đọc README.md');
    for (const fragment of ['/confidential/', 'SENSITIVE_CREDENTIAL_XX', 'https://secret.example']) {
      expect(rendered).not.toContain(fragment);
    }
  });


  it('forwards native completed events unchanged', async () => {
    const forward = vi.fn(async () => undefined);
    const payload = { session_id: 'conv', state: 'ai_waiting_input', last_message: { id: 'reply' } };
    await forwardTelegramAgentEvent({ kind: 'conversation.completed', payload }, forward);
    expect(forward).toHaveBeenCalledOnce();
    expect(forward).toHaveBeenCalledWith(payload);
  });

  it('uses the persisted finish event as a fallback when completion is not emitted', async () => {
    const forward = vi.fn(async () => undefined);
    await forwardTelegramAgentEvent({
      kind: 'conversation.response',
      payload: { type: 'finish', conversation_id: 'conv', msg_id: 'assistant-42',
        data: { state: 'ai_waiting_input' } },
    }, forward);
    expect(forward).toHaveBeenCalledWith({
      session_id: 'conv', state: 'ai_waiting_input',
      last_message: { id: 'assistant-42', type: 'text', content: null },
    });
  });

    it('routes native Overview tool_group events to Telegram without forwarding other stream content', async () => {
    const completed = vi.fn(async () => undefined);
    const toolStep = vi.fn(async () => undefined);
    const payload = {
      conversation_id: 'conv', type: 'tool_group',
      data: [{ call_id: 'step-1', name: 'desktop_windows', status: 'Executing' }],
    };
    await forwardTelegramAgentEvent({ kind: 'conversation.response', payload }, completed, toolStep);
    expect(toolStep).toHaveBeenCalledExactlyOnceWith(payload);
    expect(completed).not.toHaveBeenCalled();
    expect(forwardTelegramAgentEvent({
      kind: 'conversation.response', payload: { type: 'content', conversation_id: 'conv', data: { content: 'private' } },
    }, completed, toolStep)).toBeUndefined();
  });

  it('never forwards user input, partial content, failed turns or unrelated core events', async () => {
    const forward = vi.fn(async () => undefined);
    const events = [
      { kind: 'conversation.response', payload: { type: 'content', conversation_id: 'conv', msg_id: 'reply' } },
      { kind: 'conversation.response', payload: { type: 'finish', conversation_id: 'conv', msg_id: 'reply', data: { state: 'error' } } },
      { kind: 'conversation.response', payload: { type: 'finish', conversation_id: 'conv', data: { state: 'ai_waiting_input' } } },
      { kind: 'core', payload: { type: 'completed' } },
    ] as const;
    for (const event of events) {
      expect(forwardTelegramAgentEvent(event, forward)).toBeUndefined();
    }
    expect(forward).not.toHaveBeenCalled();
  });
});
