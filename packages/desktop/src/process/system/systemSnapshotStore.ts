/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Persistence for the latest {@link SystemSnapshot}.
 *
 * The System Insight sampler writes a `system-snapshot.json` file to the app data directory. The standalone Agent-plane
 * MCP server reads this file (it runs in a separate `node` process and cannot reach the live Main-process service or
 * Electron APIs) — the same cross-process pattern the Resource MCP server uses with `resource-state.json`.
 *
 * Writes are asynchronous and coalesced (2026-10-16): the sampler calls `write` on every tick while a viewer streams,
 * and a synchronous write plus rename on the Electron main thread blocked it for 2.8 s in a measured run. Only one write
 * runs at a time, and a newer snapshot replaces a pending one (last write wins). A rename that Windows refuses while a
 * scanner holds the file (EPERM, EBUSY, EACCES) is retried with backoff. Writes are best-effort and atomic-ish (write to
 * a temp file, then rename) so a reader never observes a half-written file.
 *
 * Process boundary: Main-process (Node.js) module — no DOM APIs.
 */

import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { SystemSnapshot } from './systemInfoTypes';

/** Name of the persisted snapshot file (read by the MCP server). */
export const SYSTEM_SNAPSHOT_FILE = 'system-snapshot.json';

const RETRYABLE_RENAME_CODES: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_ATTEMPTS = 4;

/** External writes injected for testability. Both resolve when the file operation has finished. */
export type SnapshotStoreDeps = {
  /** Directory that holds {@link SYSTEM_SNAPSHOT_FILE}. */
  dir: string;
  /** Write a file as UTF-8. */
  writeFile: (filePath: string, data: string) => Promise<void>;
  /** Atomically rename a file. */
  rename: (from: string, to: string) => Promise<void>;
  /** Pause before a rename retry, multiplied by the attempt number. Defaults to 50 ms. */
  retryDelayMs?: number;
};

/** Build default deps backed by real `fs/promises`. */
export const defaultSnapshotStoreDeps = (dir: string): SnapshotStoreDeps => ({
  dir,
  writeFile: (filePath, data) => fsp.writeFile(filePath, data, 'utf-8'),
  rename: (from, to) => fsp.rename(from, to),
});

/** A writer that persists snapshots to disk. */
export type SnapshotStore = {
  /** Queue the snapshot for writing (best-effort; never throws; a newer snapshot replaces a pending one). */
  write: (snapshot: SystemSnapshot) => void;
  /** Resolves when no write is queued or running. Used by tests and shutdown. */
  flush: () => Promise<void>;
};

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const errorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;

/** Create a snapshot store writing to {@link SnapshotStoreDeps.dir}. */
export const createSnapshotStore = (deps: SnapshotStoreDeps): SnapshotStore => {
  const target = path.join(deps.dir, SYSTEM_SNAPSHOT_FILE);
  const tmp = `${target}.tmp`;
  const retryDelayMs = deps.retryDelayMs ?? 50;
  let pending: string | undefined;
  let running: Promise<void> | undefined;

  const renameWithRetry = async (from: string, to: string): Promise<void> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await deps.rename(from, to);
        return;
      } catch (error) {
        if (attempt >= RENAME_ATTEMPTS || !RETRYABLE_RENAME_CODES.has(errorCode(error) ?? '')) throw error;
        await delay(retryDelayMs * attempt);
      }
    }
  };

  const drain = async (): Promise<void> => {
    while (pending !== undefined) {
      const data = pending;
      pending = undefined;
      try {
        await deps.writeFile(tmp, data);
        await renameWithRetry(tmp, target);
      } catch (error) {
        console.warn('[SystemInfo] Failed to persist system snapshot:', error);
      }
    }
  };

  const kick = (): void => {
    if (running) return;
    running = drain().then(() => {
      running = undefined;
      // A snapshot queued while the last write was finishing starts its own write.
      if (pending !== undefined) kick();
    });
  };

  const write = (snapshot: SystemSnapshot): void => {
    pending = JSON.stringify(snapshot);
    kick();
  };

  const flush = async (): Promise<void> => {
    while (running) await running;
  };

  return { write, flush };
};
