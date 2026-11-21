/** Authenticated loopback MCP host for read-only public web and image search. */
import { randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { createPublicSearchMcpServer } from './publicSearchServer';

type PublicSearchHost = {
  url: string;
  headers: Array<{ name: string; value: string }>;
  close: () => Promise<void>;
};

const MAX_SESSIONS = 32;
let current: Promise<PublicSearchHost> | undefined;
const secureEqual = (left: string, right: string): boolean => {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

const createHost = async (): Promise<PublicSearchHost> => {
  const authorization = `Bearer ${randomUUID()}`;
  const sessions = new Map<string, SSEServerTransport>();
  const handle = async (request: http.IncomingMessage, response: http.ServerResponse): Promise<void> => {
    if (!secureEqual(request.headers.authorization ?? '', authorization)) {
      response.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end('Unauthorized');
      return;
    }
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/sse') {
      if (sessions.size >= MAX_SESSIONS) { response.writeHead(503).end('Too many MCP sessions'); return; }
      const transport = new SSEServerTransport('/message', response);
      sessions.set(transport.sessionId, transport);
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- MCP exposes onclose
      transport.onclose = () => sessions.delete(transport.sessionId);
      await createPublicSearchMcpServer().connect(transport);
      return;
    }
    if (request.method === 'POST' && url.pathname === '/message') {
      const session = sessions.get(url.searchParams.get('sessionId') ?? '');
      if (!session) { response.writeHead(404).end('MCP session not found'); return; }
      await session.handlePostMessage(request, response);
      return;
    }
    response.writeHead(404).end();
  };
  const server = http.createServer((request, response) => {
    void handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500).end('MCP host failed');
      else response.destroy();
    });
  });
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') resolve(address.port);
      else reject(new Error('PUBLIC_SEARCH_HOST_BIND_FAILED'));
    });
  });
  return {
    url: `http://127.0.0.1:${port}/sse`,
    headers: [{ name: 'Authorization', value: authorization }],
    close: () => new Promise<void>((resolve) => {
      for (const session of sessions.values()) void session.close();
      sessions.clear();
      server.close(() => resolve());
    }),
  };
};

/** A single non-privileged search host shared by active conversations. */
export const startPublicSearchMcpHost = (): Promise<PublicSearchHost> => {
  current ??= createHost().catch((error: unknown) => { current = undefined; throw error; });
  return current;
};
export const stopPublicSearchMcpHost = async (): Promise<void> => {
  const running = current;
  current = undefined;
  await running?.then((host) => host.close()).catch((): void => undefined);
};
