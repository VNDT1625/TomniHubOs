import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ClaudeBillingRuntime } from './claudeBillingRuntime.js';

const prefix = '/v1/claude-billing/';
const ownerPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const reply = (res: ServerResponse, status: number, body: unknown) => {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
};
const errors: Readonly<Record<string, number>> = {
  CLAUDE_BILLING_REQUEST_INVALID: 400,
  CLAUDE_BILLING_CALLBACK_INVALID: 400,
  CLAUDE_BILLING_AUTH_DENIED: 403,
  CLAUDE_BILLING_PROFILE_REQUIRED: 403,
  CLAUDE_BILLING_INFERENCE_DENIED: 403,
  CLAUDE_BILLING_DISCONNECT_REQUIRED: 409,
  CLAUDE_BILLING_REAUTH_REQUIRED: 409,
  CLAUDE_BILLING_BUSY: 429,
  CLAUDE_BILLING_RATE_LIMITED: 429,
  CLAUDE_BILLING_NETWORK_FAILED: 503,
  CLAUDE_BILLING_ASSERTION_UNAVAILABLE: 503,
  CLAUDE_BILLING_PROVIDER_FAILED: 502,
  CLAUDE_BILLING_RESPONSE_INVALID: 502,
  CLAUDE_BILLING_RESPONSE_LIMIT: 502,
  PAYLOAD_TOO_LARGE: 413,
  INVALID_CONTENT_LENGTH: 400,
};
type Runtime = Pick<ClaudeBillingRuntime, 'billing' | 'inference'>;
const chunks = async function* (body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) return;
      yield item.value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
};
/** Called only after the host has verified JWT and resolved its internal account ID.
 * No owner, profile, provider endpoint or credentials can be supplied by the client.
 */
export const createClaudeBillingRoutes = (
  runtime: Runtime | undefined,
  readBody: (req: IncomingMessage, maxBytes: number) => Promise<Buffer>
) => {
  const active = new Set<string>();
  return async (req: IncomingMessage, res: ServerResponse, path: string, owner: string): Promise<boolean> => {
    if (!path.startsWith(prefix)) return false;
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    if (!runtime) {
      reply(res, 503, { code: 'CLAUDE_BILLING_NOT_CONFIGURED' });
      return true;
    }
    if (!ownerPattern.test(owner)) {
      reply(res, 403, { code: 'AUTH_REQUIRED' });
      return true;
    }
    const suffix = path.slice(prefix.length);
    const action = suffix === 'chat/completions' ? 'chat' : suffix;
    const method = ['status', 'models'].includes(action) ? 'GET' : 'POST';
    if (!['begin', 'complete', 'status', 'disconnect', 'models', 'chat'].includes(action) || req.method !== method) {
      reply(res, 404, { code: 'NOT_FOUND' });
      return true;
    }
    // Bounded per-process concurrency; deploy behind normal authenticated rate limits.
    if (active.has(owner) || active.size >= 32) {
      reply(res, 429, { code: 'CLAUDE_BILLING_BUSY' });
      return true;
    }
    active.add(owner);
    const controller = new AbortController();
    const abort = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once('close', abort);
    const payload = async (limit: number) => {
      const raw = await readBody(req, limit);
      try {
        const value = JSON.parse(raw.toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        return value as Record<string, unknown>;
      } catch {
        throw new Error('CLAUDE_BILLING_REQUEST_INVALID');
      }
    };
    try {
      if (action === 'begin' || action === 'disconnect') {
        if ((await readBody(req, 1024)).length) throw new Error('CLAUDE_BILLING_REQUEST_INVALID');
        reply(
          res,
          200,
          action === 'begin' ? await runtime.billing.begin(owner) : await runtime.billing.disconnect(owner)
        );
      } else if (action === 'complete') {
        const input = await payload(8192);
        if (Object.keys(input).length !== 1 || typeof input.callback !== 'string' || input.callback.length > 8192)
          throw new Error('CLAUDE_BILLING_REQUEST_INVALID');
        reply(res, 200, await runtime.billing.complete(owner, input.callback));
      } else if (action === 'status') {
        reply(res, 200, await runtime.billing.status(owner));
      } else if (action === 'models') {
        reply(res, 200, await runtime.inference.models(owner, controller.signal));
      } else {
        const result = await runtime.inference.chat(owner, await payload(256 * 1024), controller.signal);
        if (result.kind === 'json') reply(res, 200, result.body);
        else {
          res.statusCode = 200;
          res.setHeader('content-type', 'text/event-stream; charset=utf-8');
          res.setHeader('x-accel-buffering', 'no');
          await pipeline(Readable.from(chunks(result.body)), res, { signal: controller.signal });
        }
      }
    } catch (error) {
      if (res.headersSent || res.destroyed) {
        if (!res.destroyed) res.destroy();
      } else {
        const code =
          error instanceof Error && Object.hasOwn(errors, error.message) ? error.message : 'CLAUDE_BILLING_UNAVAILABLE';
        reply(res, errors[code] ?? 503, { code });
      }
    } finally {
      active.delete(owner);
      res.removeListener('close', abort);
    }
    return true;
  };
};
