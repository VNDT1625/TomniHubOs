import { randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';
import type { TelegramChannelService } from './service';

const NAME = 'tomny-telegram-notify';
type NotificationPort = Pick<TelegramChannelService, 'notifyPairedUser' | 'notificationReady'>;
type Scope = {
  authorize?: (detail: string) => Promise<boolean>;
  active: () => boolean;
};
let port: NotificationPort | undefined;

/** Called only by Main's existing native Telegram bridge. The token stays in that service. */
export const registerTelegramNotificationPort = (service: NotificationPort | undefined): void => {
  port = service;
};

const result = (text: string, isError = false) => ({
  content: [{ type: 'text' as const, text }],
  ...(isError ? { isError: true as const } : {}),
});

const PUBLIC_ERRORS = new Set([
  'TELEGRAM_NOT_CONFIGURED', 'TELEGRAM_EXTERNAL_AUTHORITY_REQUIRED',
  'TELEGRAM_NOTIFICATION_INVALID_OR_SECRET', 'TELEGRAM_NOTIFICATION_REQUIRES_ONE_VERIFIED_RECIPIENT',
  'TELEGRAM_NOTIFICATION_INVALID_RECIPIENT', 'TELEGRAM_NOTIFICATION_RECIPIENT_CHANGED',
  'TELEGRAM_NOTIFICATION_DENIED', 'TELEGRAM_NOTIFICATION_DELIVERY_FAILED',
]);

/** Only the per-run, authenticated loopback host can supply an authorization callback. */
export const createTelegramNotificationMcpServer = (
  scope: Scope,
  readPort: () => NotificationPort | undefined = () => port,
  lifetime?: AbortSignal
): McpServer => {
  const server = new McpServer({ name: NAME, version: '1.0.0' });
  server.tool(
    'telegram_notify',
    'Send one short plain-text notification to the single verified private Telegram recipient using the existing Tomny bot. Requires explicit user approval. Never send secrets, choose arbitrary chats, or read messages.',
    { message: z.string().trim().min(1).max(1000) },
    async ({ message }, extra) => {
      const signal = lifetime ? AbortSignal.any([lifetime, extra.signal]) : extra.signal;
      if (!scope.authorize || !scope.active() || signal.aborted) return result('TELEGRAM_NOTIFICATION_DENIED', true);
      const service = readPort();
      if (!service) return result('TELEGRAM_NOT_CONFIGURED', true);
      try {
        await service.notifyPairedUser(message, async (detail) => {
          if (signal.aborted || !scope.active()) return false;
          const allowed = await scope.authorize!(detail);
          return allowed && !signal.aborted && scope.active();
                }, signal, scope.active);
        return result(JSON.stringify({ delivered: true }));
      } catch (error) {
        const code = error instanceof Error && PUBLIC_ERRORS.has(error.message) ? error.message : 'TELEGRAM_NOTIFICATION_DELIVERY_FAILED';
        return result(code, true);
      }
    }
  );
  return server;
};

const MAX_HOSTS = 32;
const HOST_LIFETIME_MS = 30 * 60_000;
const UNUSED_HOST_LIFETIME_MS = 60_000;
const hosts = new Set<() => Promise<void>>();
export const telegramNotificationAvailable = async (): Promise<boolean> =>
  hosts.size < MAX_HOSTS && (await port?.notificationReady().catch(() => false)) === true;
const secureEqual = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** One bounded authenticated loopback endpoint per governed Core run. No shared bearer. */
export const startTelegramNotificationHost = async (scope: Scope) => {
  if (hosts.size >= MAX_HOSTS) throw new Error('TELEGRAM_NOTIFICATION_HOST_LIMIT');
  const authorization = 'Bearer ' + randomUUID();
  const lifetime = new AbortController();
  const transports = new Map<string, SSEServerTransport>();
  let closed = false;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    lifetime.abort();
    if (expiry) clearTimeout(expiry);
    hosts.delete(close);
    for (const transport of transports.values()) void transport.close();
    transports.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (closed || !secureEqual(req.headers.authorization ?? '', authorization)) {
      res.writeHead(401).end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/sse') {
      if (transports.size >= 2) { res.writeHead(503).end(); return; }
            if (transports.size === 0) {
        if (expiry) clearTimeout(expiry);
        expiry = setTimeout(() => void close(), HOST_LIFETIME_MS);
        expiry.unref();
      }
      const transport = new SSEServerTransport('/message', res);
      transports.set(transport.sessionId, transport);
      transport.onclose = () => {
        transports.delete(transport.sessionId);
        if (transports.size === 0) void close();
      };
      await createTelegramNotificationMcpServer(scope, () => port, lifetime.signal).connect(transport);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/message') {
      const transport = transports.get(url.searchParams.get('sessionId') ?? '');
      if (!transport) { res.writeHead(404).end(); return; }
      await transport.handlePostMessage(req, res);
      return;
    }
    res.writeHead(404).end();
  };
  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy();
    });
  });
  hosts.add(close);
  try {
    const portNumber = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('TELEGRAM_NOTIFICATION_HOST_UNAVAILABLE'));
      });
    });
        expiry = setTimeout(() => void close(), UNUSED_HOST_LIFETIME_MS);
    expiry.unref();
    return { url: 'http://127.0.0.1:' + portNumber + '/sse', headers: [{ name: 'Authorization', value: authorization }], close };
  } catch (error) {
    await close();
    throw error;
  }
};
