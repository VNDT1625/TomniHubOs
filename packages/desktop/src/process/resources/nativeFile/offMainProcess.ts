/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Child-process runner that keeps process creation off the Electron main thread (2026-10-16).
 *
 * On Windows, creating a child process is synchronous in the calling thread. A measured run blocked the main thread
 * for 3.4 s inside `spawn` of `mtui.exe`, and each hook starts a large executable. Every spawn here happens in one
 * worker thread instead; the main thread only posts a request and receives the result. The worker caps captured output
 * per stream, enforces the timeout, kills the whole process tree on timeout or cancel, and reports start failures.
 *
 * Process boundary: Main-process module, no DOM APIs.
 */

import { Worker } from 'node:worker_threads';

export type OffMainProcessRequest = Readonly<{
  file: string;
  args: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  shell?: boolean;
  /** Written to stdin, then stdin is closed. */
  stdin?: string;
  timeoutMs: number;
  /** Bytes kept per stream; the rest is counted and dropped, so the child never blocks on a full pipe. */
  maxOutputBytes: number;
}>;

export type OffMainProcessResult = {
  startError?: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  stdoutBytes: number;
  stderrBytes: number;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  timedOut: boolean;
  aborted: boolean;
};

/** Upper bound on concurrent runs inside the worker. Requests beyond it queue in the worker. */
export const OFF_MAIN_MAX_CONCURRENT = 4;
export const OFF_MAIN_MAX_PENDING = 128;
export const OFF_MAIN_IDLE_TIMEOUT_MS = 60_000;

const WORKER_SOURCE = `
const { parentPort } = require('node:worker_threads');
const { spawn } = require('node:child_process');
const PIPE_GRACE_MS = 250;
const KILL_WAIT_MS = 3000;
const MAX_CONCURRENT = ${OFF_MAIN_MAX_CONCURRENT};
const queue = [];
let running = 0;
const jobs = new Map();

const createCapture = (limit) => {
  const chunks = [];
  let kept = 0;
  let total = 0;
  return {
    push: (chunk) => {
      total += chunk.length;
      if (kept >= limit) return;
      const piece = chunk.length > limit - kept ? chunk.subarray(0, limit - kept) : chunk;
      chunks.push(piece);
      kept += piece.length;
    },
    text: () => Buffer.concat(chunks).toString('utf8').replace(/\\uFFFD$/, ''),
    total: () => total,
    truncated: () => total > limit,
  };
};

const killTree = (child) => {
  const pid = child.pid;
  if (pid !== undefined) {
    try {
      if (process.platform === 'win32') {
        spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => undefined);
      } else {
        process.kill(-pid, 'SIGKILL');
      }
    } catch (error) {
      // The group may already be gone; the direct child is killed below.
    }
  }
  try { child.kill('SIGKILL'); } catch (error) { /* already exited */ }
};

const runOne = (message) => {
  const job = { id: message.id, abort: () => undefined };
  jobs.set(message.id, job);
  const outcome = {
    exitCode: null, stdout: '', stderr: '', stdoutBytes: 0, stderrBytes: 0,
    stdoutTruncated: false, stderrTruncated: false, timedOut: false, aborted: false,
  };
  const stdout = createCapture(message.maxOutputBytes);
  const stderr = createCapture(message.maxOutputBytes);
  let child;
  let finished = false;
  let exited = false;
  let timeoutTimer;
  let graceTimer;
  let guardTimer;
  const finish = (result) => {
    if (finished) return;
    finished = true;
    clearTimeout(timeoutTimer);
    clearTimeout(graceTimer);
    clearTimeout(guardTimer);
    jobs.delete(message.id);
    const finalOutcome = result || {
      ...outcome,
      stdout: stdout.text(), stderr: stderr.text(),
      stdoutBytes: stdout.total(), stderrBytes: stderr.total(),
      stdoutTruncated: stdout.truncated(), stderrTruncated: stderr.truncated(),
    };
    if (finalOutcome.timedOut || finalOutcome.aborted) finalOutcome.exitCode = null;
    running -= 1;
    parentPort.postMessage({ type: 'result', id: message.id, outcome: finalOutcome });
    pump();
  };
  try {
    child = spawn(message.file, message.args, {
      cwd: message.cwd,
      env: message.env,
      shell: message.shell === true,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    finish({ ...outcome, startError: error && error.message ? error.message : String(error) });
    return;
  }
  job.abort = () => {
    if (finished) return;
    outcome.aborted = true;
    killTree(child);
    guardTimer = setTimeout(() => finish(null), KILL_WAIT_MS);
  };
  child.on('error', (error) => {
    if (child.pid === undefined) finish({ ...outcome, startError: error.message });
  });
  if (child.stdout) {
    child.stdout.on('data', (chunk) => stdout.push(chunk));
    child.stdout.on('error', () => undefined);
  }
  if (child.stderr) {
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.stderr.on('error', () => undefined);
  }
  child.on('exit', (code) => {
    exited = true;
    outcome.exitCode = code;
    graceTimer = setTimeout(() => finish(null), PIPE_GRACE_MS);
  });
  child.on('close', () => finish(null));
  if (child.stdin) {
    child.stdin.on('error', () => undefined);
    try { child.stdin.end(message.stdin === undefined ? '' : message.stdin); } catch (error) { /* already gone */ }
  }
  timeoutTimer = setTimeout(() => {
    if (exited || finished) return;
    outcome.timedOut = true;
    killTree(child);
    guardTimer = setTimeout(() => finish(null), KILL_WAIT_MS);
  }, message.timeoutMs);
};

const pump = () => {
  while (running < MAX_CONCURRENT && queue.length > 0) {
    running += 1;
    runOne(queue.shift());
  }
};

parentPort.on('message', (message) => {
  if (message.type === 'run') {
    queue.push(message);
    pump();
  } else if (message.type === 'cancel') {
    const job = jobs.get(message.id);
    if (job) job.abort();
    else {
      const index = queue.findIndex((item) => item.id === message.id);
      if (index >= 0) {
        queue.splice(index, 1);
        parentPort.postMessage({ type: 'result', id: message.id, outcome: { exitCode: null, stdout: '', stderr: '', stdoutBytes: 0, stderrBytes: 0, stdoutTruncated: false, stderrTruncated: false, timedOut: false, aborted: true } });
      }
    }
  }
});
`;

type Pending = {
  worker: Worker;
  resolve: (result: OffMainProcessResult) => void;
  reject: (error: Error) => void;
};

let worker: Worker | undefined;
let nextId = 1;
const pending = new Map<number, Pending>();

let idleTimer: ReturnType<typeof setTimeout> | undefined;

const clearIdleTimer = (): void => {
  if (idleTimer !== undefined) clearTimeout(idleTimer);
  idleTimer = undefined;
};

const rejectWorker = (target: Worker, error: Error): void => {
  for (const [id, entry] of pending) {
    if (entry.worker !== target) continue;
    pending.delete(id);
    entry.reject(error);
  }
};

const scheduleIdleReclaim = (target: Worker): void => {
  if (worker !== target || pending.size !== 0) return;
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    idleTimer = undefined;
    if (worker !== target || pending.size !== 0) return;
    worker = undefined;
        void target.terminate().catch((): undefined => undefined);
  }, OFF_MAIN_IDLE_TIMEOUT_MS);
  idleTimer.unref?.();
};

/** Diagnostic state; no command or environment contents are exposed. */
export const getOffMainProcessRunnerState = (): { loaded: boolean; pending: number } => ({
  loaded: worker !== undefined,
  pending: pending.size,
});

const ensureWorker = (): Worker => {
    clearIdleTimer();
  if (worker) return worker;
  const created = new Worker(WORKER_SOURCE, { eval: true });
  created.on('message', (message: { type?: unknown; id?: unknown; outcome?: OffMainProcessResult }) => {
    if (message.type !== 'result' || typeof message.id !== 'number' || !message.outcome) return;
    const entry = pending.get(message.id);
        if (!entry || entry.worker !== created) return;
    pending.delete(message.id);
    entry.resolve(message.outcome);
    scheduleIdleReclaim(created);
  });
  created.on('error', (error: Error) => {
        if (worker === created) {
      worker = undefined;
      clearIdleTimer();
    }
    rejectWorker(created, new Error(`process runner failed: ${error.message}`));
  });
  created.on('exit', () => {
        if (worker === created) {
      worker = undefined;
      clearIdleTimer();
    }
    rejectWorker(created, new Error('process runner stopped'));
  });
  worker = created;
  return created;
};

/**
 * Runs one process in the worker thread and resolves with its outcome. Never throws: a start failure or a runner
 * failure is reported in the result. An abort signal kills the process tree and resolves with `aborted: true`.
 */
export const runOffMainProcess = (
  request: OffMainProcessRequest,
  signal?: AbortSignal
): Promise<OffMainProcessResult> => {
  const id = nextId;
  nextId += 1;
  return new Promise<OffMainProcessResult>((resolve) => {
    const failed = (error: Error): void =>
      resolve({
        startError: error.message,
        exitCode: null,
        stdout: '',
        stderr: '',
        stdoutBytes: 0,
        stderrBytes: 0,
        stdoutTruncated: false,
        stderrTruncated: false,
        timedOut: false,
        aborted: false,
      });
        if (signal?.aborted) {
      resolve({ exitCode: null, stdout: '', stderr: '', stdoutBytes: 0, stderrBytes: 0, stdoutTruncated: false, stderrTruncated: false, timedOut: false, aborted: true });
      return;
    }
    if (pending.size >= OFF_MAIN_MAX_PENDING) {
      failed(new Error('Process runner queue is full.'));
      return;
    }
    let target: Worker;
    try {
      target = ensureWorker();
    } catch (error) {
      failed(error instanceof Error ? error : new Error(String(error)));
      return;
    }
        const onAbort = (): void => {
      try {
        target.postMessage({ type: 'cancel', id });
      } catch (error) {
        pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
        failed(error instanceof Error ? error : new Error(String(error)));
        scheduleIdleReclaim(target);
      }
    };
    pending.set(id, {
      worker: target,
      resolve: (result) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(result);
      },
      reject: (error) => {
        signal?.removeEventListener('abort', onAbort);
        failed(error);
      },
    });
    try {
      target.postMessage({ type: 'run', id, ...request });
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    } catch (error) {
      pending.delete(id);
      signal?.removeEventListener('abort', onAbort);
      failed(error instanceof Error ? error : new Error(String(error)));
      scheduleIdleReclaim(target);
    }
  });
};

/** Test helper: stops the worker and fails anything still pending. */
export const stopOffMainProcessRunner = async (): Promise<void> => {
    const current = worker;
  worker = undefined;
  clearIdleTimer();
  if (current) {
    rejectWorker(current, new Error('process runner stopped'));
    await current.terminate();
  }
};
