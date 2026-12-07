import { describe, expect, test, vi } from 'vitest';
import { createClaudeBillingInference } from '../src/claudeBillingInference.js';

const request = { model: 'claude-example', messages: [{ role: 'user', content: 'Hello' }], max_tokens: 128 };
const fixture = () => {
  const getAccessToken = vi.fn(async (owner: string) => 'fixture-' + owner);
  const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ choices: [{ message: { content: 'Hi' } }] })
  );
  return {
    getAccessToken,
    fetchImpl,
    transport: createClaudeBillingInference({ billing: { getAccessToken }, fetchImpl: fetchImpl as typeof fetch }),
  };
};
describe('Claude linked billing inference', () => {
  test('uses only the linked customer credential and fixed destination', async () => {
    const f = fixture();
    await expect(f.transport.chat('alice', request)).resolves.toMatchObject({ kind: 'json' });
    await f.transport.chat('bob', request);
    expect(f.getAccessToken.mock.calls).toEqual([['alice'], ['bob']]);
    for (const [index, [url, init]] of f.fetchImpl.mock.calls.entries()) {
      expect(String(url)).toBe('https://api.anthropic.com/v1/chat/completions');
      expect(init?.redirect).toBe('error');
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe('Bearer fixture-' + (index === 0 ? 'alice' : 'bob'));
      expect(headers.has('x-api-key')).toBe(false);
      expect(JSON.parse(String(init?.body))).toEqual({ ...request, stream: false });
    }
  });
  test('rejects invalid and billable tool or identity override parameters before obtaining any credential', async () => {
    const f = fixture();
    for (const input of [
      { ...request, billing_policy: { bill_to: 'self' } },
      { ...request, user_profile_id: 'uprof_other' },
      { ...request, tools: [] },
      { ...request, api_key: 'fixture' },
      { ...request, max_tokens: 8193 },
      { ...request, messages: [{ role: 'tool', content: 'test' }] },
      { ...request, messages: [{ role: 'user', content: 'x'.repeat(300000) }] },
    ])
      await expect(f.transport.chat('alice', input)).rejects.toThrow('CLAUDE_BILLING_REQUEST_INVALID');
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  test('never falls back or retries a billable request when a customer credential is absent or refused', async () => {
    const f = fixture();
    f.getAccessToken.mockResolvedValueOnce('');
    await expect(f.transport.chat('alice', request)).rejects.toThrow('CLAUDE_BILLING_REAUTH_REQUIRED');
    expect(f.fetchImpl).not.toHaveBeenCalled();
    for (const [status, code] of [
      [401, 'REAUTH_REQUIRED'],
      [402, 'INFERENCE_DENIED'],
      [403, 'INFERENCE_DENIED'],
      [429, 'RATE_LIMITED'],
      [503, 'PROVIDER_FAILED'],
    ] as const) {
      f.fetchImpl.mockResolvedValueOnce(Response.json({ error: 'sensitive detail' }, { status }));
      await expect(f.transport.chat('alice', request)).rejects.toThrow('CLAUDE_BILLING_' + code);
    }
    expect(f.fetchImpl).toHaveBeenCalledTimes(5);
  });
  test('paginates only the pinned models endpoint and rejects repeated cursors', async () => {
    const f = fixture();
    f.fetchImpl.mockResolvedValueOnce(
      Response.json({ data: [{ id: 'one', display_name: 'One' }], has_more: true, last_id: 'one' })
    );
    f.fetchImpl.mockResolvedValueOnce(Response.json({ data: [{ id: 'two' }], has_more: false }));
    await expect(f.transport.models('alice')).resolves.toEqual({
      models: [
        { id: 'one', displayName: 'One' },
        { id: 'two', displayName: 'two' },
      ],
      complete: true,
    });
    expect(String(f.fetchImpl.mock.calls[1][0])).toBe('https://api.anthropic.com/v1/models?limit=100&after_id=one');
    for (let i = 0; i < 2; i++)
      f.fetchImpl.mockResolvedValueOnce(Response.json({ data: [{ id: 'one' }], has_more: true, last_id: 'one' }));
    await expect(f.transport.models('alice')).rejects.toThrow('CLAUDE_BILLING_RESPONSE_INVALID');
  });
  test('streams event bytes without buffering the entire completion and rejects incorrect content type', async () => {
    const f = fixture();
    const event = 'data: {"choices":[]}\n\ndata: [DONE]\n\n';
    f.fetchImpl.mockResolvedValueOnce(new Response(event, { headers: { 'content-type': 'text/event-stream' } }));
    const result = await f.transport.chat('alice', { ...request, stream: true });
    expect(result.kind).toBe('stream');
    if (result.kind === 'stream') expect(await new Response(result.body).text()).toBe(event);
    await expect(f.transport.chat('alice', { ...request, stream: true })).rejects.toThrow(
      'CLAUDE_BILLING_RESPONSE_INVALID'
    );
  });
  test('honors pre-cancelled inference without touching the vault or provider', async () => {
    const f = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(f.transport.chat('alice', request, controller.signal)).rejects.toThrow();
    expect(f.getAccessToken).not.toHaveBeenCalled();
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  test('bounds both JSON and streaming response sizes', async () => {
    const f = fixture();
    f.fetchImpl.mockResolvedValueOnce(Response.json({ choices: [{ content: 'x'.repeat(5 * 1024 * 1024) }] }));
    await expect(f.transport.chat('alice', request)).rejects.toThrow('CLAUDE_BILLING_RESPONSE_LIMIT');
    f.fetchImpl.mockResolvedValueOnce(
      new Response('x'.repeat(5 * 1024 * 1024), { headers: { 'content-type': 'text/event-stream' } })
    );
    const result = await f.transport.chat('alice', { ...request, stream: true });
    if (result.kind !== 'stream') throw new Error('expected stream');
    await expect(new Response(result.body).text()).rejects.toThrow('CLAUDE_BILLING_RESPONSE_LIMIT');
  });
});
