import { createServer, type Server } from 'node:http';
import { Readable } from 'node:stream';
import { setQuickViewMediaOrigin, serveQuickViewMediaRequest } from './quickViewMediaStream';

let server: Server | undefined;
let startup: Promise<string> | undefined;

/**
 * Loopback HTTP transport for Chromium's native media decoder. Electron's
 * protocol.handle has known seek/playback regressions for custom video schemes.
 * Only short-lived Main-issued opaque URLs are exposed, never a filesystem path.
 */
export const startQuickViewMediaServer = (): Promise<string> => {
  if (startup) return startup;
  startup = new Promise<string>((resolve, reject) => {
    const next = createServer(async (request, response) => {
      try {
        const host = request.headers.host;
        const address = next.address();
        if (!address || typeof address === 'string' || host !== `127.0.0.1:${address.port}` ||
          request.socket.remoteAddress !== '127.0.0.1' ||
          (request.method !== 'GET' && request.method !== 'HEAD')) {
          response.writeHead(403, { 'Cache-Control': 'no-store' });
          response.end();
          return;
        }
        const url = `http://127.0.0.1:${address.port}${request.url ?? ''}`;
        const fetched = await serveQuickViewMediaRequest(new Request(url, {
          method: request.method,
          headers: request.headers.range ? { Range: request.headers.range } : undefined,
        }));
        response.writeHead(fetched.status, Object.fromEntries(fetched.headers));
        if (!fetched.body || request.method === 'HEAD') {
          response.end();
          return;
        }
        const body = Readable.fromWeb(fetched.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
        body.on('error', () => response.destroy());
                response.on('close', () => body.destroy());
        body.pipe(response);
      } catch {
        if (!response.headersSent) response.writeHead(500, { 'Cache-Control': 'no-store' });
        response.end();
      }
    });
    next.once('error', reject);
    next.listen(0, '127.0.0.1', () => {
      const address = next.address();
      if (!address || typeof address === 'string') return reject(new Error('Unable to bind video preview server'));
      server = next;
      next.unref();
      const origin = `http://127.0.0.1:${address.port}`;
      setQuickViewMediaOrigin(origin);
      resolve(origin);
    });
  }).catch((error: unknown) => {
    startup = undefined;
    throw error;
  });
  return startup;
};

export const stopQuickViewMediaServer = async (): Promise<void> => {
  const active = server;
  server = undefined;
  startup = undefined;
  setQuickViewMediaOrigin(undefined);
  if (!active) return;
  active.closeAllConnections();
  await new Promise<void>((resolve) => active.close(() => resolve()));
};
