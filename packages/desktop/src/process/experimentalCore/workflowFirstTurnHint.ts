/**
 * Turn-local Workflow-first hint, placed next to the latest task rather than
 * buried in the generic surface system prompt. This only recommends tools
 * already granted by the current Surface; it does not execute or elevate any.
 */
export const bulkReadDirectory = (request: string): string | null => {
  if (request.length > 4_000) return null;
  const match = /(?:đọc|xem|read|scan)\s+(?:tất cả|toàn bộ|all|every)\s+(?:các\s+)?(?:files?|tệp|tài liệu|documents?|docs)?[^\n\r]{0,65}?(?:trong|ở|in|under|from)\s+(?:thư\s+mục\s+|folder\s+)?[`"'“”]?([\w.-]+(?:\/[\w.-]+)*)/iu.exec(request);
  const candidate = match?.[1];
  if (!candidate || candidate.length > 160 || candidate.split('/').some((part) => part === '..' || part === '.')) return null;
  return candidate;
};

const TOOL_INTENT = /(?:\b(?:files?|folders?|directories|search|inspect|analy[sz]e|review|repo|tests?|read|edit|code|debug|fix|bug|implement|refactor|function|compare|find)\b|(?:file|thư mục|tệp|mã nguồn|kiểm tra|tìm kiếm|đọc|sửa|phân tích|chạy test|lỗi|tìm|so sánh|triển khai|tái cấu trúc))/iu;

export const buildWorkflowFirstTurnHint = (
  request: string,
        options: { workflowAvailable: boolean; globAvailable: boolean; readAvailable: boolean; workspace?: string }
): string => {
  if (!options.workflowAvailable || !TOOL_INTENT.test(request)) return '';
  const directory = options.globAvailable && options.readAvailable ? bulkReadDirectory(request) : null;
  const universal = [
    '[Host tool routing — current turn, trusted runtime guidance]',
                'Do an INTERNAL pre-action decision before acting: (1) no tool needed? answer directly; (2) one action? use direct tool; (3) two or more predictable actions? build a workflow.',
    'No planning MCP tool is needed. Never call a tool simply to record a plan. The host independently checks clear multi-step requests.',
    'Before your FIRST tool call, identify the next 2–5 useful, already-authorized actions.',
    'When two or more are predictable, STRONGLY PREFER a single workflow_run over individual tool calls.',
        'This includes independent work and consecutive calls with dependsOn; do not wait for a complete long-term plan.',
    'Simple workflow: provide steps with id, tool and input only; independent steps run in parallel and smart delivery is the default. Add dependsOn or conditions only when required.',
    'When reading all data, set delivery.preview=false to avoid duplicate previews. Retrieve omitted outputs with workflow_result_get {requests:[{resultRef,offset}],limit:16000}; up to 8 unique refs share the budget adaptively. Continue partial results at nextOffset and re-submit unreturned requests. Do not retrieve already included outputs.',
    'Use a direct tool when there is only one useful action, an authorization is missing, or a model observation is essential before the next step.',
  ];
  if (directory) {
    // Stringified source keeps quoting correct; it is guidance, not a tool call.
    const steps = [
                        { id: 'find', tool: 'tomny_glob', input: { ...(options.workspace ? { dir: options.workspace } : {}), pattern: directory + '/**/*', maxResults: 33 } },
      { id: 'read_all', tool: 'tomny_read', input: { maxBytes: 24000 }, dependsOn: ['find'],
        foreach: { stepId: 'find', source: 'files', inputKey: 'filePath', maxItems: 32 } },
    ];
    universal.push(
                        'This is a verified READ-ALL DIRECTORY intent. The FIRST EXECUTION tool must be workflow_run with these dependent glob and fan-out read steps:',
      JSON.stringify({ steps, delivery: { mode: 'smart' } }),
      'Do not call tomny_read on individual files after glob. One workflow discovers and reads the set.',
      'A limit, truncation, permission denial, or missing tool must be reported; never pretend all files were read.'
    );
  }
  universal.push('[/Host tool routing]');
  return universal.join('\n');
};
