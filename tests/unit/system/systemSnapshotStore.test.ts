/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * System snapshot store (2026-10-16). Writes must not run synchronous file operations on the caller's thread, a newer
 * snapshot must replace a pending one, and a rename refused by Windows (EBUSY) must be retried.
 */
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemSnapshot } from '@process/system/systemInfoTypes';
import {
  SYSTEM_SNAPSHOT_FILE,
  createSnapshotStore,
  defaultSnapshotStoreDeps,
} from '@process/system/systemSnapshotStore';

const snapshot = (tag: string): SystemSnapshot => ({ tag, sampledAt: 1 }) as unknown as SystemSnapshot;

describe('system snapshot store', () => {
  let directory = '';

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomny-snapshot-'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  it('writes with asynchronous file operations only, leaving the newest snapshot on disk', async () => {
    const syncWrite = vi.spyOn(fs, 'writeFileSync');
    const syncRename = vi.spyOn(fs, 'renameSync');
    const store = createSnapshotStore(defaultSnapshotStoreDeps(directory));
    store.write(snapshot('first'));
    store.write(snapshot('second'));
    store.write(snapshot('third'));
    await store.flush();
    expect(syncWrite).not.toHaveBeenCalled();
    expect(syncRename).not.toHaveBeenCalled();
    const text = await readFile(path.join(directory, SYSTEM_SNAPSHOT_FILE), 'utf8');
    expect(JSON.parse(text)).toMatchObject({ tag: 'third' });
  });

  it('coalesces writes queued while one is running: the last snapshot wins, with at most one extra write', async () => {
    const written: string[] = [];
    let release: (() => void) | undefined;
    const store = createSnapshotStore({
      dir: directory,
      writeFile: async (_file, data) => {
        written.push(data);
        if (written.length === 1) await new Promise<void>((resolve) => (release = resolve));
      },
      rename: async () => undefined,
    });
    store.write(snapshot('a'));
    store.write(snapshot('b'));
    store.write(snapshot('c'));
    release?.();
    await store.flush();
    expect(written.map((data) => JSON.parse(data).tag)).toEqual(['a', 'c']);
  });

  it('retries a rename that Windows refuses while a scanner holds the file', async () => {
    let attempts = 0;
    const store = createSnapshotStore({
      dir: directory,
      writeFile: async () => undefined,
      rename: async () => {
        attempts += 1;
        if (attempts < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      },
      retryDelayMs: 1,
    });
    store.write(snapshot('retry'));
    await store.flush();
    expect(attempts).toBe(3);
  });

  it('does not throw when a write fails, and the next snapshot is still written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let fail = true;
    const written: string[] = [];
    const store = createSnapshotStore({
      dir: directory,
      writeFile: async (_file, data) => {
        if (fail) throw new Error('disk full');
        written.push(data);
      },
      rename: async () => undefined,
    });
    store.write(snapshot('lost'));
    await store.flush();
    fail = false;
    store.write(snapshot('kept'));
    await store.flush();
    expect(warn).toHaveBeenCalled();
    expect(written.map((data) => JSON.parse(data).tag)).toEqual(['kept']);
  });
});
