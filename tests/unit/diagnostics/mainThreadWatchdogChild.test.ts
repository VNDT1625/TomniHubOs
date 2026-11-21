/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main-thread watchdog under a real block (2026-10-16). A child process starts the watchdog and then blocks its own main
 * thread for six seconds, first with a JavaScript busy loop and then with Atomics.wait. The test reads the report file
 * while the child is still blocked: the report must already be on disk, which proves the worker does not depend on the
 * blocked main thread.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const FIXTURE = fileURLToPath(new URL('./fixtures/watchdogChild.mjs', import.meta.url));
const MODULE = fileURLToPath(
  new URL('../../../packages/desktop/src/process/services/diagnostics/mainThreadWatchdog.ts', import.meta.url)
);

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `read` until it contains `needle` while the child is still running, or times out. */
const readWhileBlocked = async (
  child: ChildProcess,
  reportFile: string,
  needle: string,
  timeoutMs: number
): Promise<string> => {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const text = await readFile(reportFile, 'utf8').catch(() => '');
    if (text.includes(needle) && child.exitCode === null) return text;
    await sleep(100);
  }
  return readFile(reportFile, 'utf8').catch(() => '');
};

describe('mainThreadWatchdog under a real block', () => {
  let directory = '';
  let child: ChildProcess | undefined;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'tomny-watchdog-child-'));
  });

  afterEach(async () => {
    child?.kill();
    child = undefined;
    await rm(directory, { recursive: true, force: true });
  });

  const start = (mode: 'busy' | 'atomics' | 'native', reportFile: string): ChildProcess =>
    spawn(process.execPath, [FIXTURE, MODULE, reportFile, mode], {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });

  it('writes the stack of a JavaScript busy loop to the report file while the main thread is blocked', async () => {
    const reportFile = path.join(directory, 'logs', 'watchdog.log');
    child = start('busy', reportFile);
    const text = await readWhileBlocked(child, reportFile, 'main thread paused', 20_000);
    expect(child.exitCode).toBeNull();
    expect(text).toContain('[Watchdog] main thread not responding');
    expect(text).toContain('last step: fixture:busy');
    expect(text).toContain('[Watchdog] main thread paused');
    expect(text).toContain('at busyWait (');
    expect(text).toMatch(/rss=\d+MB heapUsed=\d+MB/u);
  }, 30_000);

  it('pauses a main thread blocked in Atomics.wait, so the frame of the sleep is written', async () => {
    const reportFile = path.join(directory, 'logs', 'watchdog.log');
    child = start('atomics', reportFile);
    const text = await readWhileBlocked(child, reportFile, 'main thread paused', 20_000);
    expect(child.exitCode).toBeNull();
    expect(text).toContain('at syncSleep (');
  }, 30_000);

  it('records that the pause was not delivered when the main thread is inside a native call', async () => {
    const reportFile = path.join(directory, 'logs', 'watchdog.log');
    child = start('native', reportFile);
    const text = await readWhileBlocked(child, reportFile, 'pause not delivered', 20_000);
    expect(child.exitCode).toBeNull();
    expect(text).toContain('[Watchdog] main thread not responding');
    expect(text).toContain('pause not delivered: probably blocked in native call');
    expect(text).toContain('last step: fixture:native');
    expect(text).toMatch(/cpuUser=\d+ms/u);
  }, 30_000);
});
