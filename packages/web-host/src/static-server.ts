/**
 * WebUI static server.
 *
 * Serves out/renderer/ as the SPA and reverse-proxies /api/*, /ws, /login and
 * /logout to tomnycore. All auth goes to backend's tomny-auth crate;
 * /login and /logout are tomny-auth's top-level paths, the rest live under
 * /api/auth/*.
 *
 * Design: Node native http + serve-handler. No Express. No business routes.
 */

import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import net, { type Socket } from 'node:net';
import serveHandler from 'serve-handler';

export type StaticServerOptions = {
  staticDir: string;
    backendPort: number;
  /** Explicit loopback Cloud API port (dev origin 25809 defaults to 8080). */
  cloudApiPort?: number;

  /** Private bearer injected only on the loopback hop to a Tomni gateway. */
  upstreamToken?: string;
  port?: number;
  allowRemote?: boolean;
  localApiHandler?: (request: IncomingMessage, response: ServerResponse) => Promise<boolean>;
};

export type StaticServerHandle = {
  port: number;
  url: string;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  stop: () => Promise<void>;
};

const DEFAULT_PORT = 25808;

function getLanIP(): string | null {
  const nets = networkInterfaces();
  const candidates: Array<{ address: string; score: number }> = [];
  for (const name of Object.keys(nets)) {
    const normalizedName = name.toLowerCase();
    const virtualAdapter = /(radmin|virtual|vmware|vbox|hyper-v|tailscale|zerotier|docker|wsl|loopback|tunnel)/.test(
      normalizedName
    );
    const physicalAdapter = /(wi-?fi|wireless|wlan|ethernet|local area|^en\d|^eth\d)/.test(normalizedName);
    for (const iface of nets[name] || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      const isPrivate = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(iface.address);
      candidates.push({
        address: iface.address,
        score: (isPrivate ? 100 : 0) + (physicalAdapter ? 20 : 0) - (virtualAdapter ? 80 : 0),
      });
    }
  }

  // Prefer a private address on a physical Wi-Fi/Ethernet adapter. This avoids
  // publishing a VirtualBox/Radmin/Tailscale address that a normal phone on the
  // same router cannot reach.
  return candidates.toSorted((a, b) => b.score - a.score)[0]?.address ?? null;
}

function forwardToBackend(
  req: IncomingMessage,
  res: ServerResponse,
  backendPort: number,
  upstreamToken?: string
): void {
  const {
    origin: _origin,
    authorization: _authorization,
    'x-tomni-internal': _internal,
    ...forwardedHeaders
  } = req.headers;
  const options: http.RequestOptions = {
    hostname: '127.0.0.1',
    port: backendPort,
    path: req.url,
    method: req.method,
    headers: {
      ...forwardedHeaders,
      host: `127.0.0.1:${backendPort}`,
      ...(upstreamToken ? { authorization: `Bearer ${upstreamToken}` } : {}),
    },
  };
  const proxy = http.request(options, (proxyRes) => {
    res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxy.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'BACKEND_UNREACHABLE' }));
    } else {
      res.destroy();
    }
  });
  req.pipe(proxy);
}

// Cloud uses a separate Bearer identity; never forward Desktop cookies,
// gateway session credentials, or internal authority headers to this service.
const CLOUD_REQUEST_HEADERS = [
  'authorization', 'accept', 'content-type', 'content-length', 'range',
  'if-range', 'if-none-match', 'if-modified-since', 'last-event-id', 'origin',
] as const;

function cloudUnavailable(res: ServerResponse): void {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(503, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }).end(JSON.stringify({ ok: false, error: 'CLOUD_API_UNAVAILABLE' }));
}

function forwardToCloud(req: IncomingMessage, res: ServerResponse, port: number | undefined): void {
  if (!port) { req.resume(); cloudUnavailable(res); return; }
  const headers: Record<string, http.OutgoingHttpHeader> = {};
  for (const name of CLOUD_REQUEST_HEADERS) {
    const value = req.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  const proxy = http.request({
    hostname: '127.0.0.1', port, path: req.url, method: req.method, headers: headers as http.OutgoingHttpHeaders,
  }, upstream => {
    proxy.setTimeout(0); // SSE may remain open without producing bytes.
    const contentType = String(upstream.headers['content-type'] ?? '').toLowerCase();
    const pathname = req.url?.split('?')[0];
    if (contentType.includes('text/html') ||
      (['/health', '/v1/client-config', '/v1/workspace/records'].includes(pathname ?? '') &&
        !contentType.includes('application/json'))) {
      upstream.destroy();
      cloudUnavailable(res);
      return;
    }
    // Preserve streaming, ranges and authentication challenges; discard hop-by-hop
    // headers and cookies (Cloud authentication is via the caller's Bearer).
    const excluded = new Set(['connection', 'keep-alive', 'transfer-encoding',
      'upgrade', 'trailer', 'te', 'proxy-authenticate', 'proxy-authorization', 'set-cookie']);
    for (const name of String(upstream.headers.connection ?? '').split(',')) {
      excluded.add(name.trim().toLowerCase());
    }
    const responseHeaders = Object.fromEntries(
      Object.entries(upstream.headers).filter(([name]) => !excluded.has(name.toLowerCase()))
    );
    if (contentType.includes('text/event-stream')) {
      responseHeaders['x-accel-buffering'] = 'no';
      responseHeaders['cache-control'] = 'no-cache, no-transform';
    }
    res.writeHead(upstream.statusCode ?? 503, responseHeaders);
    res.flushHeaders();
    upstream.on('error', () => cloudUnavailable(res));
    upstream.pipe(res);
    res.once('close', () => upstream.destroy());
  });
  proxy.setTimeout(10000, () => proxy.destroy());
  proxy.on('error', () => cloudUnavailable(res));
  req.once('aborted', () => proxy.destroy());
  res.once('close', () => proxy.destroy());
  req.pipe(proxy);
}

// Max bytes we peek before forcing a routing decision. An HTTP request-line
// on its own is typically < 100 bytes; a full header block is < 2 KB. If we
// haven't seen a newline after 4 KB the client is sending something weird —
// hand it to the internal HTTP server and let it return 400.
const PEEK_LIMIT_BYTES = 4096;

/**
 * Splice `client` to a TCP endpoint on `targetPort`. Any bytes already read
 * from `client` during peek are replayed to the upstream as the first write,
 * so the endpoint sees the full HTTP request as-sent.
 */
function spliceToTcpEndpoint(client: Socket, targetPort: number, initialBytes: Buffer): void {
  client.setNoDelay(true);
  client.setKeepAlive(true);
  client.setTimeout(0);
  const upstream = net.connect({ host: '127.0.0.1', port: targetPort });
  upstream.setNoDelay(true);
  upstream.setKeepAlive(true);
  upstream.once('connect', () => {
    if (initialBytes.length > 0) upstream.write(initialBytes);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  const tearDown = (): void => {
    client.destroy();
    upstream.destroy();
  };
  upstream.on('error', tearDown);
  client.on('error', tearDown);
  upstream.on('close', tearDown);
  client.on('close', tearDown);
}

/**
 * Decide routing from the first chunk of an incoming HTTP connection:
 *  - `true`  → `GET /ws[...] HTTP/1.x` (WebSocket upgrade), splice to backend
 *  - `false` → any other HTTP method / path, hand to internal HTTP server
 *  - `null`  → need more bytes (no CRLF yet)
 *
 * We only check the request-line; `Upgrade: websocket` is not strictly
 * required — the backend will reject a non-upgrade `GET /ws` on its own.
 * Keeping the rule simple means we can decide after the first ~50 bytes
 * instead of waiting for the full header block.
 */
function peekWsRoute(buf: Buffer): boolean | null {
  const newlineIdx = buf.indexOf(0x0a); // \n
  if (newlineIdx < 0) return null;
  const firstLine = buf.slice(0, newlineIdx).toString('ascii');
  return /^GET\s+\/ws(?:\/v1)?(?:\?[^\s]*)?\s+HTTP\/1\.[01]\r?$/.test(firstLine);
}

const injectGatewayAuthorization = (requestBytes: Buffer, token: string): Buffer | undefined => {
  const headerEnd = requestBytes.indexOf('\r\n\r\n');
  if (headerEnd < 0) return undefined;
  const header = requestBytes.subarray(0, headerEnd).toString('latin1');
  const lines = header.split('\r\n').filter((line, index) => index === 0 || !/^(authorization|origin):/i.test(line));
  lines.push(`Authorization: Bearer ${token}`);
  return Buffer.concat([Buffer.from(`${lines.join('\r\n')}\r\n\r\n`, 'latin1'), requestBytes.subarray(headerEnd + 4)]);
};

export async function startStaticServer(opts: StaticServerOptions): Promise<StaticServerHandle> {
    const port = opts.port ?? DEFAULT_PORT;
  const cloudApiPort = opts.cloudApiPort ?? (port === 25809 ? 8080 : undefined);
  if (cloudApiPort !== undefined && (!Number.isInteger(cloudApiPort) || cloudApiPort < 1 || cloudApiPort > 65535 || cloudApiPort === port)) {
    throw new Error('Invalid loopback Cloud API port');
  }
  const allowRemote = opts.allowRemote === true;
  const host = allowRemote ? '0.0.0.0' : '127.0.0.1';

  // The HTTP server listens only on loopback — user traffic hits the outer
  // net.Server first. We route to this server for everything except WS
  // upgrades, which go straight to the backend via a raw TCP splice.
  //
  // Why two listeners instead of using `http.Server`'s native `upgrade` event:
  // bun 1.3's http-compat layer does not faithfully forward writes on the
  // socket delivered to the `upgrade` handler, so the backend's 101 response
  // never reaches the browser (see #2824). Making the outer listener pure
  // TCP avoids touching that code path on both bun and node.
  const http_server: Server = http.createServer(async (req, res) => {
    try {
      if (!req.url || !req.method) {
        res.writeHead(400).end();
        return;
      }

            const pathname = req.url.split('?')[0];
      // Cloud routes must never reach the Desktop gateway or the SPA fallback.
      if (pathname === '/health' || pathname === '/v1' || pathname.startsWith('/v1/')) {
        forwardToCloud(req, res, cloudApiPort);
        return;
      }

      if (opts.localApiHandler && (await opts.localApiHandler(req, res))) {
        return;
      }

      // /api/* — reverse proxy to backend (includes /api/auth/*).
      // /login and /logout are tomny-auth's top-level auth endpoints: proxy them too
      // so WebUI browser clients reach the backend without a path-rewrite.
            if (pathname.startsWith('/api/') || pathname === '/api' ||
          (pathname === '/login' && req.method !== 'GET' && req.method !== 'HEAD') || pathname === '/logout') {
        forwardToBackend(req, res, opts.backendPort, opts.upstreamToken);
        return;
      }

      // static files + SPA fallback
      await serveHandler(req, res, {
        public: opts.staticDir,
        rewrites: [{ source: '**', destination: '/index.html' }],
      });
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'INTERNAL_ERROR' }));
      } else {
        res.destroy();
      }
    }
  });

  // Internal HTTP server — 127.0.0.1 ephemeral port, never visible to the user.
  await new Promise<void>((resolve, reject) => {
    http_server.once('error', reject);
    http_server.listen(0, '127.0.0.1', () => {
      http_server.off('error', reject);
      resolve();
    });
  });
  const internalPort = (http_server.address() as { port: number } | null)?.port;
  if (!internalPort) {
    throw new Error('internal HTTP server failed to bind to a port');
  }

  // User-facing listener: inspect the first line of every TCP connection and
  // route to either the backend (for /ws upgrades) or the internal HTTP
  // server (everything else). Both routes use raw TCP splice — no reliance
  // on http.Server's upgrade event.
  const tcp_server = net.createServer((client: Socket) => {
    let peeked = Buffer.alloc(0);
    let settled = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      client.removeListener('data', onData);
      client.removeListener('error', onEarlyError);
      client.removeListener('end', onEarlyEnd);
    };
    const onData = (chunk: Buffer): void => {
      peeked = Buffer.concat([peeked, chunk]);
      const decision = peekWsRoute(peeked);
      if (decision === null && peeked.length < PEEK_LIMIT_BYTES) return;
      const gatewayRequest =
        decision === true && opts.upstreamToken ? injectGatewayAuthorization(peeked, opts.upstreamToken) : peeked;
      if (gatewayRequest === undefined && peeked.length < PEEK_LIMIT_BYTES) return;
      cleanup();
      const target = decision === true ? opts.backendPort : internalPort;
      spliceToTcpEndpoint(client, target, gatewayRequest ?? peeked);
    };
    const onEarlyError = (): void => {
      cleanup();
      client.destroy();
    };
    const onEarlyEnd = (): void => {
      // Client closed before we saw a request line — nothing to route.
      cleanup();
      client.destroy();
    };
    client.on('data', onData);
    client.on('error', onEarlyError);
    client.on('end', onEarlyEnd);
  });

  await new Promise<void>((resolve, reject) => {
    tcp_server.once('error', reject);
    tcp_server.listen(port, host, () => {
      tcp_server.off('error', reject);
      resolve();
    });
  });

  const actualPort = (tcp_server.address() as { port: number } | null)?.port ?? port;
  const lanIP = allowRemote ? (getLanIP() ?? undefined) : undefined;
  const localUrl = `http://127.0.0.1:${actualPort}`;
  const networkUrl = lanIP ? `http://${lanIP}:${actualPort}` : undefined;

  return {
    port: actualPort,
    url: networkUrl ?? localUrl,
    localUrl,
    networkUrl,
    lanIP,
    stop: () =>
      new Promise<void>((resolve) => {
        tcp_server.close(() => {
          http_server.close(() => resolve());
        });
      }),
  };
}

export async function stopStaticServer(handle: StaticServerHandle): Promise<void> {
  await handle.stop();
}
