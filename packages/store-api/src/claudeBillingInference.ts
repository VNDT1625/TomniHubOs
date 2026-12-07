/**
 * Server-only Claude Platform linked billing transport. No personal subscription
 * relay, arbitrary destination, caller-supplied credential or operator key fallback.
 * Only invoke for an authenticated owner who explicitly requests inference.
 */
import type { createClaudeLinkedBillingService } from './claudeLinkedBilling.js';

const API = 'https://api.anthropic.com';
const MAX_REQUEST = 256 * 1024;
const MAX_RESPONSE = 4 * 1024 * 1024;
const MAX_PAGES = 10;
const idPattern = /^[a-zA-Z0-9._:-]{1,160}$/u;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const invalid = (): never => {
  throw new Error('CLAUDE_BILLING_REQUEST_INVALID');
};
const boundedJson = async (response: Response): Promise<unknown> => {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_RESPONSE) {
        await reader.cancel();
        throw new Error('CLAUDE_BILLING_RESPONSE_LIMIT');
      }
      chunks.push(part.value);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
    }
  } finally {
    reader.releaseLock();
  }
};
export type ClaudeBillingChat = Readonly<{
  model: string;
  messages: readonly Readonly<{ role: 'system' | 'user' | 'assistant'; content: string }>[];
  max_tokens: number;
  stream?: boolean;
}>;
export const parseClaudeBillingChat = (input: unknown): ClaudeBillingChat => {
  const row = object(input);
  if (Object.keys(row).some((key) => !['model', 'messages', 'max_tokens', 'stream'].includes(key))) invalid();
  const { model, messages, max_tokens, stream } = row;
  if (
    typeof model !== 'string' ||
    !idPattern.test(model) ||
    typeof max_tokens !== 'number' ||
    !Number.isSafeInteger(max_tokens) ||
    max_tokens < 1 ||
    max_tokens > 8192 ||
    (stream !== undefined && typeof stream !== 'boolean') ||
    !Array.isArray(messages) ||
    messages.length < 1 ||
    messages.length > 128
  )
    invalid();
  const clean = (messages as unknown[]).map((value) => {
    const message = object(value);
    if (
      Object.keys(message).some((k) => k !== 'role' && k !== 'content') ||
      !['system', 'user', 'assistant'].includes(String(message.role)) ||
      typeof message.content !== 'string' ||
      !message.content.length
    )
      invalid();
    return { role: message.role as 'system' | 'user' | 'assistant', content: message.content as string };
  });
  if (!clean.some((m) => m.role === 'user')) invalid();
  const body = { model: model as string, messages: clean, max_tokens: max_tokens as number, stream: stream === true };
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_REQUEST) invalid();
  return body;
};
export const createClaudeBillingInference = (options: {
  billing: Pick<ReturnType<typeof createClaudeLinkedBillingService>, 'getAccessToken'>;
  fetchImpl?: typeof fetch;
}) => {
  const fetcher = options.fetchImpl ?? fetch;
  const send = async (owner: string, url: URL, body?: ClaudeBillingChat, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const access = await options.billing.getAccessToken(owner);
    if (typeof access !== 'string' || !access || access.length > 16384 || /\p{Cc}/u.test(access))
      throw new Error('CLAUDE_BILLING_REAUTH_REQUIRED');
    signal?.throwIfAborted();
    let response: Response;
    try {
      const deadline = AbortSignal.timeout(body ? 120_000 : 15_000);
      response = await fetcher(url, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + access,
          'anthropic-version': '2023-06-01',
          Accept: body?.stream ? 'text/event-stream' : 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
    } catch {
      throw new Error('CLAUDE_BILLING_NETWORK_FAILED');
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 401) throw new Error('CLAUDE_BILLING_REAUTH_REQUIRED');
      if (response.status === 402 || response.status === 403) throw new Error('CLAUDE_BILLING_INFERENCE_DENIED');
      if (response.status === 429) throw new Error('CLAUDE_BILLING_RATE_LIMITED');
      throw new Error('CLAUDE_BILLING_PROVIDER_FAILED');
    }
    return response;
  };
  return {
    async models(owner: string, signal?: AbortSignal) {
      const models = new Map<string, { id: string; displayName: string }>();
      let after: string | undefined;
      const cursors = new Set<string>();
      for (let page = 0; page < MAX_PAGES; page++) {
        const url = new URL('/v1/models', API);
        url.searchParams.set('limit', '100');
        if (after) url.searchParams.set('after_id', after);
        const data = object(await boundedJson(await send(owner, url, undefined, signal)));
        if (!Array.isArray(data.data) || data.data.length > 100 || typeof data.has_more !== 'boolean')
          throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
        for (const value of data.data) {
          const m = object(value);
          if (typeof m.id !== 'string' || !idPattern.test(m.id)) throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
          models.set(m.id, {
            id: m.id,
            displayName: typeof m.display_name === 'string' ? m.display_name.slice(0, 160) : m.id,
          });
        }
        if (!data.has_more) return { models: [...models.values()], complete: true };
        if (typeof data.last_id !== 'string' || !idPattern.test(data.last_id) || cursors.has(data.last_id))
          throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
        after = data.last_id;
        cursors.add(after);
      }
      return { models: [...models.values()], complete: false };
    },
    async chat(owner: string, input: unknown, signal?: AbortSignal) {
      const body = parseClaudeBillingChat(input);
      const response = await send(owner, new URL('/v1/chat/completions', API), body, signal);
      const type = response.headers.get('content-type') ?? '';
      if (body.stream) {
        if (!/^text\/event-stream(?:;|$)/iu.test(type) || !response.body) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
        }
        // Return only a bounded streaming body to the trusted caller.
        let size = 0;
        const limiter = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            size += chunk.byteLength;
            if (size > MAX_RESPONSE) throw new Error('CLAUDE_BILLING_RESPONSE_LIMIT');
            controller.enqueue(chunk);
          },
        });
        return { kind: 'stream' as const, body: response.body.pipeThrough(limiter) };
      }
      if (!/^application\/json(?:;|$)/iu.test(type)) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
      }
      const value = object(await boundedJson(response));
      if (!Array.isArray(value.choices) || !value.choices.length) throw new Error('CLAUDE_BILLING_RESPONSE_INVALID');
      return { kind: 'json' as const, body: value };
    },
  };
};
