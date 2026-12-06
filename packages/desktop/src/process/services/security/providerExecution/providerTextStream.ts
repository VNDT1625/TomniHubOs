/** Normalizes upstream answer and provider-visible thinking SSE independently. Never fabricates deltas. */
type Row = Record<string, unknown>;
const obj = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {};
const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const str = (v: unknown): string => typeof v === 'string' ? v : '';
export const consumeProviderTextStream = async (
  chunks: AsyncIterable<Buffer | string>,
  onDelta?: (text: string) => Promise<void>,
  signal?: AbortSignal,
    maxBytes = 1024 * 1024,
  onThinkingDelta?: (text: string) => Promise<void>

): Promise<string> => {
  const decoder = new TextDecoder();
  let bytes = 0, pending = '', content = '', terminal = false;
  let usage: Row = {};
  const processEvent = async (event: string) => {
    const data = event.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data === '[DONE]') { terminal = true; return; }
    const value = obj(JSON.parse(data));
    const type = str(value.type);
    if (value.error || type === 'error' || type === 'response.failed' || type === 'response.incomplete') throw new Error('PROVIDER_STREAM_FAILED');
    const choice = obj(arr(value.choices)[0]);
    const delta = obj(choice.delta);
    if (delta.tool_calls || delta.function_call || choice.finish_reason === 'tool_calls' || type.includes('function_call') || obj(value.content_block).type === 'tool_use' || obj(value.item).type === 'function_call') throw new Error('PROVIDER_STREAM_TOOL_UNSUPPORTED');
    const candidate = obj(arr(value.candidates)[0]);
        const parts = arr(obj(candidate.content).parts).map(obj);
    const block = obj(value.content_block);
    const blockDelta = obj(value.delta);
    const thinking = type === 'response.reasoning_summary_text.delta' ? str(value.delta)
      : type === 'content_block_delta' && blockDelta.type === 'thinking_delta' ? str(blockDelta.thinking)
      : type === 'content_block_start' && block.type === 'thinking' ? str(block.thinking)
      : str(delta.reasoning_content) || str(delta.reasoning) || parts.filter(part => part.thought === true).map(part => str(part.text)).join('');
    if (thinking && onThinkingDelta) await onThinkingDelta(thinking);
    const text = type === 'response.output_text.delta' ? str(value.delta)
      : type === 'content_block_delta' ? (blockDelta.type === 'thinking_delta' ? '' : str(blockDelta.text))
      : str(delta.content) || parts.filter(part => part.thought !== true).map(part => str(part.text)).join('');
    if (text) {
      content += text;
      if (onDelta) await onDelta(text);
    }
    if (value.usage) usage = {...usage, ...obj(value.usage)};
    if (value.usageMetadata) {
      const u = obj(value.usageMetadata);
      usage = {...usage, prompt_tokens:u.promptTokenCount, completion_tokens:u.candidatesTokenCount, total_tokens:u.totalTokenCount};
    }
    if (type === 'message_start') usage = {...usage, ...obj(obj(value.message).usage)};
    if (type === 'response.completed') {
      usage = {...usage, ...obj(obj(value.response).usage)};
      terminal = true;
    }
    if (type === 'message_stop' || choice.finish_reason || candidate.finishReason) terminal = true;
  };
  const flush = async () => {
    while (true) {
      const match = /\r?\n\r?\n/u.exec(pending);
      if (!match || match.index === undefined) break;
      const event = pending.slice(0,match.index);
      pending = pending.slice(match.index+match[0].length);
      await processEvent(event);
    }
  };
  for await (const chunk of chunks) {
    if (signal?.aborted) throw new Error('PROVIDER_STREAM_ABORTED');
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    bytes += buf.length;
    if (bytes > maxBytes) throw new Error('PROVIDER_STREAM_TOO_LARGE');
    pending += decoder.decode(buf,{stream:true});
    await flush();
  }
  pending += decoder.decode();
  await flush();
  if (pending.trim()) await processEvent(pending);
  if (!terminal) throw new Error('PROVIDER_STREAM_INCOMPLETE');
  return JSON.stringify({choices:[{message:{content}}], usage});
};
