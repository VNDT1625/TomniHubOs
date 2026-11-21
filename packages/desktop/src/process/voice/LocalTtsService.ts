/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';

import { getPlatformServices, type IWorkerProcess } from '@/common/platform';
import {
  DEFAULT_LOCAL_TTS_CONFIG,
  LOCAL_TTS_ENGINES,
  LOCAL_TTS_SPEED_MAX,
  LOCAL_TTS_SPEED_MIN,
  LOCAL_TTS_STEPS,
  LOCAL_TTS_TEXT_LIMIT,
  LOCAL_TTS_VOICES,
  normalizeLocalTtsLanguage,
  resolveLocalTtsEngine,
  type LocalTtsConfig,
  type LocalTtsEngine,
  type LocalTtsEnginePreference,
  type LocalTtsInstallProgress,
  type LocalTtsModelManifest,
  type LocalTtsStatus,
  type LocalTtsSteps,
  type LocalTtsSynthesisResult,
  type LocalTtsSynthesizeRequest,
  type LocalTtsVoice,
  type LocalTtsWorkerReply,
  type LocalTtsWorkerRequest,
} from '@/common/types/provider/localVoice';
import { ProcessConfig } from '@process/utils/initStorage';

import { LocalTtsModelManager, readDiskFreeBytes } from './localTtsModelManager';
import { getLocalTtsManifest } from './localTtsManifest';

const SYNTHESIS_TIMEOUT_MS = 180_000;
const PROGRESS_EMIT_STEP_BYTES = 4 * 1024 * 1024;
const ACTIVE_ENGINE_TTL_MS = 5 * 60_000;

type PendingRequest = {
  resolve: (reply: LocalTtsWorkerReply) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type LocalTtsServiceDeps = {
  dataDir: string;
  onChanged: (status: LocalTtsStatus) => void;
  /** Defaults to the compiled sibling of the main bundle. */
  workerModulePath?: string;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/**
 * Accepts only known enum members and numbers in range. A corrupted or
 * downgraded config falls back to defaults instead of failing status reads.
 */
export const sanitizeLocalTtsConfig = (raw: unknown): LocalTtsConfig => {
  const record = asRecord(raw);
  if (!record) return { ...DEFAULT_LOCAL_TTS_CONFIG };

  const engine = record['engine'];
  const voice = record['voice'];
  const steps = record['steps'];
  const speed = record['speed'];

  return {
    enabled: record['enabled'] === true,
    engine:
      engine === 'auto' || (typeof engine === 'string' && LOCAL_TTS_ENGINES.includes(engine as LocalTtsEngine))
        ? (engine as LocalTtsEnginePreference)
        : DEFAULT_LOCAL_TTS_CONFIG.engine,
    voice:
      typeof voice === 'string' && LOCAL_TTS_VOICES.includes(voice as LocalTtsVoice)
        ? (voice as LocalTtsVoice)
        : DEFAULT_LOCAL_TTS_CONFIG.voice,
    speed:
      typeof speed === 'number' &&
      Number.isFinite(speed) &&
      speed >= LOCAL_TTS_SPEED_MIN &&
      speed <= LOCAL_TTS_SPEED_MAX
        ? speed
        : DEFAULT_LOCAL_TTS_CONFIG.speed,
    steps:
      typeof steps === 'number' && LOCAL_TTS_STEPS.includes(steps as LocalTtsSteps)
        ? (steps as LocalTtsSteps)
        : DEFAULT_LOCAL_TTS_CONFIG.steps,
  };
};

const processEnv = (): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value;
  }
  return env;
};

/**
 * Main-process coordinator for the optional narration voice. It gates every
 * install behind the pinned manifest, starts at most one utility process, and
 * serializes synthesis so a second request cannot double-resident the model.
 */
export class LocalTtsService {
  private readonly manager: LocalTtsModelManager;
  private readonly modelsRoot: string;
  private readonly onChanged: (status: LocalTtsStatus) => void;
  private readonly workerModulePath: string;
  private readonly pending = new Map<number, PendingRequest>();
  private worker: IWorkerProcess | null = null;
  private workerState: LocalTtsStatus['worker'] = 'stopped';
  private nextRequestId = 1;
  private synthesisQueue: Promise<unknown> = Promise.resolve();
  private lastProgressEmit: LocalTtsInstallProgress | null = null;
  private activeEngine: LocalTtsEngine | null = null;
  private activeEngineAt = 0;

  constructor(deps: LocalTtsServiceDeps) {
    this.modelsRoot = path.join(deps.dataDir, 'models', 'tts');
    this.manager = new LocalTtsModelManager({
      rootDir: this.modelsRoot,
      fetchImpl: (input, init) => getPlatformServices().network.fetch(input, init),
    });
    this.onChanged = deps.onChanged;
    this.workerModulePath = deps.workerModulePath ?? path.join(__dirname, 'localTtsWorker.js');
  }

  private async readConfig(): Promise<LocalTtsConfig> {
    try {
      return sanitizeLocalTtsConfig(await ProcessConfig.get('voice.localTts'));
    } catch {
      return { ...DEFAULT_LOCAL_TTS_CONFIG };
    }
  }

  async getStatus(): Promise<LocalTtsStatus> {
    const [config, models] = await Promise.all([this.readConfig(), this.manager.getStatuses()]);
    const diskFreeBytes = await readDiskFreeBytes(this.modelsRoot);
    const activeEngine =
      this.activeEngine && Date.now() - this.activeEngineAt < ACTIVE_ENGINE_TTL_MS ? this.activeEngine : null;
    return { config, worker: this.workerState, activeEngine, models, diskFreeBytes };
  }

  async emitStatus(): Promise<void> {
    this.onChanged(await this.getStatus());
  }

  async setConfig(patch: Partial<LocalTtsConfig>): Promise<LocalTtsConfig> {
    const current = await this.readConfig();
    const next = sanitizeLocalTtsConfig({ ...current, ...patch });
    await ProcessConfig.set('voice.localTts', next);
    await this.emitStatus();
    return next;
  }

  async install(engine: LocalTtsEngine): Promise<void> {
    const manifest = getLocalTtsManifest(engine);
    if (!manifest) throw new Error('LOCAL_TTS_MODEL_UNAVAILABLE');
    try {
      await this.manager.install(engine, (progress) => {
        if (!this.shouldEmitProgress(progress)) return;
        void this.emitStatus().catch((): undefined => undefined);
      });
    } finally {
      this.lastProgressEmit = null;
      await this.emitStatus();
    }
  }

  cancelInstall(engine: LocalTtsEngine): void {
    this.manager.cancel(engine);
  }

  async remove(engine: LocalTtsEngine): Promise<void> {
    await this.manager.remove(engine);
    await this.emitStatus();
  }

  /** Resolves the engine that can serve this language and is installed. */
  private async resolveEngine(config: LocalTtsConfig, language: string): Promise<LocalTtsEngine> {
    const preferred = resolveLocalTtsEngine(config.engine, language);
    const candidates: LocalTtsEngine[] =
      config.engine === 'auto' && preferred === 'korva' ? ['korva', 'supertonic3'] : preferred ? [preferred] : [];
    let sawManifest = false;
    for (const candidate of candidates) {
      if (!getLocalTtsManifest(candidate)) continue;
      sawManifest = true;
      if (await this.manager.isReady(candidate)) return candidate;
    }
    throw new Error(sawManifest ? 'LOCAL_TTS_MODEL_NOT_READY' : 'LOCAL_TTS_MODEL_UNAVAILABLE');
  }

  async synthesize(request: LocalTtsSynthesizeRequest): Promise<LocalTtsSynthesisResult> {
    const text = typeof request.text === 'string' ? request.text.trim() : '';
    if (!text || text.length > LOCAL_TTS_TEXT_LIMIT) throw new Error('LOCAL_TTS_TEXT_INVALID');
    const language = typeof request.language === 'string' ? normalizeLocalTtsLanguage(request.language) : '';
    if (!language) throw new Error('LOCAL_TTS_LANGUAGE_INVALID');

    const config = await this.readConfig();
    const engine = request.engine ?? (await this.resolveEngine(config, language));
    const manifest: LocalTtsModelManifest | null = getLocalTtsManifest(engine);
    if (!manifest) throw new Error('LOCAL_TTS_MODEL_UNAVAILABLE');
    if ((await this.manager.getStatus(engine)).state !== 'ready') throw new Error('LOCAL_TTS_MODEL_NOT_READY');

    const voice = request.voice ?? (manifest.voices.includes(config.voice) ? config.voice : manifest.voices[0]);
    if (!voice || !manifest.voices.includes(voice)) throw new Error('LOCAL_TTS_VOICE_UNAVAILABLE');

    const workerRequest: LocalTtsWorkerRequest = {
      id: this.nextRequestId++,
      type: 'synthesize',
      modelDir: this.manager.getModelDir(engine),
      engine,
      text,
      language,
      voice,
      speed: request.speed ?? config.speed,
      steps: request.steps ?? config.steps,
    };

    const reply = await this.enqueueSynthesis(workerRequest);
    if (reply.type !== 'result') throw new Error(reply.type === 'error' ? reply.message : 'LOCAL_TTS_NO_RESULT');
    this.activeEngine = engine;
    this.activeEngineAt = Date.now();
    return reply.result;
  }

  private enqueueSynthesis(request: LocalTtsWorkerRequest): Promise<LocalTtsWorkerReply> {
    const run = (): Promise<LocalTtsWorkerReply> => this.sendToWorker(request);
    const next = this.synthesisQueue.then(run, run);
    this.synthesisQueue = next.catch((): undefined => undefined);
    return next;
  }

  private shouldEmitProgress(progress: LocalTtsInstallProgress): boolean {
    const previous = this.lastProgressEmit;
    if (!previous) {
      this.lastProgressEmit = progress;
      return true;
    }
    if (
      previous.engine !== progress.engine ||
      previous.fileIndex !== progress.fileIndex ||
      progress.downloadedBytes - previous.downloadedBytes >= PROGRESS_EMIT_STEP_BYTES ||
      progress.downloadedBytes >= progress.totalBytes
    ) {
      this.lastProgressEmit = progress;
      return true;
    }
    return false;
  }

  private ensureWorker(): void {
    if (this.worker) return;
    this.workerState = 'starting';
    const child = getPlatformServices().worker.fork(this.workerModulePath, [], { env: processEnv() });
    this.worker = child;
    child.on('message', (message: unknown) => this.handleWorkerMessage(message));
    child.on('exit', () => {
      this.worker = null;
      if (this.workerState !== 'error') this.workerState = 'stopped';
      this.activeEngine = null;
      this.failAllPending('LOCAL_TTS_WORKER_EXITED');
    });
  }

  private handleWorkerMessage(raw: unknown): void {
    const record = asRecord(raw);
    if (!record) return;
    const id = record['id'];
    const type = record['type'];
    if (typeof id !== 'number') return;
    if (type === 'ready') {
      this.workerState = 'ready';
      return;
    }
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if (type === 'result' && asRecord(record['result'])) {
      entry.resolve(raw as LocalTtsWorkerReply);
    } else if (type === 'error') {
      const message = typeof record['message'] === 'string' ? record['message'] : 'LOCAL_TTS_UNKNOWN_ERROR';
      entry.reject(new Error(message));
    } else {
      entry.resolve(raw as LocalTtsWorkerReply);
    }
  }

  private failAllPending(message: string): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(message));
      this.pending.delete(id);
    }
  }

  private async sendToWorker(request: LocalTtsWorkerRequest): Promise<LocalTtsWorkerReply> {
    this.ensureWorker();
    const child = this.worker;
    if (!child) throw new Error('LOCAL_TTS_WORKER_UNAVAILABLE');

    return new Promise<LocalTtsWorkerReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(request.id);
        this.workerState = 'error';
        child.kill();
        reject(new Error('LOCAL_TTS_TIMEOUT'));
      }, SYNTHESIS_TIMEOUT_MS);
      this.pending.set(request.id, { resolve, reject, timer });
      try {
        child.postMessage(request);
      } catch (error) {
        this.pending.delete(request.id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('LOCAL_TTS_WORKER_UNAVAILABLE'));
      }
    });
  }

  dispose(): void {
    this.failAllPending('LOCAL_TTS_SERVICE_DISPOSED');
    this.worker?.kill();
    this.worker = null;
    this.workerState = 'stopped';
    this.activeEngine = null;
  }
}
