/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Shared types of the Main side of the Blender bridge pairing (design 3.4, 3.7 and 5.1 TM12, task T9).
 *
 * Main holds the pairing secret `K` and speaks to the bridge as `admin` only. The stdio MCP server is the `agent`; its
 * key `K_agent = HMAC(K, "agent")` reaches it through the package secret store, never through Main's code.
 */

import type { BridgeError, BridgeErrorCode } from '../protocol';

/** One accepted byte stream to the bridge. `write` returns false when the stream is already closed. */
export type BridgeConnection = Readonly<{
  write: (bytes: Uint8Array) => boolean;
  /** Registered once, before the first byte can arrive. */
  onData: (listener: (chunk: Uint8Array) => void) => void;
  /** Called at most once, whoever closed the stream. */
  onClose: (listener: () => void) => void;
  close: () => void;
}>;

/** Opens a connection to the bridge. The real one is loopback TCP (`loopbackTransport.ts`); tests use a fake. */
export type BridgeTransport = Readonly<{
  connect: () => Promise<BridgeConnection>;
}>;

/** Timing of the client, in milliseconds. Defaults come from the protocol limits (design 3.4 and 3.6). */
export type BridgeClientTiming = Readonly<{
  /** Whole handshake, from the first byte sent. */
  handshakeMs: number;
  /** Any frame resets this; silence this long is a lost bridge. */
  heartbeatTimeoutMs: number;
  /** One request, from sending it to its response. */
  requestMs: number;
}>;

export type PairingErrorCode = BridgeErrorCode | 'NOT_PAIRED' | 'STORE_FAILED' | 'PAIRING_BUSY';

/**
 * Every failure of this module. The message is bounded and carries no key, no path and no response body, so it can be
 * logged and shown; callers branch on `code`.
 */
export class PairingError extends Error {
  readonly code: PairingErrorCode;
  readonly data?: Record<string, unknown>;

  constructor(code: PairingErrorCode, message: string, data?: Record<string, unknown>) {
    super(message);
    this.name = 'PairingError';
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

export const pairingErrorFrom = (error: BridgeError): PairingError =>
  new PairingError(error.code, error.message, error.data);

/** A root the bridge may read and write under (design 3.9). `roots.set` replaces the whole list. */
export type BridgeRoot = Readonly<{ kind: 'data' | 'workspace'; path: string }>;

/** A one-time exception for a path outside the roots, for exactly one job (design 3.9 `grant.once`). */
export type OnceGrant = Readonly<{ job: string; path: string; op: string }>;

/** A content-free receipt of one pairing step. It never carries a key, a path or a response body. */
export type PairingAuditEvent = Readonly<{
  step: 'prepare' | 'commit' | 'abort' | 'admin-open' | 'roots-set' | 'grant-once' | 'revoke';
  outcome: 'ok' | 'failed';
  code?: string;
}>;
