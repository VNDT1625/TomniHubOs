/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Mutual HMAC handshake (design 3.4). Both ends prove they hold the pairing secret before any job moves, so a process
 * that grabs the port cannot pass as the add-on (TM2) and a web page or stranger cannot drive the bridge (TM1).
 *
 *   client -> hello     { protocol, role, client_nonce }
 *   server -> challenge { protocol, server_nonce, mac = HMAC(roleKey, "server" transcript) }   server proves first
 *   client -> proof     { mac = HMAC(roleKey, "client" transcript) }
 *   server -> ready     { bridge_version, protocol, blender, python, has_ui, caps, ops_hash }
 *
 * The transcript is the lines `tomni-blender-bridge`, the label, the protocol number, the role, the client nonce and the
 * server nonce, joined by `\n`. Every field is fixed-form text (decimal number, enumerated role, lowercase hex), so the
 * join is unambiguous; the label stops a captured proof from being reflected as the other side's proof.
 * Role keys: `agent` = HMAC-SHA256(K, "agent"); `admin` = K, which never leaves Main. The Python add-on mirrors this
 * byte for byte, and `source/contract/protocol-vectors.json` holds the shared test vectors.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BRIDGE_LIMITS, BRIDGE_PROTOCOL_VERSION, MIN_BLENDER_VERSION, type BridgeRole } from './constants';
import { makeBridgeError, type BridgeError } from './errors';
import {
  parseHandshakeClientFrame,
  parseHandshakeServerFrame,
  type Challenge,
  type ErrorFrame,
  type Hello,
  type Proof,
  type Ready,
} from './messages';

/** Size of the pairing secret `K` in bytes. */
export const PAIRING_SECRET_BYTES = 32;

export const generatePairingSecret = (): Buffer => randomBytes(PAIRING_SECRET_BYTES);

/** Lowercase hex of 32 random bytes, the form of a nonce on the wire. */
export const newNonce = (): string => randomBytes(32).toString('hex');

/** Derives the key one role uses. Throws on a secret of the wrong size so a truncated file never becomes a weak key. */
export const deriveRoleKey = (pairingSecret: Uint8Array, role: BridgeRole): Buffer => {
  if (pairingSecret.length !== PAIRING_SECRET_BYTES) throw new Error('pairing secret has the wrong size');
  return role === 'admin'
    ? Buffer.from(pairingSecret)
    : createHmac('sha256', pairingSecret).update('agent', 'utf8').digest();
};

export type HandshakeTranscript = Readonly<{
  protocol: number;
  role: BridgeRole;
  clientNonce: string;
  serverNonce: string;
}>;

/** The bytes both sides authenticate. */
export const handshakeTranscript = (label: 'server' | 'client', fields: HandshakeTranscript): string =>
  ['tomni-blender-bridge', label, String(fields.protocol), fields.role, fields.clientNonce, fields.serverNonce].join(
    '\n'
  );

export const handshakeMac = (roleKey: Uint8Array, label: 'server' | 'client', fields: HandshakeTranscript): string =>
  createHmac('sha256', roleKey).update(handshakeTranscript(label, fields), 'utf8').digest('hex');

/** Constant-time comparison of two hex MACs; different lengths are simply unequal. */
export const macEquals = (left: string, right: string): boolean => {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Whether a reported Blender version meets the minimum (3.6 LTS, owner decision Q3). */
export const isSupportedBlenderVersion = (version: readonly [number, number, number]): boolean =>
  version[0] > MIN_BLENDER_VERSION.major ||
  (version[0] === MIN_BLENDER_VERSION.major && version[1] >= MIN_BLENDER_VERSION.minor);

export const blenderTooOldError = (version: readonly [number, number, number]): BridgeError =>
  makeBridgeError(
    'BLENDER_TOO_OLD',
    `Blender ${version[0]}.${version[1]} is older than the supported ${MIN_BLENDER_VERSION.major}.${MIN_BLENDER_VERSION.minor}`,
    { required: [MIN_BLENDER_VERSION.major, MIN_BLENDER_VERSION.minor], found: [version[0], version[1]] }
  );

/**
 * Counts failed proofs and locks the port after too many (3 in 30 s of lockout by default). A lockout refuses every
 * handshake, including a valid one, until it ends: the point is to stop a guessing loop, not to be fair.
 */
export class AuthLockout {
  private failures = 0;
  private lockedUntil = 0;
  private readonly maxFailures: number;
  private readonly lockoutMs: number;

  constructor(options: Readonly<{ failuresBeforeLockout?: number; lockoutMs?: number }> = {}) {
    this.maxFailures = options.failuresBeforeLockout ?? BRIDGE_LIMITS.authFailuresBeforeLockout;
    this.lockoutMs = options.lockoutMs ?? BRIDGE_LIMITS.lockoutMs;
  }

  recordFailure(nowMs: number): void {
    this.failures += 1;
    if (this.failures >= this.maxFailures) {
      this.lockedUntil = nowMs + this.lockoutMs;
      this.failures = 0;
    }
  }

  recordSuccess(): void {
    this.failures = 0;
  }

  /** Milliseconds until handshakes are accepted again; 0 when the port is open. */
  retryAfterMs(nowMs: number): number {
    return Math.max(0, this.lockedUntil - nowMs);
  }
}

export type ServerStep =
  | { reply: Challenge; close: false }
  | { reply: Ready; close: false; role: BridgeRole }
  | { reply: ErrorFrame; close: true };

const errorStep = (error: BridgeError): ServerStep => ({ reply: { type: 'error', error }, close: true });

export type ServerHandshakeOptions = Readonly<{
  /** The key for each role this bridge serves. A role without a key can never authenticate. */
  roleKeys: Readonly<Partial<Record<BridgeRole, Uint8Array>>>;
  /** What the bridge reports in `ready`; read only after the peer proved the key. */
  info: () => Omit<Ready, 'type' | 'protocol'>;
  lockout: AuthLockout;
  now?: () => number;
  nonce?: () => string;
}>;

/**
 * Server side of one connection's handshake, as a pure state machine. The Python add-on implements the same machine;
 * this one serves the stand-in bridge used by tests and the Main admin tests.
 */
export class ServerHandshake {
  private state: 'hello' | 'proof' | 'done' | 'failed' = 'hello';
  private hello: Hello | undefined;
  private serverNonce = '';
  private readonly startedAt: number;
  private readonly now: () => number;
  private readonly nonce: () => string;

  constructor(private readonly options: ServerHandshakeOptions) {
    this.now = options.now ?? Date.now;
    this.nonce = options.nonce ?? newNonce;
    this.startedAt = this.now();
  }

  /** The caller closes the socket when this turns true (3 seconds without a finished handshake). */
  expired(): boolean {
    return this.state !== 'done' && this.now() - this.startedAt > BRIDGE_LIMITS.handshakeTimeoutMs;
  }

  /** Handles one decoded frame. Every refusal asks the caller to close after sending the reply. */
  onFrame(raw: unknown): ServerStep {
    if (this.state === 'done' || this.state === 'failed')
      return this.fail(makeBridgeError('BAD_REQUEST', 'handshake over'));
    if (this.expired()) return this.fail(makeBridgeError('AUTH_FAILED', 'handshake timed out'));
    const parsed = parseHandshakeClientFrame(raw);
    if (parsed.ok === false) return this.fail(parsed.error);
    const frame = parsed.value;
    if (this.state === 'hello') {
      if (frame.type !== 'hello') return this.fail(makeBridgeError('BAD_REQUEST', 'expected hello'));
      return this.onHello(frame);
    }
    if (frame.type !== 'proof') return this.fail(makeBridgeError('BAD_REQUEST', 'expected proof'));
    return this.onProof(frame);
  }

  private onHello(hello: Hello): ServerStep {
    if (hello.protocol !== BRIDGE_PROTOCOL_VERSION) {
      return this.fail(
        makeBridgeError('PROTOCOL_MISMATCH', 'protocol version not supported', { supported: [BRIDGE_PROTOCOL_VERSION] })
      );
    }
    const wait = this.options.lockout.retryAfterMs(this.now());
    if (wait > 0)
      return this.fail(makeBridgeError('AUTH_FAILED', 'too many failed attempts', { retry_after_ms: wait }));
    if (this.options.roleKeys[hello.role] === undefined) return this.failAuth();
    this.hello = hello;
    this.serverNonce = this.nonce();
    this.state = 'proof';
    return {
      reply: {
        type: 'challenge',
        protocol: BRIDGE_PROTOCOL_VERSION,
        server_nonce: this.serverNonce,
        mac: handshakeMac(this.keyOf(hello.role), 'server', this.fields(hello)),
      },
      close: false,
    };
  }

  private onProof(proof: Proof): ServerStep {
    const hello = this.hello;
    if (hello === undefined) return this.fail(makeBridgeError('INTERNAL', 'handshake state lost'));
    const expected = handshakeMac(this.keyOf(hello.role), 'client', this.fields(hello));
    if (!macEquals(expected, proof.mac)) return this.failAuth();
    this.options.lockout.recordSuccess();
    this.state = 'done';
    return {
      reply: { type: 'ready', protocol: BRIDGE_PROTOCOL_VERSION, ...this.options.info() },
      close: false,
      role: hello.role,
    };
  }

  private keyOf(role: BridgeRole): Uint8Array {
    const key = this.options.roleKeys[role];
    if (key === undefined) throw new Error('role has no key');
    return key;
  }

  private fields(hello: Hello): HandshakeTranscript {
    return {
      protocol: hello.protocol,
      role: hello.role,
      clientNonce: hello.client_nonce,
      serverNonce: this.serverNonce,
    };
  }

  /** One message for a wrong proof and for a role without a key, so a peer cannot probe which roles exist. */
  private failAuth(): ServerStep {
    this.options.lockout.recordFailure(this.now());
    return this.fail(makeBridgeError('AUTH_FAILED', 'authentication failed'));
  }

  private fail(error: BridgeError): ServerStep {
    this.state = 'failed';
    return errorStep(error);
  }
}

export type ClientStep =
  | { send: Proof; done?: undefined; error?: undefined }
  | { done: Ready; send?: undefined; error?: undefined }
  | { error: BridgeError; send?: undefined; done?: undefined };

export type ClientHandshakeOptions = Readonly<{
  role: BridgeRole;
  roleKey: Uint8Array;
  nonce?: () => string;
}>;

/** Client side of the handshake: the stdio server (role `agent`) and Main (role `admin`) both use it. */
export class ClientHandshake {
  private state: 'new' | 'challenge' | 'ready' | 'finished' = 'new';
  private clientNonce = '';
  private transcript: HandshakeTranscript | undefined;
  private readonly nonce: () => string;

  constructor(private readonly options: ClientHandshakeOptions) {
    this.nonce = options.nonce ?? newNonce;
  }

  /** The first frame to send. */
  hello(): Hello {
    this.clientNonce = this.nonce();
    this.state = 'challenge';
    return {
      type: 'hello',
      protocol: BRIDGE_PROTOCOL_VERSION,
      role: this.options.role,
      client_nonce: this.clientNonce,
    };
  }

  /** Handles one decoded frame from the bridge. */
  onFrame(raw: unknown): ClientStep {
    if (this.state === 'new' || this.state === 'finished')
      return this.stop(makeBridgeError('BAD_REQUEST', 'unexpected frame'));
    const parsed = parseHandshakeServerFrame(raw);
    if (parsed.ok === false) return this.stop(parsed.error);
    const frame = parsed.value;
    if (frame.type === 'error') return this.stop(frame.error);
    if (this.state === 'challenge') {
      if (frame.type !== 'challenge') return this.stop(makeBridgeError('BAD_REQUEST', 'expected challenge'));
      return this.onChallenge(frame);
    }
    if (frame.type !== 'ready') return this.stop(makeBridgeError('BAD_REQUEST', 'expected ready'));
    return this.onReady(frame);
  }

  private onChallenge(challenge: Challenge): ClientStep {
    if (challenge.protocol !== BRIDGE_PROTOCOL_VERSION) {
      return this.stop(
        makeBridgeError('PROTOCOL_MISMATCH', 'protocol version not supported', { supported: [BRIDGE_PROTOCOL_VERSION] })
      );
    }
    const fields: HandshakeTranscript = {
      protocol: BRIDGE_PROTOCOL_VERSION,
      role: this.options.role,
      clientNonce: this.clientNonce,
      serverNonce: challenge.server_nonce,
    };
    // The bridge must prove the key first: whoever holds the port without it never learns our proof.
    if (!macEquals(handshakeMac(this.options.roleKey, 'server', fields), challenge.mac)) {
      return this.stop(makeBridgeError('AUTH_FAILED', 'the bridge did not prove it holds the pairing key'));
    }
    this.transcript = fields;
    this.state = 'ready';
    return { send: { type: 'proof', mac: handshakeMac(this.options.roleKey, 'client', fields) } };
  }

  private onReady(ready: Ready): ClientStep {
    if (this.transcript === undefined) return this.stop(makeBridgeError('INTERNAL', 'handshake state lost'));
    if (ready.protocol !== BRIDGE_PROTOCOL_VERSION) {
      return this.stop(
        makeBridgeError('PROTOCOL_MISMATCH', 'protocol version not supported', { supported: [BRIDGE_PROTOCOL_VERSION] })
      );
    }
    if (!isSupportedBlenderVersion(ready.blender)) return this.stop(blenderTooOldError(ready.blender));
    this.state = 'finished';
    return { done: ready };
  }

  private stop(error: BridgeError): ClientStep {
    this.state = 'finished';
    return { error };
  }
}
