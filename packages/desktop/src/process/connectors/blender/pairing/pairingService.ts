/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main's side of pairing with the Tomni Blender bridge (design 3.4, 3.7, 3.9; threat TM12; task T9).
 *
 * Life of the secret `K`:
 *  - `prepare()` makes a fresh `K` in memory (rotation: every Connect that installs the add-on gets a new one). Nothing is
 *    stored yet, so a Connect that fails or is cancelled leaves the previous pairing exactly as it was.
 *  - The caller gives `K` to the installer through `withProvisionFile` (a private short-lived file, never an argument).
 *  - `commit()` runs once the add-on holds the new `K`: it drops the old admin connection and replaces the stored secret
 *    (and `K_agent`, which the MCP host later hands to the stdio server) in one step. `abort()` throws the new `K` away.
 *  - `revoke()` is "Disconnect": it asks the bridge to forget `K` (admin request) and removes it from the secret store.
 *
 * Roles: this service only ever authenticates as `admin`. It can set the allowed roots, grant a one-time path exception
 * and revoke; it has no way to call a tool. The agent role belongs to the stdio server and cannot do any of these.
 *
 * Every receipt is content free: step, outcome, error code. Neither a key, nor a path, nor a response body is recorded.
 */

import { generatePairingSecret } from '../protocol';
import { createAdminChannel, type AdminChannel } from './adminChannel';
import type { PairingKeyStore } from './keyStore';
import { withProvisionFile } from './provisionFile';
import {
  PairingError,
  type BridgeClientTiming,
  type BridgeRoot,
  type BridgeTransport,
  type OnceGrant,
  type PairingAuditEvent,
} from './types';

export type PairingServiceDeps = Readonly<{
  store: PairingKeyStore;
  transport: BridgeTransport;
  /**
   * The roots to send right after an admin handshake when none were set yet (the data folder plus workspaces in use).
   * A failure to send them fails the open: a bridge that did not get its roots must not look ready.
   */
  initialRoots?: () => Promise<readonly BridgeRoot[] | undefined>;
  audit?: (event: PairingAuditEvent) => void;
  timing?: Partial<BridgeClientTiming>;
  /** Test seams. */
  generateSecret?: () => Buffer;
  now?: () => number;
  nonce?: () => string;
}>;

/** What Disconnect achieved on each side. The local side is cleared whatever the bridge answered. */
export type RevokeResult = Readonly<{
  /**
   * `revoked`: the bridge confirmed. `unconfirmed`: it dropped the connection after the request, probably done.
   * `refused`: it answered with an error. `unreachable`: Blender or the add-on was not reachable, so the copy of `K`
   * kept by the add-on stays until the next Connect replaces it. `not-paired`: nothing was stored.
   */
  bridge: 'revoked' | 'unconfirmed' | 'refused' | 'unreachable' | 'not-paired';
  local: 'cleared' | 'failed';
}>;

export type PairingStatus = Readonly<{ paired: boolean; adminConnected: boolean; rotationPending: boolean }>;

/** A new `K` that is not stored yet. */
export type PendingPairing = Readonly<{
  /** Writes `K` to a private temporary file, runs `use` with its path, then wipes the file (also when `use` throws). */
  withProvisionFile: <T>(directory: string, use: (filePath: string) => Promise<T>) => Promise<T>;
  /** The add-on holds the new `K`: make it the pairing. Fails when this pairing was replaced or already finished. */
  commit: () => Promise<void>;
  /** The Connect did not finish: forget the new `K`. The stored pairing is untouched. */
  abort: () => void;
}>;

type PendingToken = { secret: Buffer };

const asPairingError = (error: unknown): PairingError =>
  error instanceof PairingError ? error : new PairingError('INTERNAL', 'unexpected pairing failure');

export const createPairingService = (deps: PairingServiceDeps) => {
  const now = deps.now ?? Date.now;
  const generate = deps.generateSecret ?? generatePairingSecret;
  let channel: AdminChannel | undefined;
  let opening: Promise<AdminChannel> | undefined;
  let pending: PendingToken | undefined;
  let desiredRoots: BridgeRoot[] | undefined;
  /** The bridge asked for a pause after failed proofs; hammering it would lock the agent out too. */
  let blockedUntil = 0;
  let tail: Promise<unknown> = Promise.resolve();

  const record = (step: PairingAuditEvent['step'], outcome: PairingAuditEvent['outcome'], code?: string): void => {
    try {
      deps.audit?.({ step, outcome, ...(code === undefined ? {} : { code }) });
    } catch {
      // A receipt problem must never change what pairing does.
    }
  };

  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch((): undefined => undefined);
    return run;
  };

  const connectNew = async (pushRoots: boolean): Promise<AdminChannel> => {
    const wait = blockedUntil - now();
    if (wait > 0) {
      throw new PairingError('AUTH_FAILED', 'the bridge asked for a pause after failed attempts', {
        retry_after_ms: wait,
      });
    }
    const secret = await deps.store.load();
    if (secret === undefined) throw new PairingError('NOT_PAIRED', 'Blender is not paired');
    const next = createAdminChannel({
      pairingSecret: secret,
      transport: deps.transport,
      ...(deps.timing === undefined ? {} : { timing: deps.timing }),
      ...(deps.nonce === undefined ? {} : { nonce: deps.nonce }),
    });
    secret.fill(0);
    try {
      await next.open();
      if (pushRoots) {
        const roots = desiredRoots ?? (await deps.initialRoots?.());
        if (roots !== undefined) {
          await next.rootsSet(roots);
          desiredRoots = [...roots];
        }
      }
    } catch (error) {
      next.close();
      const failure = asPairingError(error);
      const retry = failure.data?.['retry_after_ms'];
      if (failure.code === 'AUTH_FAILED' && typeof retry === 'number') blockedUntil = now() + retry;
      record('admin-open', 'failed', failure.code);
      throw failure;
    }
    next.onClosed(() => {
      if (channel === next) channel = undefined;
    });
    channel = next;
    record('admin-open', 'ok');
    return next;
  };

  /** The open admin channel, connecting first when there is none. Concurrent callers share one attempt. */
  const openChannel = async (pushRoots: boolean): Promise<AdminChannel> => {
    if (channel?.isOpen() === true) return channel;
    if (opening !== undefined) return opening;
    const attempt = connectNew(pushRoots);
    opening = attempt;
    try {
      return await attempt;
    } finally {
      if (opening === attempt) opening = undefined;
    }
  };

  /** Used before the key changes: a connection made with the old key must not outlive it. */
  const closeChannel = async (): Promise<void> => {
    if (opening !== undefined) await opening.catch((): undefined => undefined);
    channel?.close();
    channel = undefined;
  };

  const drop = (token: PendingToken): boolean => {
    if (pending !== token) return false;
    token.secret.fill(0);
    pending = undefined;
    return true;
  };

  const commit = (token: PendingToken): Promise<void> =>
    serial(async () => {
      if (pending !== token) throw new PairingError('PAIRING_BUSY', 'this pairing was replaced or already finished');
      await closeChannel();
      try {
        await deps.store.save(token.secret);
      } catch (error) {
        drop(token);
        const failure = asPairingError(error);
        record('commit', 'failed', failure.code);
        throw failure;
      }
      drop(token);
      blockedUntil = 0;
      record('commit', 'ok');
    });

  const prepare = (): PendingPairing => {
    if (pending !== undefined) drop(pending);
    const token: PendingToken = { secret: generate() };
    pending = token;
    record('prepare', 'ok');
    return {
      withProvisionFile: (directory, use) => {
        if (pending !== token) {
          return Promise.reject(new PairingError('PAIRING_BUSY', 'this pairing was replaced or already finished'));
        }
        return withProvisionFile(token.secret, directory, use);
      },
      commit: () => commit(token),
      abort: () => {
        if (drop(token)) record('abort', 'ok');
      },
    };
  };

  /** Sends a request that needs the admin channel and records its outcome without the content. */
  const adminCall = async (
    step: 'roots-set' | 'grant-once',
    send: (admin: AdminChannel) => Promise<void>,
    pushRoots: boolean
  ): Promise<void> => {
    try {
      await send(await openChannel(pushRoots));
      record(step, 'ok');
    } catch (error) {
      const failure = asPairingError(error);
      record(step, 'failed', failure.code);
      throw failure;
    }
  };

  const revoke = (): Promise<RevokeResult> =>
    serial(async () => {
      if (pending !== undefined) drop(pending);
      let bridge: RevokeResult['bridge'] = 'unreachable';
      let admin: AdminChannel | undefined;
      try {
        admin = await openChannel(false);
      } catch (error) {
        const code = asPairingError(error).code;
        bridge = code === 'NOT_PAIRED' ? 'not-paired' : 'unreachable';
      }
      if (admin !== undefined) {
        try {
          await admin.revoke();
          bridge = 'revoked';
        } catch (error) {
          bridge = asPairingError(error).code === 'BRIDGE_DISCONNECTED' ? 'unconfirmed' : 'refused';
        }
      }
      await closeChannel();
      // The local copy goes whatever the bridge said: without it Main cannot open the admin channel and the stdio
      // server cannot be launched with a key.
      const cleared = await deps.store.clear().catch((): boolean => false);
      desiredRoots = undefined;
      blockedUntil = 0;
      record('revoke', bridge === 'revoked' && cleared ? 'ok' : 'failed', bridge);
      return { bridge, local: cleared ? 'cleared' : 'failed' };
    });

  return {
    prepare,

    /** Makes `Connect` rotate the key for one package: the hook the connect flow calls before it installs the add-on. */
    connectHook: (packageId: string) => ({
      prepare: (target: Readonly<{ packageId: string }>): PendingPairing | undefined =>
        target.packageId === packageId ? prepare() : undefined,
    }),

    /** Replaces the allowed roots on the bridge. The list is remembered and sent again after each reconnect. */
    setRoots: async (roots: readonly BridgeRoot[]): Promise<void> => {
      desiredRoots = [...roots];
      // Connecting here does not push the remembered roots first: the request below carries the new list itself.
      await adminCall('roots-set', (admin) => admin.rootsSet(roots), false);
    },

    // A channel opened for a grant first receives the roots, so the exception has something to be an exception to.
    grantOnce: (grant: OnceGrant): Promise<void> => adminCall('grant-once', (admin) => admin.grantOnce(grant), true),

    revoke,

    status: async (): Promise<PairingStatus> => {
      let paired = false;
      try {
        const secret = await deps.store.load();
        paired = secret !== undefined;
        secret?.fill(0);
      } catch {
        paired = false;
      }
      return { paired, adminConnected: channel?.isOpen() === true, rotationPending: pending !== undefined };
    },

    /** Ends the admin connection and forgets an unfinished pairing. Stored keys stay. */
    dispose: (): void => {
      if (pending !== undefined) drop(pending);
      channel?.close();
      channel = undefined;
    },
  };
};

export type PairingService = ReturnType<typeof createPairingService>;
