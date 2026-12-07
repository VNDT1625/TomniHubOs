import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, test, vi } from 'vitest';
import { createClaudeBillingRoutes } from '../src/claudeBillingRoutes.js';
import { readBody } from '../src/index.js';
import type { ClaudeBillingRuntime } from '../src/claudeBillingRuntime.js';

const owner = '11111111-2222-3333-4444-555555555555';
const fixture = () => ({
  billing: {
    begin: vi.fn(async (_owner: string) => ({
      authorizationUrl: 'https://auth.claude.com/oauth/authorize?request_uri=fixture',
    })),
    complete: vi.fn(async (_owner: string, _callback: string) => ({
      linked: true as const,
      connectionId: 'ocon_fixture',
    })),
    status: vi.fn(async (_owner: string) => ({ status: 'active' as const })),
    disconnect: vi.fn(async (_owner: string) => ({ remoteRevoked: true })),
  },
  inference: {
    models: vi.fn(async (_owner: string, _signal?: AbortSignal) => ({ models: [], complete: true })),
    chat: vi.fn(async (_owner: string, _body: unknown, _signal?: AbortSignal) => ({
      kind: 'json' as const,
      body: { choices: [] },
    })),
  },
});
const withServer = async (
  runtime: Pick<ClaudeBillingRuntime, 'billing' | 'inference'> | undefined,
  run: (url: string) => Promise<void>
) => {
  const handle = createClaudeBillingRoutes(runtime, readBody);
  const server = createServer(async (req, res) => {
    if (!(await handle(req, res, new URL(req.url!, 'http://localhost').pathname, owner))) {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    await run('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1/claude-billing/');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};
const post = (url: string, body?: unknown) =>
  fetch(url, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
describe('Claude linked billing authenticated route adapter', () => {
  test('disabled routes never initiate billing', async () => {
    await withServer(undefined, async (url) => {
      const r = await post(url + 'begin');
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ code: 'CLAUDE_BILLING_NOT_CONFIGURED' });
    });
  });
  test('binds every operation to the resolved account and refuses identity injection', async () => {
    const f = fixture();
    await withServer(f as unknown as ClaudeBillingRuntime, async (url) => {
      expect((await post(url + 'begin', { owner: 'other' })).status).toBe(400);
      expect((await post(url + 'begin')).status).toBe(200);
      expect(f.billing.begin.mock.calls).toEqual([[owner]]);
      expect((await post(url + 'complete', { callback: 'https://example.test/callback', owner: 'other' })).status).toBe(
        400
      );
      expect((await post(url + 'complete', { callback: 'https://example.test/callback' })).status).toBe(200);
      expect(f.billing.complete.mock.calls).toEqual([[owner, 'https://example.test/callback']]);
      const status = await fetch(url + 'status');
      expect(status.headers.get('cache-control')).toBe('no-store');
      expect(await status.json()).toEqual({ status: 'active' });
      expect(f.billing.status.mock.calls).toEqual([[owner]]);
      expect((await fetch(url + 'models')).status).toBe(200);
      expect(f.inference.models.mock.calls[0][0]).toBe(owner);
      expect((await post(url + 'chat', { model: 'test' })).status).toBe(200);
      expect((await post(url + 'chat/completions', { model: 'test' })).status).toBe(200);
      expect(f.inference.chat.mock.calls[0][0]).toBe(owner);
      expect((await post(url + 'disconnect')).status).toBe(200);
      expect(f.billing.disconnect.mock.calls).toEqual([[owner]]);
      expect((await fetch(url + 'begin')).status).toBe(404);
    });
  });
  test('relays streams and maps provider errors without disclosing sensitive details', async () => {
    const f = fixture();
    const event = 'data: {"choices":[]}\n\ndata: [DONE]\n\n';
    f.inference.chat.mockResolvedValueOnce({ kind: 'stream', body: new Response(event).body! } as never);
    await withServer(f as unknown as ClaudeBillingRuntime, async (url) => {
      const stream = await post(url + 'chat', { stream: true });
      expect(stream.headers.get('content-type')).toContain('text/event-stream');
      expect(await stream.text()).toBe(event);
      f.inference.chat.mockRejectedValueOnce(new Error('CLAUDE_BILLING_RATE_LIMITED'));
      expect((await post(url + 'chat', {})).status).toBe(429);
      f.inference.chat.mockRejectedValueOnce(new Error('fixture secret error'));
      const error = await post(url + 'chat', {});
      expect(error.status).toBe(503);
      expect(await error.json()).toEqual({ code: 'CLAUDE_BILLING_UNAVAILABLE' });
    });
  });
  test('prevents concurrent requests for the same billing owner', async () => {
    const f = fixture();
    let enter!: () => void, finish!: () => void;
    const entered = new Promise<void>((r) => {
      enter = r;
    });
    const gate = new Promise<void>((r) => {
      finish = r;
    });
    f.inference.chat.mockImplementationOnce(async () => {
      enter();
      await gate;
      return { kind: 'json', body: { choices: [] } };
    });
    await withServer(f as unknown as ClaudeBillingRuntime, async (url) => {
      const pending = post(url + 'chat', {});
      await entered;
      try {
        expect((await post(url + 'chat', {})).status).toBe(429);
      } finally {
        finish();
        await pending;
      }
      expect((await fetch(url + 'status')).status).toBe(200);
    });
  });
});
