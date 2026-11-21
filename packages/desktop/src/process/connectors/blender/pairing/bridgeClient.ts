/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Client of the bridge protocol for one role (design 3.4). It runs the mutual HMAC handshake from the T1 contract, then
 * carries requests and the heartbeat. Main uses it as `admin`; the same class serves the stdio server as `agent`.
 *
 * Role separation is enforced here as well as by the bridge (TM12): a client built for one role refuses to send a
 * request type the other role owns, and does so before anything is written. Every failure is a {@link PairingError}
 * whose text has no key, no nonce and no response body.
 *
 * Limits on the way in: until the handshake ends, a frame may not exceed 4 KiB, so a stranger who grabbed the port
 * cannot make Main buffer more than that; afterwards the bridge limit of 8 MiB applies. Anything the decoder or a
 * schema refuses closes the connection.
 */

import {
  BRIDGE_LIMITS,
  ClientHandshake,
  FrameDecoder,
  FrameError,
  encodeFrame,
  isAdminRequestType,
  parseAdminParams,
  parseBridgeFrame,
  parseClientFrame,
  roleMayCall,
  type BridgeRole,
  type Ready,
} from '../protocol';
import {
  PairingError,
  pairingErrorFrom,
  type BridgeClientTiming,
  type BridgeConnection,
  type BridgeTransport,
} from './types';

/** Requests in flight at once. Main sends a handful of admin requests; more than this is a bug. */
const MAX_PENDING_REQUESTS = 16;

export const DEFAULT_CLIENT_TIMING: BridgeClientTiming = {
  handshakeMs: BRIDGE_LIMITS.handshakeTimeoutMs,
  heartbeatTimeoutMs: BRIDGE_LIMITS.heartbeatTimeoutMs,
  requestMs: 10_000,
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: PairingError) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type BridgeClientOptions = Readonly<{
  role: BridgeRole;
  /** The key of that role (`deriveRoleKey`). The client keeps its own copy and wipes it when the connection ends. */
  roleKey: Uint8Array;
  transport: BridgeTransport;
  timing?: Partial<BridgeClientTiming>;
  /** Prefix of request ids, so two clients of one process never collide in a log. */
  idPrefix?: string;
  /** Test seam: the nonce source of the handshake. */
  nonce?: () => string;
}>;

export class BridgeClient {
  private readonly role: BridgeRole;
  private readonly key: Buffer;
  private readonly handshake: ClientHandshake;
  private readonly decoder = new FrameDecoder(BRIDGE_LIMITS.handshakeFrameBytes);
  private readonly timing: BridgeClientTiming;
  private readonly idPrefix: string;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly closeListeners = new Set<(reason: PairingError) => void>();
  private phase: 'idle' | 'connecting' | 'handshake' | 'open' | 'closed' = 'idle';
  private connection: BridgeConnection | undefined;
  private handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
  private opening: { resolve: (ready: Ready) => void; reject: (error: PairingError) => void } | undefined;
  private readyInfo: Ready | undefined;
  private counter = 0;

  constructor(private readonly options: BridgeClientOptions) {
    this.role = options.role;
    this.key = Buffer.from(options.roleKey);
    this.timing = { ...DEFAULT_CLIENT_TIMING, ...options.timing };
    this.idPrefix = options.idPrefix ?? (options.role === 'admin' ? 'adm' : 'agt');
    this.handshake = new ClientHandshake({
      role: options.role,
      roleKey: this.key,
      ...(options.nonce === undefined ? {} : { nonce: options.nonce }),
    });
  }

  get isOpen(): boolean {
    return this.phase === 'open';
  }

  /** What the bridge reported once it proved the key; undefined before the handshake ends. */
  get ready(): Ready | undefined {
    return this.readyInfo;
  }

  /** Registers a listener for the end of the connection, whoever ended it. Returns an unsubscribe function. */
  onClosed(listener: (reason: PairingError) => void): () => void {
    this.closeListeners.add(listener);
    return () => {
      this.closeListeners.delete(listener);
    };
  }

  /** Connects and completes the handshake. A client opens once; a closed client is replaced, not reopened. */
  async open(): Promise<Ready> {
    if (this.phase !== 'idle') throw new PairingError('BAD_REQUEST', 'this client was already used');
    this.phase = 'connecting';
    let connection: BridgeConnection;
    try {
      connection = await this.options.transport.connect();
    } catch {
      this.finish(new PairingError('BRIDGE_DISCONNECTED', 'cannot reach the bridge'));
      throw new PairingError('BRIDGE_DISCONNECTED', 'cannot reach the bridge');
    }
    if (this.phase !== 'connecting') {
      connection.close();
      throw new PairingError('BRIDGE_DISCONNECTED', 'closed before the connection was ready');
    }
    this.phase = 'handshake';
    this.connection = connection;
    return new Promise<Ready>((resolve, reject) => {
      this.opening = { resolve, reject };
      connection.onData((chunk) => this.onData(chunk));
      connection.onClose(() =>
        this.finish(new PairingError('BRIDGE_DISCONNECTED', 'the bridge closed the connection'))
      );
      this.handshakeTimer = setTimeout(
        () => this.finish(new PairingError('AUTH_FAILED', 'the handshake did not finish in time')),
        this.timing.handshakeMs
      );
      this.write(this.handshake.hello());
    });
  }

  /**
   * Sends one request and waits for its response. Types the other role owns are refused here, unsent. The result is
   * whatever the bridge returned in `result`; the caller validates it for its own request.
   */
  request(type: string, params: Record<string, unknown> = {}, deadlineMs?: number): Promise<unknown> {
    if (this.phase !== 'open') {
      return Promise.reject(new PairingError('BRIDGE_DISCONNECTED', 'the bridge connection is not open'));
    }
    if (!roleMayCall(this.role, type)) {
      return Promise.reject(new PairingError('POLICY_BLOCKED', `role ${this.role} may not send this request`));
    }
    if (isAdminRequestType(type)) {
      const checked = parseAdminParams(type, params);
      if (checked.ok === false) return Promise.reject(pairingErrorFrom(checked.error));
    }
    if (this.pending.size >= MAX_PENDING_REQUESTS) {
      return Promise.reject(new PairingError('QUEUE_FULL', 'too many requests in flight'));
    }
    this.counter += 1;
    const id = `${this.idPrefix}-${this.counter}`;
    const deadline = Math.min(Math.max(1, deadlineMs ?? this.timing.requestMs), BRIDGE_LIMITS.deadlineMs.hardCap);
    const frame = { id, type, params, deadline_ms: deadline };
    const valid = parseClientFrame(frame);
    if (valid.ok === false) return Promise.reject(pairingErrorFrom(valid.error));
    let bytes: Buffer;
    try {
      bytes = encodeFrame(frame, BRIDGE_LIMITS.frameToBridgeBytes);
    } catch (error) {
      const code = error instanceof FrameError ? error.code : 'BAD_REQUEST';
      return Promise.reject(new PairingError(code, 'the request cannot be sent'));
    }
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(id);
          this.writeCancel(id);
          reject(new PairingError('TIMEOUT_RUNNING', 'the bridge did not answer in time'));
        },
        Math.min(this.timing.requestMs, deadline)
      );
      this.pending.set(id, { resolve, reject, timer });
      if (this.connection?.write(bytes) !== true) {
        this.finish(new PairingError('BRIDGE_DISCONNECTED', 'the bridge connection was lost'));
      }
    });
  }

  /** Ends the connection and fails everything still waiting. Safe to call at any time, more than once. */
  close(): void {
    this.finish(new PairingError('BRIDGE_DISCONNECTED', 'the connection was closed by Main'));
  }

  /** Read the mutable phase after a frame handler, which may synchronously close the socket. */
  private isClosed(): boolean {
    return this.phase === 'closed';
  }

  private onData(chunk: Uint8Array): void {
    if (this.phase === 'closed') return;
    for (const result of this.decoder.push(chunk)) {
      if (result.ok === false) {
        this.finish(pairingErrorFrom(result.error));
        return;
      }
      if (this.phase === 'handshake') this.onHandshakeFrame(result.value);
      else this.onFrame(result.value);
      if (this.isClosed()) return;
    }
  }

  private onHandshakeFrame(value: unknown): void {
    const step = this.handshake.onFrame(value);
    if (step.error !== undefined) {
      this.finish(pairingErrorFrom(step.error));
      return;
    }
    if (step.send !== undefined) {
      this.write(step.send);
      return;
    }
    if (step.done === undefined) return;
    if (this.handshakeTimer !== undefined) clearTimeout(this.handshakeTimer);
    this.handshakeTimer = undefined;
    this.phase = 'open';
    this.readyInfo = step.done;
    this.decoder.setMaxBodyBytes(BRIDGE_LIMITS.frameFromBridgeBytes);
    this.armHeartbeat();
    const opening = this.opening;
    this.opening = undefined;
    opening?.resolve(step.done);
  }

  private onFrame(value: unknown): void {
    this.armHeartbeat();
    const parsed = parseBridgeFrame(value);
    if (parsed.ok === false) {
      this.finish(pairingErrorFrom(parsed.error));
      return;
    }
    const frame = parsed.value;
    if (frame.kind === 'ping') {
      this.write({ type: 'pong', ts: frame.value.ts });
      return;
    }
    if (frame.kind === 'error') {
      this.finish(pairingErrorFrom(frame.value.error));
      return;
    }
    if (frame.kind === 'progress') return;
    const entry = this.pending.get(frame.value.id);
    // A response nobody waits for (late, or an id we never sent) is dropped.
    if (entry === undefined) return;
    this.pending.delete(frame.value.id);
    clearTimeout(entry.timer);
    if (frame.value.ok === true) entry.resolve(frame.value.result);
    else entry.reject(pairingErrorFrom(frame.value.error));
  }

  private armHeartbeat(): void {
    if (this.heartbeatTimer !== undefined) clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = setTimeout(
      () => this.finish(new PairingError('BRIDGE_DISCONNECTED', 'the bridge stopped answering')),
      this.timing.heartbeatTimeoutMs
    );
  }

  private write(value: unknown): void {
    let bytes: Buffer;
    try {
      bytes = encodeFrame(value, BRIDGE_LIMITS.frameToBridgeBytes);
    } catch {
      this.finish(new PairingError('INTERNAL', 'a frame could not be encoded'));
      return;
    }
    if (this.connection?.write(bytes) !== true) {
      this.finish(new PairingError('BRIDGE_DISCONNECTED', 'the bridge connection was lost'));
    }
  }

  private writeCancel(target: string): void {
    if (this.phase !== 'open') return;
    try {
      this.connection?.write(encodeFrame({ type: 'cancel', target }, BRIDGE_LIMITS.frameToBridgeBytes));
    } catch {
      // The request already failed for the caller; a cancel that cannot be sent changes nothing.
    }
  }

  /** The one exit: idempotent, wipes the key, fails every waiter, closes the stream. */
  private finish(reason: PairingError): void {
    if (this.phase === 'closed') return;
    this.phase = 'closed';
    if (this.handshakeTimer !== undefined) clearTimeout(this.handshakeTimer);
    if (this.heartbeatTimer !== undefined) clearTimeout(this.heartbeatTimer);
    this.handshakeTimer = undefined;
    this.heartbeatTimer = undefined;
    const opening = this.opening;
    this.opening = undefined;
    opening?.reject(reason);
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(reason);
    }
    this.pending.clear();
    this.key.fill(0);
    try {
      this.connection?.close();
    } catch {
      // Already closed.
    }
    this.connection = undefined;
    for (const listener of this.closeListeners) {
      try {
        listener(reason);
      } catch {
        // A listener must not break the shutdown.
      }
    }
    this.closeListeners.clear();
  }
}
