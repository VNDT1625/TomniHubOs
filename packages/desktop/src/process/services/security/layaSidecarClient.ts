import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { LayaPredictionResult, LayaPredictor, LayaQuestion } from './layaSemanticEgressModel';

/** Spawn attempts per start cycle: the first try and two retries. After the last one the client stops trying. */
export const LAYA_MAX_START_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_DELAY_MS = 1_000;
const DEFAULT_STARTUP_TIMEOUT_MS = 180_000;
const DEFAULT_WARMUP_TIMEOUT_MS = 30_000;
/** Below the 10 s outer limit of the security stage, so a hung sidecar is reported as a timeout inside that stage. */
const DEFAULT_REQUEST_TIMEOUT_MS = 9_000;

/**
 * cold: never started. warming: spawned, loading or answering the warm-up. ready: serving requests.
 * failed: the last attempt failed; a retry is pending, or (after LAYA_MAX_START_ATTEMPTS) it has given up.
 */
export type LayaSidecarState = 'cold' | 'warming' | 'ready' | 'failed';

/** The one request answered before the sidecar reports ready, so the first real request is not the slow one. */
export type LayaWarmupPayload = Readonly<{
  state: Readonly<Record<string, string>>;
  questions: Readonly<Record<string, LayaQuestion>>;
}>;

/** Lifecycle lines only (timings, failures). Never carries user text. */
export type LayaSidecarLogger = (level: 'info' | 'warn', message: string) => void;

/** Starts the sidecar process. Defaults to child_process.spawn; tests count launches here, not child boots. */
export type LayaSpawnFunction = (
  command: string,
  args: readonly string[],
  options: { stdio: ['pipe', 'pipe', 'pipe']; env: NodeJS.ProcessEnv }
) => ChildProcessWithoutNullStreams;

export type LayaSidecarConfig = Readonly<{
  pythonPath?: string;
  scriptPath?: string;
  startupTimeoutMs?: number;
  requestTimeoutMs?: number;
  warmupTimeoutMs?: number;
  retryBaseDelayMs?: number;
  log?: LayaSidecarLogger;
  spawnProcess?: LayaSpawnFunction;
}>;

type PendingRequest = {
  resolve: (result: LayaPredictionResult) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
};

const spawnChild: LayaSpawnFunction = (command, args, options) => spawn(command, args, options);

const toError = (value: unknown): Error => (value instanceof Error ? value : new Error(String(value)));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const createDeferred = (): Deferred => {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = (): void => res();
    reject = rej;
  });
  // An abandoned start must not surface as an unhandled rejection; callers that await it still see the error.
  promise.catch((): undefined => undefined);
  return { promise, resolve, reject };
};

const defaultLog: LayaSidecarLogger = (level, message) => {
  if (level === 'warn') console.warn(message);
  else console.log(message);
};

/**
 * Where the sidecar script lives: an explicit override, the working directory (development), or next to the
 * packaged app's resources. The first one that exists wins; the working-directory path is the last resort.
 */
export const resolveLayaScriptPath = (): string => {
  const resources = (process as { resourcesPath?: string }).resourcesPath;
  const candidates = [
    process.env.TOMNY_LAYA_SIDECAR,
    path.resolve(process.cwd(), 'scripts/laya_sidecar.py'),
    resources ? path.join(resources, 'scripts', 'laya_sidecar.py') : undefined,
    resources ? path.join(resources, 'app.asar.unpacked', 'scripts', 'laya_sidecar.py') : undefined,
  ].filter((candidate): candidate is string => Boolean(candidate));
  return (
    candidates.find((candidate) => existsSync(candidate)) ?? path.resolve(process.cwd(), 'scripts/laya_sidecar.py')
  );
};

/**
 * Owns one Laya sidecar process. Start, warm-up, retry and shutdown are one state machine: a start cycle runs up
 * to LAYA_MAX_START_ATTEMPTS spawns with exponential backoff, every failure rejects the requests in flight, and
 * stop() ends the cycle for good until the next explicit start.
 */
export class LayaSidecarClient {
  private process: ChildProcessWithoutNullStreams | null = null;
  private lifecycle: LayaSidecarState = 'cold';
  /** Spawns used by the current cycle. A request answered by the model resets it. */
  private attempts = 0;
  /** Every attempt of the cycle failed. Only stop() starts over. */
  private exhausted = false;
  /** Set by shutdown() at app quit: no start is possible afterwards. */
  private disposed = false;
  private warmupStarted = false;
  private warmupStartedAt = 0;
  /** Settles when the current start cycle reaches ready or gives up. */
  private cycle: Deferred | null = null;
  private startupTimer: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private readonly readyWaiters = new Set<(ready: boolean) => void>();
  private readonly pendingRequests = new Map<string, PendingRequest>();
  private readonly config: Required<LayaSidecarConfig>;
  private warmup: LayaWarmupPayload | null = null;

  public constructor(config: LayaSidecarConfig = {}) {
    this.config = {
      pythonPath: config.pythonPath ?? 'python',
      scriptPath: config.scriptPath ?? resolveLayaScriptPath(),
      startupTimeoutMs: config.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
      requestTimeoutMs: config.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      warmupTimeoutMs: config.warmupTimeoutMs ?? DEFAULT_WARMUP_TIMEOUT_MS,
      retryBaseDelayMs: config.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS,
      log: config.log ?? defaultLog,
      spawnProcess: config.spawnProcess ?? spawnChild,
    };
  }

  /** True once the model has loaded and requests are served without waiting. */
  public get ready(): boolean {
    return this.lifecycle === 'ready';
  }

  public get state(): LayaSidecarState {
    return this.lifecycle;
  }

  /** A representative request answered once at startup. Without it the first real request pays the warm-up. */
  public setWarmup(state: Readonly<Record<string, string>>, questions: Readonly<Record<string, LayaQuestion>>): void {
    this.warmup = { state, questions };
  }

  /**
   * Resolves true once the model is ready, or false when `timeoutMs` runs out first or startup has given up.
   * Never rejects, so a caller can degrade to its deterministic checks instead of failing a send. A cold client
   * starts in the background; a budget of 0 only asks and does not wait.
   */
  public whenReady(timeoutMs: number): Promise<boolean> {
    if (this.lifecycle === 'ready') return Promise.resolve(true);
    if (this.disposed || this.exhausted) return Promise.resolve(false);
    void this.start().catch((): undefined => undefined);
    if (timeoutMs <= 0) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const waiter = (ready: boolean): void => {
        clearTimeout(timer);
        this.readyWaiters.delete(waiter);
        resolve(ready);
      };
      const timer = setTimeout(() => waiter(false), timeoutMs);
      this.readyWaiters.add(waiter);
    });
  }

  /** Resolves when the model is ready. Rejects once every startup attempt has failed or the client was stopped. */
  public start(): Promise<void> {
    if (this.lifecycle === 'ready') return Promise.resolve();
    if (this.disposed) return Promise.reject(new Error('[LayaSidecarClient] Sidecar is shut down'));
    if (this.exhausted) {
      return Promise.reject(
        new Error(`[LayaSidecarClient] Sidecar failed to start after ${LAYA_MAX_START_ATTEMPTS} attempts`)
      );
    }
    if (!this.cycle) {
      const cycle = createDeferred();
      this.cycle = cycle;
      // A failed attempt with a retry scheduled is already on its way; only a cold client needs a first spawn.
      if (this.lifecycle === 'cold') this.spawnAttempt();
      return cycle.promise;
    }
    return this.cycle.promise;
  }

  private async warmUp(): Promise<void> {
    if (!this.warmup) return;
    await this.send(this.warmup.state, this.warmup.questions, undefined, this.config.warmupTimeoutMs);
  }

  private spawnAttempt(): void {
    this.attempts += 1;
    this.lifecycle = 'warming';
    this.warmupStarted = false;
    this.warmupStartedAt = performance.now();

    let spawned: ChildProcessWithoutNullStreams;
    try {
      spawned = this.config.spawnProcess(this.config.pythonPath, [this.config.scriptPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUNBUFFERED: '1' },
      });
    } catch (error) {
      this.failAttempt(null, toError(error));
      return;
    }
    const child = spawned;
    this.process = child;
    this.startupTimer = setTimeout(() => {
      const timeoutMs = this.config.startupTimeoutMs;
      this.failAttempt(child, new Error(`[LayaSidecarClient] Startup timed out after ${timeoutMs}ms`));
    }, this.config.startupTimeoutMs);

    const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line: string) => this.handleLine(child, line));
    // Sidecar stderr can echo request content, so it is drained and never logged.
    child.stderr.on('data', () => undefined);
    child.stdin.on('error', (error) => this.failAttempt(child, toError(error)));
    child.on('error', (error) => this.failAttempt(child, toError(error)));
    child.on('exit', (code) => {
      this.failAttempt(
        child,
        new Error(`[LayaSidecarClient] Process exited unexpectedly with code ${code}`),
        true
      );
    });
  }

  private handleLine(child: ChildProcessWithoutNullStreams, line: string): void {
    if (child !== this.process) return;
    const trimmed = line.trim();
    if (!trimmed) return;

    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(data)) return;

    if (data.status === 'ready') {
      this.onHandshake(child, data);
      return;
    }

    if (typeof data.id !== 'string') return;
    const pending = this.pendingRequests.get(data.id);
    if (!pending) return;
    if (data.status === 'ok') {
      const answers = isRecord(data.answers) ? data.answers : {};
      pending.resolve({ answers: answers as LayaPredictionResult['answers'] });
    } else {
      pending.reject(new Error(typeof data.error === 'string' ? data.error : 'Unknown Laya sidecar error'));
    }
  }

  private onHandshake(child: ChildProcessWithoutNullStreams, data: Record<string, unknown>): void {
    if (this.lifecycle !== 'warming' || this.warmupStarted) return;
    this.warmupStarted = true;
    this.clearStartupTimer();
    const backend =
      typeof data.backend === 'string' && /^[a-z0-9-]{1,32}$/u.test(data.backend) ? data.backend : 'unknown';
    const handshakeAt = performance.now();
    // The ready report waits for the warm-up answer. A failed warm-up is an attempt failure, not a hang.
    void this.warmUp().then(
      () => this.markReady(child, backend, handshakeAt),
      (error: unknown) => this.failAttempt(child, toError(error))
    );
  }

  private markReady(child: ChildProcessWithoutNullStreams, backend: string, handshakeAt: number): void {
    if (child !== this.process || this.lifecycle !== 'warming') return;
    this.lifecycle = 'ready';
    const now = performance.now();
    this.config.log(
      'info',
      `[LayaSidecar] ready: ${Math.round(process.uptime() * 1000)}ms after process start, ` +
        `${Math.round(now - this.warmupStartedAt)}ms from spawn (warm-up ${Math.round(now - handshakeAt)}ms, ` +
        `attempt ${this.attempts}/${LAYA_MAX_START_ATTEMPTS}, backend ${backend})`
    );
    const cycle = this.cycle;
    this.cycle = null;
    cycle?.resolve();
    this.notifyWaiters(true);
  }

  /**
   * One place for every way an attempt ends: startup timeout, warm-up failure, spawn error, or exit. A stale child
   * (already replaced or stopped) is ignored, so a late exit never clears a newer process.
   */
  private failAttempt(child: ChildProcessWithoutNullStreams | null, error: Error, exited = false): void {
    if (child !== null && child !== this.process) return;
    this.clearStartupTimer();
    const dying = this.process;
    this.process = null;
    if (dying && !exited) {
      try {
        dying.kill();
      } catch {
        /* already gone */
      }
    }
    this.rejectPendingRequests(error);
    this.lifecycle = 'failed';

    if (this.attempts >= LAYA_MAX_START_ATTEMPTS) {
      this.exhausted = true;
      this.config.log(
        'warn',
        `[LayaSidecar] giving up after ${this.attempts} attempts: ${error.message}`
      );
      const cycle = this.cycle;
      this.cycle = null;
      cycle?.reject(
        new Error(
          `[LayaSidecarClient] Sidecar failed to start after ${this.attempts} attempts: ${error.message}`
        )
      );
      this.notifyWaiters(false);
      return;
    }

    const delayMs = this.config.retryBaseDelayMs * 2 ** (this.attempts - 1);
    this.config.log(
      'warn',
      `[LayaSidecar] attempt ${this.attempts}/${LAYA_MAX_START_ATTEMPTS} failed (${error.message}); retry in ${delayMs}ms`
    );
    this.clearRetryTimer();
    const timer = setTimeout(() => {
      this.retryTimer = null;
      this.spawnAttempt();
    }, delayMs);
    timer.unref?.();
    this.retryTimer = timer;
  }

  private rejectPendingRequests(error: Error): void {
    for (const pending of this.pendingRequests.values()) {
      pending.reject(error);
    }
    this.pendingRequests.clear();
  }

  private notifyWaiters(ready: boolean): void {
    for (const waiter of this.readyWaiters) waiter(ready);
  }

  private clearStartupTimer(): void {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = null;
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private waitUntilReady(signal?: AbortSignal): Promise<void> {
    const starting = this.start();
    if (!signal) {
      return starting;
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = (): void => reject(new Error('Operation aborted while the sidecar was starting'));
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      starting.then(
        () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      );
    });
  }

  public async predict(
    state: Readonly<Record<string, string>>,
    questions: Readonly<Record<string, LayaQuestion>>,
    signal?: AbortSignal
  ): Promise<LayaPredictionResult> {
    if (this.lifecycle !== 'ready') {
      try {
        // Startup keeps running in the background after the caller gives up, so a slow cold start is not restarted.
        await this.waitUntilReady(signal);
      } catch (err) {
        throw new Error(`[LayaSidecarClient] Sidecar not ready: ${err instanceof Error ? err.message : String(err)}`, {
          cause: err,
        });
      }
    }

    const result = await this.send(state, questions, signal, this.config.requestTimeoutMs);
    // A real answer is the health signal that restores the full startup budget.
    this.attempts = 0;
    return result;
  }

  private send(
    state: Readonly<Record<string, string>>,
    questions: Readonly<Record<string, LayaQuestion>>,
    signal: AbortSignal | undefined,
    timeoutMs: number
  ): Promise<LayaPredictionResult> {
    const child = this.process;
    if (!child || !child.stdin.writable) {
      return Promise.reject(new Error('[LayaSidecarClient] Sidecar stdin is not writable'));
    }

    const id = randomUUID();

    return new Promise<LayaPredictionResult>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Operation aborted'));
        return;
      }

      const detach = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.pendingRequests.delete(id);
      };
      const timer = setTimeout(() => {
        detach();
        reject(new Error(`[LayaSidecarClient] Request ${id} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      const onAbort = (): void => {
        detach();
        reject(new Error('Operation aborted'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      this.pendingRequests.set(id, {
        resolve: (val) => {
          detach();
          resolve(val);
        },
        reject: (err) => {
          detach();
          reject(err);
        },
        timer,
      });

      child.stdin.write(JSON.stringify({ id, action: 'predict', state, questions }) + '\n');
    });
  }

  /** Final stop for app quit: stops the process and refuses every later start. */
  public shutdown(): void {
    this.disposed = true;
    this.stop();
  }

  /**
   * Stops the sidecar and fails everything waiting on it. The process is detached first, so its exit event is
   * ignored. A later start() begins a fresh cycle with a full attempt budget.
   */
  public stop(): void {
    const child = this.process;
    this.process = null;
    this.lifecycle = 'cold';
    this.exhausted = false;
    this.attempts = 0;
    this.warmupStarted = false;
    this.clearStartupTimer();
    this.clearRetryTimer();
    const error = new Error('[LayaSidecarClient] Sidecar stopped');
    this.rejectPendingRequests(error);
    const cycle = this.cycle;
    this.cycle = null;
    cycle?.reject(error);
    this.notifyWaiters(false);
    if (child) {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
  }
}

let sharedClient: LayaSidecarClient | null = null;

export const getSharedLayaSidecarClient = (): LayaSidecarClient => {
  if (!sharedClient) {
    sharedClient = new LayaSidecarClient();
  }
  return sharedClient;
};

/**
 * Starts the shared sidecar's warm-up without waiting for it. Called at process launch: it never throws and never
 * blocks, and a failure is retried and logged by the client while the chat pipeline degrades to its deterministic
 * checks.
 */
export const startLayaWarmup = (warmup: LayaWarmupPayload, client?: LayaSidecarClient): void => {
  try {
    const target = client ?? getSharedLayaSidecarClient();
    target.setWarmup(warmup.state, warmup.questions);
    void target.start().catch((): undefined => undefined);
  } catch (error) {
    console.warn('[LayaSidecar] warm-up could not start:', error instanceof Error ? error.message : 'unknown error');
  }
};

/** Stops the shared sidecar at quit. Never throws; a sidecar that was never started is left alone. */
export const stopSharedLayaSidecar = (): void => {
  try {
    sharedClient?.shutdown();
  } catch {
    /* quitting anyway */
  }
};

export const createLayaSidecarPredictor = (client: LayaSidecarClient = getSharedLayaSidecarClient()): LayaPredictor => {
  return (state, questions, signal) => client.predict(state, questions, signal);
};

export type LayaPipelinePredictorOptions = Readonly<{
  /**
   * How long a send may wait for a model that is still loading. The default 0 degrades at once, so the
   * deterministic checks answer without waiting; a positive budget trades that latency for the model's answer.
   */
  readyBudgetMs?: number;
}>;

/**
 * For the chat path, where a person is waiting. While the model is still loading it degrades to the deterministic
 * checks within the budget instead of making every stage wait. Starting is kicked off in the background, so later
 * messages find it ready.
 */
export const createLayaPipelinePredictor = (
  client: LayaSidecarClient = getSharedLayaSidecarClient(),
  options: LayaPipelinePredictorOptions = {}
): LayaPredictor => {
  const readyBudgetMs = options.readyBudgetMs ?? 0;
  return async (state, questions, signal) => {
    if (!client.ready) {
      const ready = await client.whenReady(readyBudgetMs);
      if (!ready) throw new Error('[LayaSidecarClient] Sidecar is still starting');
    }
    return client.predict(state, questions, signal);
  };
};
