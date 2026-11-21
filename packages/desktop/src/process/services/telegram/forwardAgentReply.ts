import type { TomniRemoteEventPayload } from '@process/services/remoteGateway/types';
import { projectHubToolTrace } from '@process/system/hubActivity/hubToolTrace';
import { toolActionDescription } from '@process/system/hubActivity/hubToolOverview';

/**
 * Send completed native turns and persisted finish events through the same
 * Telegram delivery path. The channel itself checks conversation ownership,
 * message identity, duplicate delivery and external egress permission.
 */
export const forwardTelegramAgentEvent = (
    event: TomniRemoteEventPayload,
  forwardCompleted: (payload: unknown) => Promise<void>,
  forwardStep?: (payload: unknown) => Promise<void>
): Promise<void> | undefined => {
  if (event.kind === 'conversation.completed') return forwardCompleted(event.payload);
  if (event.kind === 'conversation.response' && event.payload && typeof event.payload === 'object'
    && (event.payload as { type?: unknown }).type === 'tool_group') return forwardStep?.(event.payload);
  if (event.kind !== 'conversation.response' || !event.payload || typeof event.payload !== 'object') {
    return undefined;
  }
  const response = event.payload as {
    type?: unknown; conversation_id?: unknown; msg_id?: unknown; data?: { state?: unknown };
  };
  // This event fires after the assistant text is persisted, before turnCompleted.
    if (response.type !== 'finish' || response.data?.state !== 'ai_waiting_input'
    || typeof response.conversation_id !== 'string' || typeof response.msg_id !== 'string') return undefined;
  return forwardCompleted({
    session_id: response.conversation_id,
    state: 'ai_waiting_input',
    last_message: { id: response.msg_id, type: 'text', content: null },
  });
};

/** A Telegram notification is public egress: do not forward native tool args/results. */
const PRIVATE_FILENAME = /(?:secret|token|password|credential|private|session|cookie|api.key|auth|patient|payroll|account|id_rsa|\.env|\.pem|\.key)/iu;
const SAFE_FILE_EXTENSION = /^(?:md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|py|json|html|css|scss|yml|yaml|xml|toml|rs|go|java|sql|csv)$/iu;
const FILE_TOOL = /(?:^|[_.:\s-])(?:read|reading|read_file|write|edit|editing|patch|replace|file_read|file_edit)(?:$|[_.:\s-])|filechange|fileread/iu;

const safeTelegramFilename = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > 2_000 || value.includes('[REDACTED]')) return undefined;
  const basename = value.trim().replace(/\\/gu, '/').split('/').at(-1) ?? '';
  if (basename.length > 68 || PRIVATE_FILENAME.test(basename) || basename.startsWith('.')) return undefined;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._()-]{0,62}\.[a-z0-9]{1,5}$/iu.test(basename)) return undefined;
  if (!SAFE_FILE_EXTENSION.test(basename.split('.').at(-1) ?? '')) return undefined;
  return basename;
};

const fileFromRedactedInput = (value: unknown, depth = 0): string | undefined => {
  if (depth > 3 || !value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const fields = value as Record<string, unknown>;
  for (const key of ['filePath', 'file_path', 'relPath', 'relativePath', 'path', 'filename', 'targetFile']) {
    const match = Object.entries(fields).find(([candidate]) => candidate.toLowerCase() === key.toLowerCase());
    if (match) return safeTelegramFilename(match[1]);
  }
  for (const key of ['input', 'arguments', 'args', 'params', 'parameters', 'options']) {
    const match = Object.entries(fields).find(([candidate]) => candidate.toLowerCase() === key);
    if (match) {
      const found = fileFromRedactedInput(match[1], depth + 1);
      if (found) return found;
    }
  }
  return undefined;
};

const GENERIC_TASKS: Readonly<Record<string, string>> = {
  tomny_glob: 'Đang liệt kê tệp trong dự án',
  ide_glob: 'Đang liệt kê tệp trong dự án',
  tomny_map: 'Đang xem cấu trúc dự án',
  ide_map: 'Đang xem cấu trúc dự án',
  tomny_compass: 'Đang phân tích mã nguồn',
  ide_compass: 'Đang phân tích mã nguồn',
  ide_research: 'Đang nghiên cứu mã nguồn',
  workflow_run: 'Đang thực hiện quy trình',
  workflow_setup: 'Đang chuẩn bị quy trình',
  desktop_windows: 'Đang kiểm tra các cửa sổ',
  desktop_screenshot: 'Đang kiểm tra màn hình',
  desktop_launch_app: 'Đang mở ứng dụng',
  desktop_session_start: 'Đang yêu cầu điều khiển cửa sổ',
  desktop_session_stop: 'Đang kết thúc phiên điều khiển',
  desktop_session_status: 'Đang kiểm tra phiên điều khiển',
  desktop_focus: 'Đang chọn cửa sổ',
  desktop_move: 'Đang di chuyển con trỏ',
  desktop_click: 'Đang nhấp chuột',
  desktop_drag: 'Đang kéo thả',
  desktop_scroll: 'Đang cuộn màn hình',
  desktop_type: 'Đang nhập văn bản',
  desktop_key: 'Đang sử dụng bàn phím',
  browser_open: 'Đang mở trang web',
  browser_open_external: 'Đang yêu cầu mở trình duyệt',
  browser_click: 'Đang thao tác trên trang web',
  browser_type: 'Đang nhập trên trang web',
  browser_snapshot: 'Đang kiểm tra trang web',
  StartAction: 'Đang chuẩn bị thực thi yêu cầu',
};

/**
 * Renders a human activity, not a technical MCP name.
 * Only a screened basename survives; search queries, browser URLs, commands,
 * typed text and raw tool descriptions/results never enter Telegram.
 */
export const renderTelegramAgentToolActivity = (raw: unknown): string | undefined => {
  const trace = projectHubToolTrace(raw);
    if (!trace || !trace.name.trim() || [...trace.name].some((char) => char.charCodeAt(0) < 32)) return undefined;
  const name = trace.name;
  let file: string | undefined;
  if (FILE_TOOL.test(name) && trace.input) {
    try {
      file = fileFromRedactedInput(JSON.parse(trace.input));
    } catch {
      // A malformed or redacted argument is deliberately not displayed.
    }
  }
  const safeTrace = {
    ...trace,
    input: file ? JSON.stringify({ filePath: file }) : undefined,
  };
  const action = GENERIC_TASKS[name] ?? toolActionDescription({ ...safeTrace, status: 'running' });
  const doing = action.startsWith('Đang dùng ') ? 'Đang xử lý tác vụ' : action;
  const finished = doing.replace(/^Đang /u, 'Đã ');
  const failed = doing.replace(/^Đang /u, 'Không thể ');
  const message = trace.status === 'error' ? failed : trace.status === 'done' ? finished : doing;
  const emoji = trace.status === 'error' ? '⚠️' : trace.status === 'done' ? '✅'
        : doing.startsWith('Đang đọc ') ? '📖'
      : doing.startsWith('Đang chỉnh sửa ') ? '✏️'
        : name.startsWith('browser_') ? '🌐'
          : name.startsWith('desktop_') ? '🖥️'
            : /search|glob|grep/iu.test(name) ? '🔎' : '🔄';
  return emoji + ' ' + message;
};

