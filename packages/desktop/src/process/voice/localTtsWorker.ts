/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Utility-process entry for on-device narration. It owns the only ONNX runtime
 * in the app: the renderer never loads a model, and the parent only ever sends
 * a bounded text request plus a model directory it already verified.
 */

import path from 'node:path';

import {
  LOCAL_TTS_SPEED_MAX,
  LOCAL_TTS_SPEED_MIN,
  LOCAL_TTS_STEPS,
  LOCAL_TTS_TEXT_LIMIT,
  LOCAL_TTS_VOICES,
  LOCAL_TTS_ENGINES,
  clampLocalTtsSpeed,
  type LocalTtsEngine,
  type LocalTtsSteps,
  type LocalTtsSynthesisResult,
  type LocalTtsVoice,
  type LocalTtsWorkerReply,
  type LocalTtsWorkerRequest,
} from '@/common/types/provider/localVoice';

import { assertSupportedTtsLanguage } from './localTtsText';
import { SupertonicEngine, encodeWavPcm16 } from './localTtsSynthesis';

const IDLE_UNLOAD_MS = 5 * 60_000;

type ElectronParentPort = {
  postMessage: (message: unknown) => void;
  on: (event: 'message', listener: (event: { data: unknown }) => void) => void;
};

type NodeMessageProcess = NodeJS.Process & { send?: (message: unknown) => boolean };

const parentPort = (process as unknown as { parentPort?: ElectronParentPort }).parentPort;

const send = (message: LocalTtsWorkerReply): void => {
  if (parentPort) {
    parentPort.postMessage(message);
    return;
  }
  (process as NodeMessageProcess).send?.(message);
};

type LoadedEngine = {
  engine: LocalTtsEngine;
  voice: LocalTtsVoice;
  modelDir: string;
  instance: SupertonicEngine;
};

let loaded: LoadedEngine | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let queue: Promise<void> = Promise.resolve();

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const describeError = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return 'LOCAL_TTS_UNKNOWN_ERROR';
};

const clearIdleTimer = (): void => {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
};

const releaseEngine = async (): Promise<void> => {
  clearIdleTimer();
  const current = loaded;
  loaded = null;
  if (current) await current.instance.release().catch((): undefined => undefined);
};

const armIdleTimer = (): void => {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    void releaseEngine();
  }, IDLE_UNLOAD_MS);
  idleTimer.unref?.();
};

const ensureEngine = async (
  modelDir: string,
  engine: LocalTtsEngine,
  voice: LocalTtsVoice
): Promise<SupertonicEngine> => {
  if (loaded && loaded.modelDir === modelDir && loaded.engine === engine && loaded.voice === voice) {
    return loaded.instance;
  }
  await releaseEngine();
  const instance = await SupertonicEngine.load(modelDir, voice);
  loaded = { engine, voice, modelDir, instance };
  return instance;
};

const parseRequest = (raw: unknown): LocalTtsWorkerRequest | null => {
  if (!isRecord(raw)) return null;
  const id = raw['id'];
  const type = raw['type'];
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) return null;

  if (type === 'unload') return { id, type };
  if (type === 'shutdown') return { id, type };
  if (type !== 'synthesize') return null;

  const text = raw['text'];
  const language = raw['language'];
  const modelDir = raw['modelDir'];
  const engine = raw['engine'];
  const voice = raw['voice'];
  const speed = raw['speed'];
  const steps = raw['steps'];
  if (typeof text !== 'string' || text.length === 0 || text.length > LOCAL_TTS_TEXT_LIMIT) return null;
  if (typeof language !== 'string' || language.length === 0 || language.length > 16) return null;
  if (typeof modelDir !== 'string' || !path.isAbsolute(modelDir)) return null;
  if (!LOCAL_TTS_ENGINES.includes(engine as LocalTtsEngine)) return null;
  if (!LOCAL_TTS_VOICES.includes(voice as LocalTtsVoice)) return null;
  if (!LOCAL_TTS_STEPS.includes(steps as LocalTtsSteps)) return null;
  if (typeof speed !== 'number' || !Number.isFinite(speed)) return null;
  if (speed < LOCAL_TTS_SPEED_MIN / 2 || speed > LOCAL_TTS_SPEED_MAX * 2) return null;

  return {
    id,
    type: 'synthesize',
    text,
    language,
    modelDir,
    engine: engine as LocalTtsEngine,
    voice: voice as LocalTtsVoice,
    speed: clampLocalTtsSpeed(speed),
    steps: steps as LocalTtsSteps,
  };
};

const synthesize = async (
  request: Extract<LocalTtsWorkerRequest, { type: 'synthesize' }>
): Promise<LocalTtsSynthesisResult> => {
  const language = assertSupportedTtsLanguage(request.language);
  const engine = await ensureEngine(request.modelDir, request.engine, request.voice);
  const { wav, sampleRate } = await engine.synthesize({
    text: request.text,
    language,
    voice: request.voice,
    speed: request.speed,
    steps: request.steps,
  });
  const buffer = encodeWavPcm16(wav, sampleRate);
  armIdleTimer();
  return {
    engine: request.engine,
    language,
    mimeType: 'audio/wav',
    base64: buffer.toString('base64'),
    durationSeconds: wav.length / sampleRate,
    sampleRate,
    bytes: buffer.length,
  };
};

const handle = async (request: LocalTtsWorkerRequest): Promise<void> => {
  if (request.type === 'unload') {
    await releaseEngine();
    send({ id: request.id, type: 'unloaded' });
    return;
  }
  if (request.type === 'shutdown') {
    await releaseEngine();
    send({ id: request.id, type: 'unloaded' });
    process.exit(0);
    return;
  }
  try {
    const result = await synthesize(request);
    send({ id: request.id, type: 'result', result });
  } catch (error) {
    send({ id: request.id, type: 'error', message: describeError(error) });
  }
};

const enqueue = (request: LocalTtsWorkerRequest): void => {
  queue = queue
    .then(() => handle(request))
    .catch((error: unknown) => {
      if (request.type === 'synthesize') send({ id: request.id, type: 'error', message: describeError(error) });
    });
};

const onMessage = (raw: unknown): void => {
  const request = parseRequest(raw);
  if (!request) {
    send({ id: -1, type: 'error', message: 'LOCAL_TTS_REQUEST_INVALID' });
    return;
  }
  if (request.type === 'unload' || request.type === 'shutdown') clearIdleTimer();
  enqueue(request);
};

if (parentPort) {
  parentPort.on('message', (event) => onMessage(event.data));
} else {
  process.on('message', (raw: unknown) => onMessage(raw));
}

process.on('uncaughtException', (error) => {
  console.error('[LocalTtsWorker] uncaught exception', error);
  void releaseEngine().finally(() => process.exit(1));
});

process.on('unhandledRejection', (reason) => {
  console.error('[LocalTtsWorker] unhandled rejection', reason);
});

send({ id: 0, type: 'ready' });
