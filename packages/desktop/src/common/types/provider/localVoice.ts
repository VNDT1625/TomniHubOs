/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Shared contract for the optional on-device narration voice.
 *
 * The contract only describes a preference and bounded request/response
 * shapes. Model weights are downloaded on demand and every download must be
 * matched against the pinned manifest in the main process; nothing here
 * authorizes a network or audio transport.
 */

export const LOCAL_TTS_ENGINES = ['supertonic3', 'korva'] as const;
export type LocalTtsEngine = (typeof LOCAL_TTS_ENGINES)[number];

export const LOCAL_TTS_VOICES = ['F1', 'M1'] as const;
export type LocalTtsVoice = (typeof LOCAL_TTS_VOICES)[number];

export const LOCAL_TTS_STEPS = [6, 8] as const;
export type LocalTtsSteps = (typeof LOCAL_TTS_STEPS)[number];

export const LOCAL_TTS_SPEED_MIN = 0.8;
export const LOCAL_TTS_SPEED_MAX = 1.3;
/** Mirrors the narration surface cap so a single request stays bounded. */
export const LOCAL_TTS_TEXT_LIMIT = 1200;

export type LocalTtsEnginePreference = 'auto' | LocalTtsEngine;

export type LocalTtsConfig = {
  enabled: boolean;
  engine: LocalTtsEnginePreference;
  voice: LocalTtsVoice;
  /** Duration multiplier; 1 keeps the model's natural pace. */
  speed: number;
  steps: LocalTtsSteps;
};

export const DEFAULT_LOCAL_TTS_CONFIG: LocalTtsConfig = {
  enabled: false,
  engine: 'auto',
  voice: 'F1',
  speed: 1,
  steps: 8,
};

/** Language tags advertised by the Supertonic 3 text frontend, base tag only. */
export const SUPERTONIC3_LANGUAGES = [
  'en',
  'ko',
  'ja',
  'ar',
  'bg',
  'cs',
  'da',
  'de',
  'el',
  'es',
  'et',
  'fi',
  'fr',
  'hi',
  'hr',
  'hu',
  'id',
  'it',
  'lt',
  'lv',
  'nl',
  'pl',
  'pt',
  'ro',
  'ru',
  'sk',
  'sl',
  'sv',
  'tr',
  'uk',
  'vi',
] as const;

/** KorvaTTS is Vietnamese-first; English code-switching is handled by the model. */
export const KORVA_LANGUAGES = ['vi'] as const;

/** Reduces a BCP-47 tag to the base tag the voice models expect. */
export const normalizeLocalTtsLanguage = (language: string): string =>
  language.trim().toLowerCase().split(/[-_]/)[0] ?? '';

export const localTtsLanguages = (engine: LocalTtsEngine): readonly string[] =>
  engine === 'korva' ? KORVA_LANGUAGES : SUPERTONIC3_LANGUAGES;

const includesLanguage = (languages: readonly string[], language: string): boolean => languages.includes(language);

/**
 * Resolves the engine for a language. `null` means the caller must fall back to
 * the renderer's system speech synthesis; it never means "use another model".
 */
export const resolveLocalTtsEngine = (
  preference: LocalTtsEnginePreference,
  language: string
): LocalTtsEngine | null => {
  const base = normalizeLocalTtsLanguage(language);
  if (!base) return null;
  if (preference !== 'auto') {
    return includesLanguage(localTtsLanguages(preference), base) ? preference : null;
  }
  if (includesLanguage(KORVA_LANGUAGES, base)) return 'korva';
  if (includesLanguage(SUPERTONIC3_LANGUAGES, base)) return 'supertonic3';
  return null;
};

/**
 * Engine that can narrate this language right now. It requires the user to have
 * enabled the on-device voice and the model to be installed and verified.
 */
export const resolveReadyLocalTtsEngine = (
  config: LocalTtsConfig,
  language: string,
  models: readonly LocalTtsModelStatus[]
): LocalTtsEngine | null => {
  if (!config.enabled) return null;
  const engine = resolveLocalTtsEngine(config.engine, language);
  if (!engine) return null;
  return models.some((model) => model.engine === engine && model.state === 'ready') ? engine : null;
};

export const clampLocalTtsSpeed = (speed: number): number =>
  Math.min(LOCAL_TTS_SPEED_MAX, Math.max(LOCAL_TTS_SPEED_MIN, speed));

export type LocalTtsModelState = 'not-installed' | 'installing' | 'verifying' | 'ready' | 'error';

export type LocalTtsModelFile = {
  /** Path inside the pinned upstream snapshot. */
  remotePath: string;
  /** Path inside the engine's local model directory. */
  localPath: string;
  bytes: number;
  sha256: string;
};

export type LocalTtsModelManifest = {
  engine: LocalTtsEngine;
  version: string;
  source: string;
  commit: string;
  downloadBaseUrl: string;
  files: readonly LocalTtsModelFile[];
  totalBytes: number;
  voices: readonly LocalTtsVoice[];
};

export type LocalTtsInstallProgress = {
  engine: LocalTtsEngine;
  downloadedBytes: number;
  totalBytes: number;
  currentFile: string;
  fileIndex: number;
  fileCount: number;
};

export type LocalTtsModelStatus = {
  engine: LocalTtsEngine;
  /** False when no pinned manifest exists yet, so the UI must not offer a download. */
  available: boolean;
  state: LocalTtsModelState;
  version: string | null;
  installedBytes: number;
  totalBytes: number;
  voices: readonly LocalTtsVoice[];
  languages: readonly string[];
  progress: LocalTtsInstallProgress | null;
  error: string | null;
};

export type LocalTtsWorkerState = 'stopped' | 'starting' | 'ready' | 'error';

export type LocalTtsStatus = {
  config: LocalTtsConfig;
  worker: LocalTtsWorkerState;
  /** Engine loaded in the worker, or null when no model is resident. */
  activeEngine: LocalTtsEngine | null;
  models: LocalTtsModelStatus[];
  diskFreeBytes: number | null;
};

export type LocalTtsSynthesizeRequest = {
  text: string;
  language: string;
  engine?: LocalTtsEngine;
  voice?: LocalTtsVoice;
  speed?: number;
  steps?: LocalTtsSteps;
};

/**
 * Audio crosses the bridge as base64 WAV because the typed bridge serializes
 * JSON only. Main never returns a file path or URL to the renderer.
 */
export type LocalTtsSynthesisResult = {
  engine: LocalTtsEngine;
  language: string;
  mimeType: 'audio/wav';
  base64: string;
  durationSeconds: number;
  sampleRate: number;
  bytes: number;
};

/** Utility-process request. The service owns model paths; users never supply them. */
export type LocalTtsWorkerRequest =
  | {
      id: number;
      type: 'synthesize';
      modelDir: string;
      engine: LocalTtsEngine;
      text: string;
      language: string;
      voice: LocalTtsVoice;
      speed: number;
      steps: LocalTtsSteps;
    }
  | { id: number; type: 'unload' }
  | { id: number; type: 'shutdown' };

export type LocalTtsWorkerReply =
  | { id: number; type: 'result'; result: LocalTtsSynthesisResult }
  | { id: number; type: 'error'; message: string }
  | { id: number; type: 'unloaded' }
  | { id: number; type: 'ready' };
