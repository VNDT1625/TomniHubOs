/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Runs a Docker Compose application of a package (`launcher` target `compose`, design section 10.12). Same contract as
 * the repo process endpoint, so `PackageServiceControl` can supervise it with the same approval, evidence and Stop:
 *
 * - The command lines are fixed here: `docker compose -p <project> -f <file> up -d` and `... down --remove-orphans`.
 *   Nothing comes from the package except the compose file path, which must be a regular file inside the package.
 * - The file is scanned again right before it runs (`scanComposeFile`); a refused setting stops the start.
 * - The child gets the minimal base environment only: no declared variables, no secrets, no `DOCKER_HOST`.
 * - Every run has a time limit and is killed with its process tree on timeout or cancellation. Output goes through the
 *   same masked ring buffer as other programs.
 * - Docker is a runtime Tomny does not ship: when `docker compose` is not usable the start fails with the stable code
 *   `RUNTIME_UNSUPPORTED` and a readable sentence, never silently.
 * - `up -d` returns when the containers are started, so after that the application counts as running until Stop.
 */

import { createHash } from 'node:crypto';
import { open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { RepoProcessEndpoint } from '../repoProcessEndpoint';
import { createRepoProcessLog } from '../repoProcessLog';
import {
  RepoProcessError,
  type RepoProcessEvent,
  type RepoProcessPorts,
  type RepoProcessState,
  type ServiceSlots,
} from '../repoProcessPorts';
import { MAX_COMPOSE_BYTES, scanComposeFile } from './composeScan';

export const COMPOSE_SERVICE_ID = 'compose';
export const COMPOSE_VERSION_TIMEOUT_MS = 15_000;
export const COMPOSE_UP_TIMEOUT_MS = 600_000;
export const COMPOSE_DOWN_TIMEOUT_MS = 120_000;
const COMPOSE_STOP_GRACE_MS = 5_000;
const DOCKER = 'docker';
const BACKSLASH = String.fromCodePoint(92);
const NUL = String.fromCodePoint(0);

export type ComposeSpec = Readonly<{
  /** Absolute package directory chosen by Main. */
  packageDirectory: string;
  /** Package-relative compose file, as declared by the connection. */
  file: string;
  /** Docker Compose project name; see `composeProjectName`. */
  projectName: string;
}>;

export type ComposeDependencies = Readonly<{
  ports: RepoProcessPorts;
  slots?: ServiceSlots;
  onEvent?: (event: RepoProcessEvent) => void;
  versionTimeoutMs?: number;
  upTimeoutMs?: number;
  downTimeoutMs?: number;
  stopGraceMs?: number;
}>;

/** One stable project per package connection, so Stop finds exactly what Start created. */
export const composeProjectName = (packageId: string, connectionId: string): string =>
  `tomny-${createHash('sha256').update(`${packageId}${NUL}${connectionId}`).digest('hex').slice(0, 16)}`;

/** The argument vectors Tomny runs; exported so the approval shows exactly these. */
export const composeUpArgs = (project: string, file: string): readonly string[] => [
  'compose',
  '-p',
  project,
  '-f',
  file,
  'up',
  '-d',
];
export const composeDownArgs = (project: string, file: string): readonly string[] => [
  'compose',
  '-p',
  project,
  '-f',
  file,
  'down',
  '--remove-orphans',
];

const resolveComposeFile = async (packageDirectory: string, file: string): Promise<string> => {
  const forbidden = (why: string): RepoProcessError =>
    new RepoProcessError('CWD_FORBIDDEN', `Compose file is not allowed (${why}): ${file}`, COMPOSE_SERVICE_ID);
  if (
    file === '' ||
    file.includes(BACKSLASH) ||
    path.isAbsolute(file) ||
    /^[A-Za-z]:/u.test(file) ||
    file.split('/').some((part) => part === '..' || part === '' || part === '.')
  ) {
    throw forbidden('unsafe path');
  }
  let root: string;
  let real: string;
  try {
    root = await realpath(packageDirectory);
    real = await realpath(path.resolve(root, file));
  } catch {
    throw forbidden('missing');
  }
  const inside = path.relative(root, real);
  if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) throw forbidden('leaves the package');
  const info = await stat(real);
  if (!info.isFile() || info.size > MAX_COMPOSE_BYTES) throw forbidden('not a regular file of a normal size');
  return real;
};

const readText = async (absolute: string): Promise<string> => {
  const handle = await open(absolute, 'r');
  try {
    const buffer = Buffer.alloc(MAX_COMPOSE_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, MAX_COMPOSE_BYTES, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
};

type RunResult = Readonly<{ code: number | null; timedOut: boolean; aborted: boolean }>;

/**
 * Starts the application and resolves when `docker compose up -d` has finished. Rejects with `RepoProcessError`
 * (after stopping what it started) when it cannot start.
 */
export const startComposeEndpoint = async (
  deps: ComposeDependencies,
  spec: ComposeSpec,
  signal?: AbortSignal
): Promise<RepoProcessEndpoint> => {
  const { ports } = deps;
  const stopGraceMs = deps.stopGraceMs ?? COMPOSE_STOP_GRACE_MS;
  const file = await resolveComposeFile(spec.packageDirectory, spec.file);
  const scan = scanComposeFile(await readText(file));
  if (scan.problems.length > 0) {
    throw new RepoProcessError(
      'SPEC_INVALID',
      scan.problems[0] ?? 'The compose file is not allowed.',
      COMPOSE_SERVICE_ID
    );
  }
  const cwd = path.dirname(file);
  const log = createRepoProcessLog(ports.clock.now);
  let state: RepoProcessState = 'stopped';
  let slotHeld = false;
  let stopPromise: Promise<void> | undefined;
  let upStarted = false;

  const emit = (next: RepoProcessState, extra: Partial<RepoProcessEvent> = {}): void => {
    state = next;
    deps.onEvent?.({ serviceId: COMPOSE_SERVICE_ID, state: next, ...extra });
  };
  const releaseSlot = (): void => {
    if (slotHeld) {
      slotHeld = false;
      deps.slots?.release(1);
    }
  };

  const run = (args: readonly string[], timeoutMs: number, cancel?: AbortSignal): Promise<RunResult> =>
    new Promise<RunResult>((resolve) => {
      let timedOut = false;
      let aborted = false;
      let finished = false;
      const timer = new AbortController();
      const env: Record<string, string> = { ...ports.baseEnv(), NO_COLOR: '1' };
      const child = ports.spawn({ command: DOCKER, args, cwd, env });
      const kill = (): void => {
        if (child.pid !== undefined) void ports.killTree(child.pid, stopGraceMs);
      };
      const onAbort = (): void => {
        aborted = true;
        kill();
      };
      child.onOutput((stream, chunk) => log.append(stream, chunk));
      child.onExit((code) => {
        finished = true;
        timer.abort();
        cancel?.removeEventListener('abort', onAbort);
        log.flush();
        resolve({ code, timedOut, aborted });
      });
      ports.clock.sleep(timeoutMs, timer.signal).then(
        () => {
          if (!finished) {
            timedOut = true;
            kill();
          }
        },
        (): undefined => undefined
      );
      if (cancel?.aborted === true) onAbort();
      else cancel?.addEventListener('abort', onAbort, { once: true });
    });

  const down = async (): Promise<boolean> => {
    const result = await run(composeDownArgs(spec.projectName, file), deps.downTimeoutMs ?? COMPOSE_DOWN_TIMEOUT_MS);
    return result.code === 0;
  };

  const stop = (): Promise<void> => {
    stopPromise ??= (async () => {
      let clean = true;
      if (upStarted) clean = await down();
      releaseSlot();
      if (clean) emit('stopped');
      else {
        emit('error', {
          code: 'ABORTED',
          message: 'Docker Compose could not stop the application. Run "docker compose down" for it by hand.',
        });
      }
    })();
    return stopPromise;
  };

  if (deps.slots !== undefined && !deps.slots.acquire(1)) {
    throw new RepoProcessError('SERVICE_LIMIT', 'Too many services are running; stop one first', COMPOSE_SERVICE_ID);
  }
  slotHeld = deps.slots !== undefined;
  emit('starting');
  try {
    const version = await run(['compose', 'version'], deps.versionTimeoutMs ?? COMPOSE_VERSION_TIMEOUT_MS, signal);
    if (version.aborted) throw new RepoProcessError('ABORTED', 'The start was cancelled.', COMPOSE_SERVICE_ID);
    if (version.code !== 0) {
      throw new RepoProcessError(
        'RUNTIME_UNSUPPORTED',
        'Docker Compose is not available. Install Docker Desktop (or the Docker Compose plugin) and start it, then try again.',
        COMPOSE_SERVICE_ID
      );
    }
    upStarted = true;
    const up = await run(composeUpArgs(spec.projectName, file), deps.upTimeoutMs ?? COMPOSE_UP_TIMEOUT_MS, signal);
    if (up.aborted) throw new RepoProcessError('ABORTED', 'The start was cancelled.', COMPOSE_SERVICE_ID);
    if (up.timedOut) {
      throw new RepoProcessError('READY_TIMEOUT', 'Docker Compose did not finish starting in time.', COMPOSE_SERVICE_ID);
    }
    if (up.code !== 0) {
      throw new RepoProcessError(
        'EXITED_BEFORE_READY',
        `Docker Compose could not start the application (exit ${up.code ?? 'none'}). See the log.`,
        COMPOSE_SERVICE_ID
      );
    }
  } catch (error) {
    await stop();
    throw error;
  }
  emit('ready');
  return {
    stop,
    services: () => [{ id: COMPOSE_SERVICE_ID, state, restarts: 0 }],
    logs: (serviceId) => (serviceId === COMPOSE_SERVICE_ID ? log.lines() : []),
  };
};

