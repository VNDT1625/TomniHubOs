/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The real transport to the bridge: TCP to `127.0.0.1` and nowhere else (design 3.4). The address is a constant of the
 * protocol, not a parameter, so no setting, package value or model output can aim this connection at another host. The
 * port comes from the signed package.
 */

import net from 'node:net';
import { BRIDGE_HOST } from '../protocol';
import type { BridgeConnection, BridgeTransport } from './types';

const DEFAULT_CONNECT_TIMEOUT_MS = 2000;

export const createLoopbackTransport = (
  options: Readonly<{ port: number; connectTimeoutMs?: number }>
): BridgeTransport => {
  const { port } = options;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('bridge port is not a valid port number');
  const timeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;

  return {
    connect: () =>
      new Promise<BridgeConnection>((resolve, reject) => {
        const socket = net.createConnection({ host: BRIDGE_HOST, port });
        const timer = setTimeout(() => {
          socket.destroy();
          reject(new Error('connect timed out'));
        }, timeoutMs);
        socket.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        socket.once('connect', () => {
          clearTimeout(timer);
          socket.setNoDelay(true);
          // After the connection is up an error is followed by `close`, which is the signal the caller uses.
          socket.on('error', (): void => undefined);
          // Bytes that arrive before the caller registers are kept, in order.
          const early: Uint8Array[] = [];
          let dataListener: ((chunk: Uint8Array) => void) | undefined;
          let closed = false;
          let closeListener: (() => void) | undefined;
          socket.on('data', (chunk: Buffer) => {
            if (dataListener === undefined) early.push(chunk);
            else dataListener(chunk);
          });
          socket.once('close', () => {
            closed = true;
            closeListener?.();
          });
          resolve({
            write: (bytes) => {
              if (socket.destroyed || !socket.writable) return false;
              socket.write(bytes);
              return true;
            },
            onData: (listener) => {
              dataListener = listener;
              for (const chunk of early.splice(0)) listener(chunk);
            },
            onClose: (listener) => {
              closeListener = listener;
              if (closed) listener();
            },
            close: () => {
              socket.destroy();
            },
          });
        });
      }),
  };
};
