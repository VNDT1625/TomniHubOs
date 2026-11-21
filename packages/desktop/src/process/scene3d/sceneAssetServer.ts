/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';

import type { ResolvedSceneAsset } from './sceneAssetService';

const TOKEN_TTL_MS = 10 * 60 * 1000;
const MAX_SESSIONS = 32;
const MAX_BYTES = 16 * 1024 * 1024;

type Session = Readonly<{ expiresAt: number; files: ReadonlyMap<string, ResolvedSceneAsset> }>;

let server: Server | undefined;
let startup: Promise<string> | undefined;
const sessions = new Map<string, Session>();

const prune = (): void => {
  const now = Date.now();
  for (const [token, session] of sessions) if (session.expiresAt <= now) sessions.delete(token);
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (typeof oldest !== 'string') break;
    sessions.delete(oldest);
  }
};

/**
 * Issues an opaque loopback URL set for one renderer scene. Only verified Main
 * file handles are published; the renderer receives no filesystem path.
 */
export const publishSceneAssets = (assets: readonly ResolvedSceneAsset[]): Record<string, string> => {
  if (!server) return {};
  prune();
  const token = randomBytes(24).toString('hex');
  const files = new Map(assets.map((asset) => [asset.id, asset]));
  sessions.set(token, { expiresAt: Date.now() + TOKEN_TTL_MS, files });
  const address = server.address();
  if (!address || typeof address === 'string') return {};
  const base = `http://127.0.0.1:${address.port}/s/${token}`;
  return Object.fromEntries(assets.map((asset) => [asset.id, `${base}/${encodeURIComponent(asset.id)}`]));
};

export const startSceneAssetServer = (): Promise<string> => {
  if (startup) return startup;
  startup = new Promise<string>((resolve, reject) => {
    const next = createServer(async (request, response) => {
      const headers = {
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cache-Control': 'no-store',
      };
      try {
        const address = next.address();
        if (
          !address ||
          typeof address === 'string' ||
          request.headers.host !== `127.0.0.1:${address.port}` ||
          request.socket.remoteAddress !== '127.0.0.1' ||
          (request.method !== 'GET' && request.method !== 'HEAD')
        ) {
          response.writeHead(403, headers);
          response.end();
          return;
        }
        const match = /^\/s\/([a-f0-9]{48})\/([a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+)$/u.exec(request.url ?? '');
        const session = match ? sessions.get(match[1]) : undefined;
        const asset = match && session && session.expiresAt > Date.now() ? session.files.get(match[2]) : undefined;
        if (!asset || asset.bytes > MAX_BYTES) {
          response.writeHead(404, headers);
          response.end();
          return;
        }
        const body = await readFile(asset.filePath);
        response.writeHead(200, {
          ...headers,
          'Content-Type': 'model/gltf-binary',
          'Content-Length': String(body.byteLength),
        });
        response.end(request.method === 'HEAD' ? undefined : body);
      } catch {
        if (!response.headersSent) response.writeHead(500, headers);
        response.end();
      }
    });
    next.once('error', reject);
    next.listen(0, '127.0.0.1', () => {
      const address = next.address();
      if (!address || typeof address === 'string') return reject(new Error('Unable to bind scene asset server'));
      server = next;
      next.unref();
      resolve(`http://127.0.0.1:${address.port}`);
    });
  }).catch((error: unknown) => {
    startup = undefined;
    throw error;
  });
  return startup;
};

export const stopSceneAssetServer = async (): Promise<void> => {
  const active = server;
  server = undefined;
  startup = undefined;
  sessions.clear();
  if (!active) return;
  active.closeAllConnections();
  await new Promise<void>((resolve) => active.close(() => resolve()));
};
