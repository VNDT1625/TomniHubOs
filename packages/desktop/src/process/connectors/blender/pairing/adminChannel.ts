/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The admin channel from Main to the bridge (design 3.1, 3.7, 3.9 and threat TM12). It is the only way the allowed
 * roots change, a one-time path exception is granted, or the pairing is revoked. It authenticates with `K` itself, which
 * never leaves Main; the agent channel (the stdio MCP server, key `K_agent`) cannot send any of these requests, and the
 * bridge checks that again on its side.
 *
 * Nothing here can run a tool: the admin role may send the three admin requests and `get_info` only.
 */

import { deriveRoleKey, type Ready } from '../protocol';
import { BridgeClient } from './bridgeClient';
import type { BridgeClientTiming, BridgeRoot, BridgeTransport, OnceGrant, PairingError } from './types';

export type AdminChannel = Readonly<{
  /** Connects and completes the handshake as `admin`. */
  open: () => Promise<Ready>;
  /** Replaces the whole list of allowed roots (`roots.set`). */
  rootsSet: (roots: readonly BridgeRoot[]) => Promise<void>;
  /** Lets exactly one job touch one path outside the roots (`grant.once`); it widens nothing and is not remembered. */
  grantOnce: (grant: OnceGrant) => Promise<void>;
  /** Asks the bridge to forget the pairing secret and close every connection (`revoke`). */
  revoke: () => Promise<void>;
  close: () => void;
  isOpen: () => boolean;
  onClosed: (listener: (reason: PairingError) => void) => () => void;
}>;

export type AdminChannelOptions = Readonly<{
  /** The pairing secret `K`. The channel derives what it needs and keeps no reference to this buffer. */
  pairingSecret: Uint8Array;
  transport: BridgeTransport;
  timing?: Partial<BridgeClientTiming>;
  nonce?: () => string;
}>;

export const createAdminChannel = (options: AdminChannelOptions): AdminChannel => {
  const key = deriveRoleKey(options.pairingSecret, 'admin');
  const client = new BridgeClient({
    role: 'admin',
    roleKey: key,
    transport: options.transport,
    ...(options.timing === undefined ? {} : { timing: options.timing }),
    ...(options.nonce === undefined ? {} : { nonce: options.nonce }),
  });
  // The client holds its own copy.
  key.fill(0);
  return {
    open: () => client.open(),
    rootsSet: async (roots) => {
      await client.request('roots.set', { roots: roots.map((root) => ({ kind: root.kind, path: root.path })) });
    },
    grantOnce: async (grant) => {
      await client.request('grant.once', { job: grant.job, path: grant.path, op: grant.op });
    },
    revoke: async () => {
      await client.request('revoke', {});
    },
    close: () => client.close(),
    isOpen: () => client.isOpen,
    onClosed: (listener) => client.onClosed(listener),
  };
};
