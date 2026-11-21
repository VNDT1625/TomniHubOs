/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Read-only check of a local app's socket (docs/platform/connectors-design.md section 6, "Local port hijack").
 * It opens a TCP connection to `127.0.0.1:<port>` and closes it without sending a byte, then tries the same port on
 * the other IPv4 addresses of this computer: when the port also answers there, the app listens on the network and
 * not only on loopback, which the person must be told. It never starts an app and never sends a request.
 *
 * Identity (which add-on answers) is NOT decided here: that needs an MCP `get_addon_status` call and is reported as
 * `unchecked`.
 */

import net from 'node:net';
import os from 'node:os';
import { LOOPBACK_MCP_HOST } from '@/common/packages/adapter';

export type PortProbe = (host: string, port: number, timeoutMs: number) => Promise<boolean>;

const PROBE_TIMEOUT_MS = 500;
const MAX_EXTERNAL_ADDRESSES = 8;

/** Connects and closes; true only when the connection was accepted. */
export const tcpProbe: PortProbe = (host, port, timeoutMs) =>
  new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });

export type LoopbackReport = Readonly<{
  port: number;
  /** The port accepted a connection on 127.0.0.1. */
  reachable: boolean;
  /** Non-loopback addresses of this computer where the same port also answers (only checked when reachable). */
  exposedOn: readonly string[];
  /** Which add-on answers is not decided by this probe. */
  identity: 'unchecked';
}>;

export type LoopbackProbeDeps = Readonly<{
  probe?: PortProbe;
  externalAddresses?: () => readonly string[];
}>;

const defaultExternalAddresses = (): readonly string[] =>
  Object.values(os.networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter((entry) => entry.family === 'IPv4' && !entry.internal)
    .map((entry) => entry.address)
    .slice(0, MAX_EXTERNAL_ADDRESSES);

export const isProbePort = (port: number): boolean => Number.isInteger(port) && port >= 1024 && port <= 65535;

export const probeLoopbackListener = async (port: number, deps: LoopbackProbeDeps = {}): Promise<LoopbackReport> => {
  if (!isProbePort(port)) return { port, reachable: false, exposedOn: [], identity: 'unchecked' };
  const probe = deps.probe ?? tcpProbe;
  const reachable = await probe(LOOPBACK_MCP_HOST, port, PROBE_TIMEOUT_MS);
  if (!reachable) return { port, reachable: false, exposedOn: [], identity: 'unchecked' };
  const addresses = (deps.externalAddresses ?? defaultExternalAddresses)().slice(0, MAX_EXTERNAL_ADDRESSES);
  const answers = await Promise.all(
    addresses.map(async (address) => ((await probe(address, port, PROBE_TIMEOUT_MS)) ? address : ''))
  );
  return { port, reachable: true, exposedOn: answers.filter((address) => address !== ''), identity: 'unchecked' };
};
