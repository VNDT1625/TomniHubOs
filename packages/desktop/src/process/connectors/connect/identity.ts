/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Identity probe of the Blender add-on's socket (docs/platform/connectors-design.md section 6, "Local port hijack").
 * The pinned add-on speaks raw JSON over TCP with no framing: one request object `{"type", "params"}` and one reply
 * object `{"status", "result"}`. The probe sends the read-only `get_addon_info` command to `127.0.0.1:<port>` and
 * accepts the answer only when the add-on name and its protocol number match the pinned file. Anything else on the
 * port (another program, another add-on, another protocol) is `not-ours`. The reply is bounded and untrusted.
 *
 * UNVERIFIED on a real Blender: the request and reply shapes were read from the pinned `addon.py`, and the probe is
 * tested only against a fake socket server.
 */

import net from 'node:net';
import { LOOPBACK_MCP_HOST } from '@/common/packages/adapter';
import { ADDON_NAME, ADDON_PROTOCOL_VERSION } from './blenderEnv';
import type { IdentityResult } from './types';

const MAX_REPLY_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 4000;
const REQUEST = JSON.stringify({ type: 'get_addon_info', params: {} });

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

/** Decides whether a complete reply object is the pinned add-on's answer. */
export const identityOfReply = (reply: unknown): IdentityResult => {
  const record = asRecord(reply);
  const result = asRecord(record?.['result']);
  if (record === undefined || result === undefined || record['status'] !== 'success') return { kind: 'not-ours' };
  if (result['name'] !== ADDON_NAME || result['protocol_version'] !== ADDON_PROTOCOL_VERSION) {
    return { kind: 'not-ours' };
  }
  const blender = result['blender_version'];
  return typeof blender === 'string' && blender.length <= 40
    ? { kind: 'ours', blenderVersion: blender }
    : { kind: 'ours' };
};

export const probeAddonIdentity = (
  port: number,
  signal: AbortSignal,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<IdentityResult> =>
  new Promise<IdentityResult>((resolve) => {
    if (signal.aborted) {
      resolve({ kind: 'no-answer' });
      return;
    }
    const socket = net.createConnection({ host: LOOPBACK_MCP_HOST, port });
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (value: IdentityResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      socket.destroy();
      resolve(value);
    };
    const onAbort = (): void => finish({ kind: 'no-answer' });
    const timer = setTimeout(() => finish(size === 0 ? { kind: 'no-answer' } : { kind: 'not-ours' }), timeoutMs);
    signal.addEventListener('abort', onAbort, { once: true });
    socket.once('connect', () => socket.write(REQUEST));
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.byteLength;
      if (size > MAX_REPLY_BYTES) {
        finish({ kind: 'not-ours' });
        return;
      }
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        finish(identityOfReply(parsed));
      } catch {
        // The reply is not complete yet (the add-on sends one object without a delimiter): wait for more bytes.
      }
    });
    socket.once('error', () => finish({ kind: 'no-answer' }));
    socket.once('close', () => finish(size === 0 ? { kind: 'no-answer' } : { kind: 'not-ours' }));
  });
