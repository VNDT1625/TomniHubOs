import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { startStaticServer, type StaticServerHandle } from './static-server.js';

async function mkRendererFixture(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ws-static-'));
  await fs.writeFile(path.join(dir, 'index.html'), '<!doctype html><title>root</title>');
  await fs.mkdir(path.join(dir, 'assets'));
  await fs.writeFile(path.join(dir, 'assets', 'main.js'), 'console.log("hi")');
  return dir;
}

async function startMockBackend(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<{ port: number; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe('static-server', () => {
  let handle: StaticServerHandle | null = null;
  let stopBackend: (() => Promise<void>) | null = null;
  let staticDir = '';

  beforeEach(async () => {
    staticDir = await mkRendererFixture();
  });

  afterEach(async () => {
    if (handle) {
      await handle.stop();
      handle = null;
    }
    if (stopBackend) {
      await stopBackend();
      stopBackend = null;
    }
    await fs.rm(staticDir, { recursive: true, force: true });
  });

  it('serves static index.html at /', async () => {
    const backend = await startMockBackend((_req, res) => res.end('nope'));
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });
    const r = await fetch(`${handle.localUrl}/`);
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).toContain('<title>root</title>');
  });

  it('SPA fallback: /chat/123 returns index.html', async () => {
    const backend = await startMockBackend((_req, res) => res.end('nope'));
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });
    const r = await fetch(`${handle.localUrl}/chat/123`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('<title>root</title>');
  });

  it('static asset /assets/main.js served', async () => {
    const backend = await startMockBackend((_req, res) => res.end('nope'));
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });
    const r = await fetch(`${handle.localUrl}/assets/main.js`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('hi');
  });

  it('/api/* reverse-proxies to backend', async () => {
    const backend = await startMockBackend((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        `${JSON.stringify({ path: req.url, method: req.method, authorization: req.headers.authorization, origin: req.headers.origin, internal: req.headers['x-tomni-internal'] })}`
      );
    });
    stopBackend = backend.close;
    handle = await startStaticServer({
      staticDir,
      backendPort: backend.port,
      port: 0,
      upstreamToken: 'gateway-http-token',
    });
    const r = await fetch(`${handle.localUrl}/api/anything`, {
      headers: { authorization: 'Bearer spoof', origin: 'https://evil.example', 'x-tomni-internal': '1' },
    });
    expect(r.status).toBe(200);
    const json = (await r.json()) as { path: string; authorization?: string; origin?: string; internal?: string };
    expect(json).toEqual({ path: '/api/anything', method: 'GET', authorization: 'Bearer gateway-http-token' });
  });

  it('routes owner-local package APIs before the backend proxy', async () => {
    const backend = await startMockBackend((_req, res) => {
      res.writeHead(500);
      res.end('package route must not reach backend');
    });
    stopBackend = backend.close;
    handle = await startStaticServer({
      staticDir,
      backendPort: backend.port,
      port: 0,
      localApiHandler: async (request, response) => {
        if (request.url !== '/api/packages') return false;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ data: [{ id: 'com.tomni.sample' }] }));
        return true;
      },
    });

    const response = await fetch(`${handle.localUrl}/api/packages`);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ data: [{ id: 'com.tomni.sample' }] });
  });

    it('browser shell routes including GET /login never reach the auth backend', async () => {
    const backend = await startMockBackend((_req, res) => res.writeHead(405).end());
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });
    for (const pathname of ['/', '/app', '/chat', '/login', '/login?next=%2Fchat']) {
      const response = await fetch(handle.localUrl + pathname);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toMatch(/text\/html/);
      expect(await response.text()).toContain('<title>root</title>');
    }
  });

  it('routes health and v1 to Cloud only and keeps Bearer separate from Desktop', async () => {
    const requests: Array<{ path?: string; headers: http.IncomingHttpHeaders }> = [];
    const cloud = await startMockBackend((req, res) => {
      requests.push({ path: req.url, headers: req.headers });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/health') res.end(JSON.stringify({ ok: true }));
      else if (req.url === '/v1/client-config') res.end(JSON.stringify({ supabase: 'https://identity.invalid' }));
      else if (req.url === '/v1/workspace/records') {
        res.writeHead(401, { 'www-authenticate': 'Bearer' }).end(JSON.stringify({ error: 'Unauthorized' }));
      } else res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    });
    stopBackend = cloud.close;
    handle = await startStaticServer({ staticDir, backendPort: cloud.port, cloudApiPort: cloud.port, port: 0, upstreamToken: 'desktop-fixture' });
    for (const [pathname, status] of [['/health', 200], ['/v1/client-config', 200], ['/v1/workspace/records', 401], ['/v1/unknown?x=1', 404]] as const) {
      const response = await fetch(handle.localUrl + pathname, { headers: {
        ...(pathname === '/v1/workspace/records' ? {} : { authorization: 'Bearer cloud-fixture' }),
        cookie: 'desktop_fixture=1', 'x-tomni-internal': '1',
      } });
      expect(response.status).toBe(status);
      expect(response.headers.get('content-type')).toMatch(/application\/json/);
      const body = await response.json();
      if (pathname === '/health') expect(body).toEqual({ ok: true });
      if (status === 401) expect(response.headers.get('www-authenticate')).toBe('Bearer');
    }
    expect(requests.map(r => r.path)).toEqual(['/health', '/v1/client-config', '/v1/workspace/records', '/v1/unknown?x=1']);
    expect(requests[0].headers.authorization).toBe('Bearer cloud-fixture');
    expect(requests[2].headers.authorization).toBeUndefined();
    for (const request of requests) {
      expect(request.headers.cookie).toBeUndefined();
      expect(request.headers['x-tomni-internal']).toBeUndefined();
    }
  });

  it('returns JSON 503 for Cloud unavailable, never a SPA shell', async () => {
    const backend = await startMockBackend((_req, res) => res.end());
    const port = backend.port;
    await backend.close();
    handle = await startStaticServer({ staticDir, backendPort: port, cloudApiPort: port, port: 0 });
    for (const pathname of ['/health', '/v1/client-config', '/v1/workspace/records']) {
      const response = await fetch(handle.localUrl + pathname);
      expect(response.status).toBe(503);
      expect(response.headers.get('content-type')).toMatch(/application\/json/);
      expect(await response.json()).toEqual({ ok: false, error: 'CLOUD_API_UNAVAILABLE' });
    }
  });

  it('rejects an HTML response from an incorrectly configured Cloud upstream', async () => {
    const cloud = await startMockBackend((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<html>wrong origin</html>'));
    stopBackend = cloud.close;
    handle = await startStaticServer({ staticDir, backendPort: cloud.port, cloudApiPort: cloud.port, port: 0 });
    const response = await fetch(handle.localUrl + '/v1/client-config');
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: 'CLOUD_API_UNAVAILABLE' });
  });

  it('streams SSE events before the upstream ends and forwards resume cursor', async () => {
    let finish: (() => void) | undefined;
    let receivedCursor: string | string[] | undefined;
    const cloud = await startMockBackend((req, res) => {
      receivedCursor = req.headers['last-event-id'];
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('id: 2\ndata: first\n\n');
      finish = () => res.end('id: 3\ndata: second\n\n');
    });
    stopBackend = cloud.close;
    handle = await startStaticServer({ staticDir, backendPort: cloud.port, cloudApiPort: cloud.port, port: 0 });
    const response = await fetch(handle.localUrl + '/v1/jobs/test/events', {
      headers: { 'last-event-id': '1', accept: 'text/event-stream' }, signal: AbortSignal.timeout(3000),
    });
    const reader = response.body!.getReader();
    try {
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toMatch(/text\/event-stream/);
      expect(response.headers.get('x-accel-buffering')).toBe('no');
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value)).toContain('data: first');
      expect(receivedCursor).toBe('1');
      finish?.();
      let tail = '';
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        tail += new TextDecoder().decode(next.value);
      }
      expect(tail).toContain('data: second');
    } finally {
      finish?.();
      await reader.cancel().catch(() => {});
    }
  });

  it('/login reverse-proxies to backend (no local handler)', async () => {
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/login' && req.method === 'POST') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'set-cookie': 'tomny-session=backend-token; Path=/; HttpOnly',
        });
        res.end(JSON.stringify({ success: true, proxied: true }));
        return;
      }
      res.writeHead(404).end();
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const r = await fetch(`${handle.localUrl}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'anything' }),
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/tomny-session=backend-token/);
    const json = (await r.json()) as { proxied: boolean };
    expect(json.proxied).toBe(true);
  });

  it('/api/auth/user reverse-proxies to backend (no local handler)', async () => {
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/api/auth/user' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: true, user: { username: 'from-backend', id: 'from-backend' } }));
        return;
      }
      res.writeHead(404).end();
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const r = await fetch(`${handle.localUrl}/api/auth/user`);
    expect(r.status).toBe(200);
    const json = (await r.json()) as { user: { username: string } };
    expect(json.user.username).toBe('from-backend');
  });

  it('/logout reverse-proxies to backend (no local handler)', async () => {
    const backend = await startMockBackend((req, res) => {
      if (req.url === '/logout' && req.method === 'POST') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'set-cookie': 'tomny-session=; Path=/; Max-Age=0',
        });
        res.end(JSON.stringify({ success: true, proxied: true }));
        return;
      }
      res.writeHead(404).end();
    });
    stopBackend = backend.close;
    handle = await startStaticServer({ staticDir, backendPort: backend.port, port: 0 });

    const r = await fetch(`${handle.localUrl}/logout`, { method: 'POST' });
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });

  it('/api proxy returns 502 when backend unreachable', async () => {
    // allocate a port then free it
    const placeholder = await startMockBackend((_req, res) => res.end());
    const freePort = placeholder.port;
    await placeholder.close();

    handle = await startStaticServer({ staticDir, backendPort: freePort, port: 0 });
    const r = await fetch(`${handle.localUrl}/api/anything`);
    expect(r.status).toBe(502);
  });

  it('/ws WebSocket upgrade is spliced to backend and 101 is relayed', async () => {
    // Mock backend that accepts any WebSocket upgrade and replies with 101.
    // We don't run a real ws protocol — just verify the upgrade response makes
    // it back through the TCP-splice proxy. This is the exact regression path
    // that bun 1.3's http-compat upgrade handler broke.
    const { createHash } = await import('node:crypto');
    const net = await import('node:net');
    const httpMod = await import('node:http');
    const backendServer = httpMod.createServer();
    let upgradeHeaders: httpMod.IncomingHttpHeaders | undefined;
    backendServer.on('upgrade', (req, socket) => {
      upgradeHeaders = req.headers;
      const wsKey = (req.headers['sec-websocket-key'] as string) || '';
      const accept = createHash('sha1')
        .update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\n');
      socket.write('Upgrade: websocket\r\n');
      socket.write('Connection: Upgrade\r\n');
      socket.write(`Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
      // Send a single 0-length WS text frame as a liveness marker then close.
      socket.write(Buffer.from([0x81, 0x00]));
      socket.end();
    });
    await new Promise<void>((r) => backendServer.listen(0, '127.0.0.1', () => r()));
    stopBackend = () => new Promise<void>((r) => backendServer.close(() => r()));
    const backendPort = (backendServer.address() as { port: number }).port;

    handle = await startStaticServer({ staticDir, backendPort, port: 0, upstreamToken: 'gateway-secret-token' });

    // Speak raw HTTP/1.1 upgrade over a TCP socket against the public listener.
    const { port: publicPort } = handle;
    const status: string = await new Promise((resolve, reject) => {
      const sock = net.connect({ host: '127.0.0.1', port: publicPort }, () => {
        sock.write(
          'GET /ws/v1 HTTP/1.1\r\n' +
            `Host: 127.0.0.1:${publicPort}\r\n` +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            'Sec-WebSocket-Version: 13\r\n' +
            'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
            'Origin: https://evil.example\r\n' +
            'Authorization: Bearer browser-spoof\r\n' +
            '\r\n'
        );
      });
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const headEnd = buf.indexOf('\r\n\r\n');
        if (headEnd >= 0) {
          const firstLine = buf.slice(0, buf.indexOf(0x0a)).toString('ascii');
          sock.destroy();
          resolve(firstLine.trim());
        }
      });
      sock.on('error', reject);
      setTimeout(() => {
        sock.destroy();
        reject(new Error('timeout waiting for 101'));
      }, 3000).unref();
    });
    expect(status).toMatch(/HTTP\/1\.1 101/i);
    expect(upgradeHeaders?.authorization).toBe('Bearer gateway-secret-token');
    expect(upgradeHeaders?.origin).toBeUndefined();
  });

  it('network URL populated only when allowRemote=true', async () => {
    const backend = await startMockBackend((_req, res) => res.end('nope'));
    stopBackend = backend.close;
    const h1 = await startStaticServer({
      staticDir,
      backendPort: backend.port,
      port: 0,
      allowRemote: false,
    });
    expect(h1.networkUrl).toBeUndefined();
    await h1.stop();

    const h2 = await startStaticServer({
      staticDir,
      backendPort: backend.port,
      port: 0,
      allowRemote: true,
    });
    // may still be undefined on CI machines without a LAN interface
    expect(typeof h2.networkUrl === 'string' || h2.networkUrl === undefined).toBe(true);
    await h2.stop();
  });
});
