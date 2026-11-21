/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Off-main-thread process runner (2026-10-16). The runner must return the same outcome shape the hook and MTUI paths
 * rely on, and it must never create a process on the calling (main) thread. The spy on child_process.spawn fails the
 * test if a spawn happens on this thread while the runner works.
 */
import childProcess from 'node:child_process';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { runOffMainProcess, stopOffMainProcessRunner } from '@process/resources/nativeFile/offMainProcess';
import { runHookProcess } from '@process/integrations/hooks/hookProcess';

const NODE = process.execPath;

describe('off-main-thread process runner', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await stopOffMainProcessRunner();
  });

  it('returns stdout, passes stdin, and reports the exit code', async () => {
    const spawnSpy = vi.spyOn(childProcess, 'spawn');
    const result = await runOffMainProcess({
      file: NODE,
      args: ['-e', 'process.stdin.pipe(process.stdout)'],
      stdin: 'hello',
      timeoutMs: 20_000,
      maxOutputBytes: 1_000,
    });
    expect(result).toMatchObject({ exitCode: 0, stdout: 'hello', timedOut: false, aborted: false });
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it('caps captured output per stream and counts the rest', async () => {
    const result = await runOffMainProcess({
      file: NODE,
      args: ['-e', "process.stdout.write('x'.repeat(5000))"],
      timeoutMs: 20_000,
      maxOutputBytes: 100,
    });
    expect(result.stdout).toHaveLength(100);
    expect(result.stdoutBytes).toBe(5000);
    expect(result.stdoutTruncated).toBe(true);
  });

  it('kills a process that outlives the timeout and reports timedOut', async () => {
    const result = await runOffMainProcess({
      file: NODE,
      args: ['-e', 'setTimeout(() => {}, 60000)'],
      timeoutMs: 300,
      maxOutputBytes: 100,
    });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  }, 20_000);

  it('reports a start failure instead of throwing', async () => {
    const result = await runOffMainProcess({
      file: 'C:/tomny-missing-binary-for-test.exe',
      args: [],
      timeoutMs: 5_000,
      maxOutputBytes: 100,
    });
    expect(result.startError).toBeDefined();
    expect(result.exitCode).toBeNull();
  });

  it('kills the process when the abort signal fires', async () => {
    const controller = new AbortController();
    const pending = runOffMainProcess(
      { file: NODE, args: ['-e', 'setTimeout(() => {}, 60000)'], timeoutMs: 20_000, maxOutputBytes: 100 },
      controller.signal
    );
    setTimeout(() => controller.abort(), 200);
    const result = await pending;
    expect(result.aborted).toBe(true);
    expect(result.exitCode).toBeNull();
  }, 20_000);

  it('runs hook processes through the same runner, with the same outcome fields, and never spawns on this thread', async () => {
    const spawnSpy = vi.spyOn(childProcess, 'spawn');
    const outcome = await runHookProcess(
      {
        file: NODE,
        args: ['-e', 'process.stdout.write(\'{"ok":true}\')'],
        shell: false,
        env: process.env,
        cwd: process.cwd(),
      },
      '{}',
      20_000
    );
    expect(outcome).toMatchObject({ exitCode: 0, stdout: '{"ok":true}', timedOut: false, aborted: false });
    expect(spawnSpy).not.toHaveBeenCalled();
  });
});
