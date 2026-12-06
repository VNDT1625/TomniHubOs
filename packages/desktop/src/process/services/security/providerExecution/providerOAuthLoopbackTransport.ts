import { createServer, type Server } from 'node:http';

import type { ProviderOAuthCallback, ProviderOAuthTransport } from './providerOAuthClient';

const DEFAULT_TIMEOUT_MS = 180_000;

const isLoopback = (hostname: string): boolean =>
  hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';

/** Main-owned loopback callback transport used by desktop OAuth flows. */
export const createProviderOAuthLoopbackTransport = (
  openExternal: (url: string) => Promise<void>,
  timeoutMs = DEFAULT_TIMEOUT_MS
): ProviderOAuthTransport => {
  let activeServer: Server | undefined;

  const waitForCallback = async ({
    redirectUri,
    state,
    signal,
    includeClientId,
    credentialParameter = 'code',
    onListening,
  }: Readonly<{
    redirectUri: string;
    state: string;
    signal?: AbortSignal;
    includeClientId?: boolean;
    credentialParameter?: 'code' | 'token';
    onListening?: () => void;
  }>): Promise<ProviderOAuthCallback> => {
    if (signal?.aborted) throw new Error('PROVIDER_OAUTH_CANCELLED');
    const redirect = new URL(redirectUri);
    if (
      redirect.protocol !== 'http:' ||
      !isLoopback(redirect.hostname) ||
      !redirect.port ||
      redirect.username ||
      redirect.password ||
      redirect.hash ||
      redirect.search
    ) {
      throw new Error('PROVIDER_OAUTH_INVALID_DESCRIPTOR');
    }
    if (activeServer) throw new Error('PROVIDER_OAUTH_CALLBACK_BUSY');

    let server: Server | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectCallback: ((reason: Error) => void) | undefined;
    const callback = new Promise<ProviderOAuthCallback>((resolve, reject) => {
      rejectCallback = reject;
      server = createServer((request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Referrer-Policy', 'no-referrer');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        let requestUrl: URL;
        try {
          requestUrl = new URL(request.url ?? '/', redirect.origin);
        } catch {
          response.writeHead(400).end('Invalid callback.');
          return;
        }
        if (
          request.method !== 'GET' ||
          request.headers.host !== redirect.host ||
          requestUrl.origin !== redirect.origin ||
          requestUrl.pathname !== redirect.pathname
        ) {
          response.writeHead(404).end('Not found.');
          return;
        }
        if (requestUrl.searchParams.getAll('state').length !== 1 || requestUrl.searchParams.get('state') !== state) {
          response.writeHead(400).end('Invalid OAuth state.');
          // Ignore stale callbacks from cancelled attempts; the current state remains valid.
          return;
        }
        const error = requestUrl.searchParams.get('error');
        const code = requestUrl.searchParams.get(credentialParameter);
        if (
          error ||
          !code ||
          code.length > 16384 ||
          /\p{Cc}/u.test(code) ||
          requestUrl.searchParams.getAll(credentialParameter).length !== 1
        ) {
          response.writeHead(400).end('Authorization failed.');
          reject(new Error(error === 'access_denied' ? 'PROVIDER_OAUTH_CANCELLED' : 'PROVIDER_OAUTH_CALLBACK_INVALID'));
          return;
        }
        response.writeHead(200, {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        });
        response.end('Browser callback received. Return to Tomny to finish connecting your account.');
        if (includeClientId && requestUrl.searchParams.getAll('client_id').length > 1) {
          reject(new Error('PROVIDER_OAUTH_CALLBACK_INVALID'));
          return;
        }
        const clientId = includeClientId ? requestUrl.searchParams.get('client_id') : null;
        resolve({ code, state, ...(clientId ? { clientId } : {}) });
      });
      server.once('error', reject);
    });

    void callback.catch((): undefined => undefined);
    const abort = () => rejectCallback?.(new Error('PROVIDER_OAUTH_CANCELLED'));
    signal?.addEventListener('abort', abort, { once: true });
    activeServer = server;
    try {
      await new Promise<void>((resolve, reject) => {
        server?.listen(Number(redirect.port), redirect.hostname, resolve);
        server?.once('error', reject);
      }).catch((error: NodeJS.ErrnoException) => {
        throw new Error(
          error.code === 'EADDRINUSE' ? 'PROVIDER_OAUTH_PORT_IN_USE' : 'PROVIDER_OAUTH_CALLBACK_UNAVAILABLE'
        );
      });
      if (signal?.aborted) throw new Error('PROVIDER_OAUTH_CANCELLED');
      onListening?.();
      timer = setTimeout(() => {
        rejectCallback?.(new Error('PROVIDER_OAUTH_TIMEOUT'));
        server?.close();
      }, timeoutMs);
      if (signal?.aborted) abort();
      return await callback;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (timer) clearTimeout(timer);
      server?.close();
      activeServer = undefined;
    }
  };

  return {
    openExternal,
    waitForCallback,
    authorizeEgress: (endpoint) => {
      const parsed = new URL(endpoint);
      if (parsed.protocol !== 'https:') throw new Error('PROVIDER_OAUTH_EGRESS_DENIED');
    },
  };
};
