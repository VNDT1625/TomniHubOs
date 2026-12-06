import { describe, it, expect, vi } from 'vitest';
import { consumeProviderTextStream } from '@process/services/security/providerExecution/providerTextStream';

const stream = async function* (parts: string[]) {
  for (const part of parts) yield Buffer.from(part);
};
describe('real upstream text streaming', () => {
  it('delivers actual deltas across split SSE frames and retains usage', async () => {
    const delta = vi.fn(async () => {});
    const result = await consumeProviderTextStream(stream([
      'data: {"choices":[{"delta":{"content":"Xin ',
      'chào"}}]}\r\n\r\n',
      'data: {"choices":[{"delta":{"content":" bạn"},"finish_reason":"stop"}]}\n\n',
      'data: {"choices":[],"usage":{"total_tokens":7}}\n\n',
      'data: [DONE]\n\n',
    ]), delta);
    expect(delta.mock.calls).toEqual([['Xin chào'], [' bạn']]);
    expect(JSON.parse(result)).toEqual({choices:[{message:{content:'Xin chào bạn'}}],usage:{total_tokens:7}});
  });
    it('forwards only provider-visible thinking separately from answer text', async () => {
    const answer = vi.fn(async () => {});
    const thinking = vi.fn(async () => {});
    const frames = [
      { choices: [{ delta: { reasoning_content: 'openai ' } }] },
      { choices: [{ delta: { reasoning: 'alias ' } }] },
      { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'claude ' } },
      { type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'not text' } },
      { type: 'response.reasoning_summary_text.delta', delta: 'summary ' },
      { candidates: [{ content: { parts: [{ thought: true, text: 'gemini ' }, { text: 'answer' }] } }] },
      { choices: [{ delta: { content: '!' }, finish_reason: 'stop' }] },
    ];
    const result = await consumeProviderTextStream(stream(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n')), answer, undefined, undefined, thinking);
    expect(thinking.mock.calls).toEqual([['openai '], ['alias '], ['claude '], ['summary '], ['gemini ']]);
    expect(answer.mock.calls).toEqual([['answer'], ['!']]);
    expect(JSON.parse(result).choices[0].message).toEqual({ content: 'answer!' });
  });
  it('does not emit thinking when no provider-visible thinking is returned', async () => {
    const thinking = vi.fn(async () => {});
    await consumeProviderTextStream(stream(['data: {"choices":[{"delta":{"content":"hello"},"finish_reason":"stop"}],"usage":{"reasoning_tokens":10}}\n\n']), undefined, undefined, undefined, thinking);
    expect(thinking).not.toHaveBeenCalled();
  });
  it('normalizes Responses terminal usage', async () => {
    const delta = vi.fn(async () => {});
    const result = await consumeProviderTextStream(stream([
      'data: {"type":"response.output_text.delta","delta":"hello"}\n\n',
      'data: {"type":"response.completed","response":{"usage":{"input_tokens":2,"output_tokens":1}}}\n\n',
    ]),delta);
    expect(JSON.parse(result).usage).toEqual({input_tokens:2,output_tokens:1});
  });
  it('does not report an interrupted stream as success or silently drop tool calls', async () => {
    await expect(consumeProviderTextStream(stream(['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n']))).rejects.toThrow('PROVIDER_STREAM_INCOMPLETE');
    await expect(consumeProviderTextStream(stream(['data: {"choices":[{"delta":{"tool_calls":[{}]}}]}\n\n']))).rejects.toThrow('PROVIDER_STREAM_TOOL_UNSUPPORTED');
  });
});
