/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main-thread watchdog (diagnostics only). A worker thread expects a heartbeat from the Electron main thread every
 * 250 ms. When the last heartbeat is more than 2 s old, the worker writes a report DIRECTLY to a file and to its own
 * stderr (fd 2), then asks the main thread's inspector to pause and dumps the top call frames. While the stall lasts it
 * repeats the dump every 5 s. It never sends its report through the main thread, because that thread is the one that is
 * blocked. Enabled in development, or with TOMNY_WATCHDOG=1 (TOMNY_WATCHDOG=0 disables it).
 *
 * Limits: a main thread blocked inside a native synchronous call (for example Atomics.wait or a native addon) cannot
 * be paused until that call returns. The report then says "pause not delivered" with the last step, memory and CPU
 * of the process. The watchdog never throws and never blocks the caller.
 * Process boundary: Main-process module, no DOM APIs.
 */

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

export const WATCHDOG_HEARTBEAT_MS = 250;
export const WATCHDOG_BLOCK_MS = 2_000;
export const WATCHDOG_REPEAT_MS = 5_000;
export const WATCHDOG_PAUSE_TIMEOUT_MS = 1_000;
export const WATCHDOG_LAG_LOG_MS = 500;
const MAX_FRAMES = 15;
const MAX_BREADCRUMB_CHARS = 120;

/** One paused call frame, already mapped to 1-based line and column. */
export type WatchdogFrame = Readonly<{ functionName: string; url: string; line: number; column: number }>;

export type MainThreadWatchdog = Readonly<{ stop: () => void }>;

let breadcrumb = 'none';

/** Records what the main thread is doing now (a tool name, hook event or permission step). Cheap; never throws. */
export const setWatchdogBreadcrumb = (label: string): void => {
  breadcrumb = label.slice(0, MAX_BREADCRUMB_CHARS);
};

export const currentWatchdogBreadcrumb = (): string => breadcrumb;

/** Log lines for paused frames: at most {@link MAX_FRAMES}, one line each. */
export const formatFrames = (frames: readonly WatchdogFrame[], max: number = MAX_FRAMES): string[] =>
  frames
    .slice(0, Math.max(0, max))
    .map(
      (frame) => `  at ${frame.functionName || '(anonymous)'} (${frame.url || 'native'}:${frame.line}:${frame.column})`
    );

/** True when the last heartbeat is older than the block threshold. */
export const isBlocked = (lastBeatAt: number, now: number, blockMs: number = WATCHDOG_BLOCK_MS): boolean =>
  now - lastBeatAt > blockMs;

/** Milliseconds a timer ran late beyond its expected interval. Never negative. */
export const lagOf = (lastTickAt: number, now: number, expectedMs: number = WATCHDOG_HEARTBEAT_MS): number =>
  Math.max(0, now - lastTickAt - expectedMs);

/** Enabled in development by default; TOMNY_WATCHDOG=1 forces it on and TOMNY_WATCHDOG=0 forces it off. */
export const shouldEnableWatchdog = (env: NodeJS.ProcessEnv, isPackaged: boolean): boolean => {
  if (env.TOMNY_WATCHDOG === '0') return false;
  return env.TOMNY_WATCHDOG === '1' || !isPackaged;
};

/** Daily report file in the app's logs folder, for example logs/watchdog-2026-10-16.log (local date). */
export const watchdogReportPath = (userDataDirectory: string, now: Date = new Date()): string => {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return path.join(userDataDirectory, 'logs', `watchdog-${day}.log`);
};

/**
 * Worker body, run from a string so no separate bundle file is needed. It must stay self-contained. It writes its own
 * report to `reportFile` and to fd 2 with synchronous calls. Messages in from the main thread: {type:'beat', at,
 * breadcrumb}. It sends nothing back, so a blocked main thread cannot delay a report.
 */
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const inspector = require('node:inspector');
const fs = require('node:fs');
const { reportFile, heartbeatMs, blockMs, repeatMs, pauseTimeoutMs, maxFrames } = workerData;
let lastBeat = Date.now();
let lastBreadcrumb = 'none';
let episodeStart = 0;
let lastDumpAt = 0;
let pausing = false;
let pauseTimer;
let session;
const write = (line) => {
  const text = new Date().toISOString() + ' [Watchdog] ' + line + '\\n';
  try { fs.appendFileSync(reportFile, text); } catch (error) { /* keep stderr below */ }
  try { fs.writeSync(2, text); } catch (error) { /* nothing else can be done here */ }
};
const mb = (bytes) => Math.round(bytes / 1048576);
const resourceLine = () => {
  const memory = process.memoryUsage();
  const cpu = process.cpuUsage();
  return 'rss=' + mb(memory.rss) + 'MB heapUsed=' + mb(memory.heapUsed) + 'MB cpuUser=' + Math.round(cpu.user / 1000) + 'ms cpuSystem=' + Math.round(cpu.system / 1000) + 'ms';
};
try {
  session = new inspector.Session();
  session.connectToMainThread();
  session.on('Debugger.paused', (event) => {
    clearTimeout(pauseTimer);
    pausing = false;
    const raw = (event && event.params && event.params.callFrames) || [];
    write('main thread paused ' + (Date.now() - episodeStart) + 'ms after its last heartbeat; last step: ' + lastBreadcrumb + '; ' + resourceLine());
    for (const frame of raw.slice(0, maxFrames)) {
      const line = (frame.location && frame.location.lineNumber) || 0;
      const column = (frame.location && frame.location.columnNumber) || 0;
      write('  at ' + (frame.functionName || '(anonymous)') + ' (' + (frame.url || 'native') + ':' + (line + 1) + ':' + (column + 1) + ')');
    }
    session.post('Debugger.resume');
    session.post('Debugger.disable');
    lastDumpAt = Date.now();
  });
} catch (error) {
  session = undefined;
  write('inspector unavailable in the watchdog worker: ' + String((error && error.message) || error));
}
const requestPause = () => {
  if (!session) return;
  pausing = true;
  pauseTimer = setTimeout(() => {
    if (!pausing) return;
    pausing = false;
    write('pause not delivered: probably blocked in native call (no JS pause within ' + pauseTimeoutMs + 'ms); last step: ' + lastBreadcrumb + '; ' + resourceLine());
  }, pauseTimeoutMs);
  session.post('Debugger.enable', () => session.post('Debugger.pause', (error) => {
    if (!error) return;
    clearTimeout(pauseTimer);
    pausing = false;
    write('pause rejected: ' + error.message + '; last step: ' + lastBreadcrumb + '; ' + resourceLine());
  }));
};
parentPort.on('message', (message) => {
  if (message && message.type === 'beat' && typeof message.at === 'number') {
    lastBeat = message.at;
    lastBreadcrumb = typeof message.breadcrumb === 'string' ? message.breadcrumb : lastBreadcrumb;
  }
});
write('started: heartbeat ' + heartbeatMs + 'ms, block after ' + blockMs + 'ms, report file ' + reportFile);
setInterval(() => {
  const now = Date.now();
  if (now - lastBeat <= blockMs) {
    if (episodeStart) {
      write('main thread responsive again after about ' + (lastBeat - episodeStart) + 'ms; last step: ' + lastBreadcrumb);
      episodeStart = 0;
    }
    return;
  }
  if (pausing) return;
  if (!episodeStart) {
    episodeStart = lastBeat;
    write('main thread not responding for ' + (now - lastBeat) + 'ms; last step: ' + lastBreadcrumb + '; ' + resourceLine());
    requestPause();
    lastDumpAt = now;
    return;
  }
  if (now - lastDumpAt >= repeatMs) {
    write('still blocked for ' + (now - episodeStart) + 'ms; last step: ' + lastBreadcrumb + '; ' + resourceLine());
    requestPause();
    lastDumpAt = now;
  }
}, heartbeatMs);
`;

const NOOP: MainThreadWatchdog = { stop: () => undefined };

/**
 * Starts the watchdog when enabled. `reportFile` is where the worker writes its report (the directory is created).
 * Returns a handle whose `stop` ends it. Failures are logged and swallowed, so diagnostics can never stop the app.
 */
export const startMainThreadWatchdog = (options: {
  isPackaged: boolean;
  reportFile: string;
  env?: NodeJS.ProcessEnv;
  warn?: (message: string) => void;
}): MainThreadWatchdog => {
  const warn = options.warn ?? ((message: string): void => console.warn(message));
  try {
    if (!shouldEnableWatchdog(options.env ?? process.env, options.isPackaged)) return NOOP;
    mkdirSync(path.dirname(options.reportFile), { recursive: true });
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        reportFile: options.reportFile,
        heartbeatMs: WATCHDOG_HEARTBEAT_MS,
        blockMs: WATCHDOG_BLOCK_MS,
        repeatMs: WATCHDOG_REPEAT_MS,
        pauseTimeoutMs: WATCHDOG_PAUSE_TIMEOUT_MS,
        maxFrames: MAX_FRAMES,
      },
    });
    worker.unref();
    let lastTickAt = Date.now();
    const beat = setInterval(() => {
      const now = Date.now();
      const lag = lagOf(lastTickAt, now, WATCHDOG_HEARTBEAT_MS);
      lastTickAt = now;
      if (lag > WATCHDOG_LAG_LOG_MS) {
        warn(`[Watchdog] event loop lag ${lag}ms; last step: ${breadcrumb}`);
      }
      // oxlint-disable-next-line eslint-plugin-unicorn/require-post-message-target-origin -- Worker.postMessage has no origin.
      worker.postMessage({ type: 'beat', at: now, breadcrumb });
    }, WATCHDOG_HEARTBEAT_MS);
    beat.unref();
    worker.on('error', (error: Error) => warn(`[Watchdog] worker failed: ${error.message}`));
    return {
      stop: () => {
        clearInterval(beat);
        void worker.terminate().catch((): undefined => undefined);
      },
    };
  } catch (error) {
    warn(`[Watchdog] not started: ${error instanceof Error ? error.message : String(error)}`);
    return NOOP;
  }
};
