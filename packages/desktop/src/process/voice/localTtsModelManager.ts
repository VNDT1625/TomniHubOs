/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  LOCAL_TTS_ENGINES,
  localTtsLanguages,
  type LocalTtsEngine,
  type LocalTtsInstallProgress,
  type LocalTtsModelManifest,
  type LocalTtsModelStatus,
} from '@/common/types/provider/localVoice';

import { getLocalTtsManifest } from './localTtsManifest';

const MARKER_FILE = '.installed.json';
const PART_SUFFIX = '.part';
const MAX_FILE_BYTES = 512 * 1024 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

type InstallMarker = {
  schemaVersion: 1;
  engine: LocalTtsEngine;
  commit: string;
  totalBytes: number;
  files: Array<{ localPath: string; bytes: number }>;
};

type ActiveInstall = {
  controller: AbortController;
  progress: LocalTtsInstallProgress;
  promise: Promise<void>;
};

export type LocalTtsModelManagerOptions = {
  /** Parent directory for one child directory per engine. */
  rootDir: string;
  /** Must preserve the app's proxy behavior; Main passes Electron net.fetch. */
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
};

export type LocalTtsDownloadProgress = (progress: LocalTtsInstallProgress) => void;

const abortError = (): Error => new Error('LOCAL_TTS_INSTALL_CANCELLED');

const ensureManifestBounds = (manifest: LocalTtsModelManifest): void => {
  if (!manifest.downloadBaseUrl.startsWith('https://')) {
    throw new Error('LOCAL_TTS_MANIFEST_INSECURE');
  }
  if (manifest.totalBytes <= 0 || manifest.totalBytes > MAX_TOTAL_BYTES) {
    throw new Error('LOCAL_TTS_MANIFEST_SIZE_INVALID');
  }
  for (const file of manifest.files) {
    if (file.bytes <= 0 || file.bytes > MAX_FILE_BYTES) {
      throw new Error('LOCAL_TTS_MANIFEST_SIZE_INVALID');
    }
    if (!/^[a-f0-9]{64}$/.test(file.sha256)) {
      throw new Error('LOCAL_TTS_MANIFEST_HASH_INVALID');
    }
  }
};

const readMarker = async (modelDir: string, manifest: LocalTtsModelManifest): Promise<InstallMarker | null> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(modelDir, MARKER_FILE), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const marker = parsed as Partial<InstallMarker>;
    if (
      marker.schemaVersion !== 1 ||
      marker.engine !== manifest.engine ||
      marker.commit !== manifest.commit ||
      !Array.isArray(marker.files)
    ) {
      return null;
    }
    return marker as InstallMarker;
  } catch {
    return null;
  }
};

const fileMatchesManifest = async (modelDir: string, file: { localPath: string; bytes: number }): Promise<boolean> => {
  try {
    const info = await stat(path.join(modelDir, file.localPath));
    return info.isFile() && info.size === file.bytes;
  } catch {
    return false;
  }
};

/** Reads free space without failing status when the platform lacks statfs. */
export const readDiskFreeBytes = async (target: string): Promise<number | null> => {
  try {
    const info = await statfs(target);
    return info.bsize * info.bavail;
  } catch {
    return null;
  }
};

/**
 * Owns verified model downloads and on-disk state. A model directory is only
 * `ready` when a marker written by a completed install matches the pinned
 * commit and every file size matches the manifest; hashing is reserved for the
 * download path so startup never reads the full 399 MB snapshot.
 */
export class LocalTtsModelManager {
  private readonly rootDir: string;
  private readonly fetchImpl: LocalTtsModelManagerOptions['fetchImpl'];
  private readonly installs = new Map<LocalTtsEngine, ActiveInstall>();

  constructor(options: LocalTtsModelManagerOptions) {
    this.rootDir = options.rootDir;
    this.fetchImpl = options.fetchImpl;
  }

  getModelDir(engine: LocalTtsEngine): string {
    return path.join(this.rootDir, engine);
  }

  private progressFor(engine: LocalTtsEngine): LocalTtsInstallProgress {
    const manifest = getLocalTtsManifest(engine);
    return {
      engine,
      downloadedBytes: 0,
      totalBytes: manifest?.totalBytes ?? 0,
      currentFile: '',
      fileIndex: 0,
      fileCount: manifest?.files.length ?? 0,
    };
  }

  async getStatus(engine: LocalTtsEngine): Promise<LocalTtsModelStatus> {
    const manifest = getLocalTtsManifest(engine);
    const voices = manifest?.voices ?? [];
    const languages = localTtsLanguages(engine);
    const base = {
      engine,
      available: manifest !== null,
      version: manifest?.version ?? null,
      totalBytes: manifest?.totalBytes ?? 0,
      voices,
      languages,
    };

    const active = this.installs.get(engine);
    if (active) {
      return {
        ...base,
        state: 'installing',
        installedBytes: active.progress.downloadedBytes,
        progress: { ...active.progress },
        error: null,
      };
    }

    if (!manifest) {
      return { ...base, state: 'not-installed', installedBytes: 0, progress: null, error: null };
    }

    const modelDir = this.getModelDir(engine);
    const marker = await readMarker(modelDir, manifest);
    if (!marker) {
      return { ...base, state: 'not-installed', installedBytes: 0, progress: null, error: null };
    }

    let installedBytes = 0;
    for (const file of manifest.files) {
      if (!(await fileMatchesManifest(modelDir, file))) {
        return {
          ...base,
          state: 'error',
          installedBytes: 0,
          progress: null,
          error: 'LOCAL_TTS_MODEL_INCOMPLETE',
        };
      }
      installedBytes += file.bytes;
    }

    return { ...base, state: 'ready', installedBytes, progress: null, error: null };
  }

  async getStatuses(): Promise<LocalTtsModelStatus[]> {
    return Promise.all(LOCAL_TTS_ENGINES.map((engine) => this.getStatus(engine)));
  }

  async isReady(engine: LocalTtsEngine): Promise<boolean> {
    return (await this.getStatus(engine)).state === 'ready';
  }

  cancel(engine: LocalTtsEngine): void {
    this.installs.get(engine)?.controller.abort();
  }

  /**
   * Downloads one engine after explicit consent. Rejects when a download for
   * that engine is already running; a failed or cancelled download removes the
   * engine directory so a later status read can never see partial weights.
   */
  async install(engine: LocalTtsEngine, onProgress: LocalTtsDownloadProgress): Promise<void> {
    const manifest = getLocalTtsManifest(engine);
    if (!manifest) throw new Error('LOCAL_TTS_MODEL_UNAVAILABLE');
    ensureManifestBounds(manifest);
    if (this.installs.has(engine)) throw new Error('LOCAL_TTS_INSTALL_BUSY');

    const controller = new AbortController();
    const progress = this.progressFor(engine);
    const promise = this.runInstall(manifest, controller.signal, progress, onProgress);
    this.installs.set(engine, { controller, progress, promise });

    const clear = (): void => {
      if (this.installs.get(engine)?.promise === promise) this.installs.delete(engine);
    };
    void promise.then(clear, clear);
    return promise;
  }

  async remove(engine: LocalTtsEngine): Promise<void> {
    this.cancel(engine);
    await rm(this.getModelDir(engine), { recursive: true, force: true });
  }

  private async runInstall(
    manifest: LocalTtsModelManifest,
    signal: AbortSignal,
    progress: LocalTtsInstallProgress,
    onProgress: LocalTtsDownloadProgress
  ): Promise<void> {
    const modelDir = this.getModelDir(manifest.engine);
    const report = (): void => onProgress({ ...progress });

    try {
      await rm(modelDir, { recursive: true, force: true });
      await mkdir(modelDir, { recursive: true });

      let completedBytes = 0;
      for (const [fileIndex, file] of manifest.files.entries()) {
        if (signal.aborted) throw abortError();
        const target = path.join(modelDir, file.localPath);
        await mkdir(path.dirname(target), { recursive: true });
        const partPath = `${target}${PART_SUFFIX}`;

        progress.currentFile = file.localPath;
        progress.fileIndex = fileIndex;
        progress.downloadedBytes = completedBytes;
        report();

        const response = await this.fetchImpl(`${manifest.downloadBaseUrl}/${file.remotePath}`, { signal });
        if (!response.ok || !response.body) {
          throw new Error(`LOCAL_TTS_DOWNLOAD_FAILED:${file.localPath}:${response.status}`);
        }

        const hash = createHash('sha256');
        const handle = await open(partPath, 'w');
        let written = 0;
        try {
          for await (const value of response.body as unknown as AsyncIterable<Uint8Array>) {
            if (signal.aborted) throw abortError();
            written += value.byteLength;
            if (written > file.bytes) throw new Error(`LOCAL_TTS_SIZE_MISMATCH:${file.localPath}`);
            hash.update(value);
            await handle.write(value);
            progress.downloadedBytes = completedBytes + written;
            report();
          }
        } finally {
          await handle.close();
        }

        if (written !== file.bytes) {
          throw new Error(`LOCAL_TTS_SIZE_MISMATCH:${file.localPath}`);
        }
        if (hash.digest('hex') !== file.sha256) {
          throw new Error(`LOCAL_TTS_HASH_MISMATCH:${file.localPath}`);
        }

        await rename(partPath, target);
        completedBytes += written;
        progress.downloadedBytes = completedBytes;
        report();
      }

      const marker: InstallMarker = {
        schemaVersion: 1,
        engine: manifest.engine,
        commit: manifest.commit,
        totalBytes: manifest.totalBytes,
        files: manifest.files.map((file) => ({ localPath: file.localPath, bytes: file.bytes })),
      };
      const markerPath = path.join(modelDir, MARKER_FILE);
      await writeFile(`${markerPath}.tmp`, JSON.stringify(marker), 'utf8');
      await rename(`${markerPath}.tmp`, markerPath);
    } catch (error) {
      await rm(modelDir, { recursive: true, force: true }).catch((): undefined => undefined);
      throw error;
    }
  }
}
