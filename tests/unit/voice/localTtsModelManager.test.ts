/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { LOCAL_TTS_ENGINES } from '@/common/types/provider/localVoice';
import { getLocalTtsManifest } from '@process/voice/localTtsManifest';
import { LocalTtsModelManager, readDiskFreeBytes } from '@process/voice/localTtsModelManager';

const roots: string[] = [];

const makeRoot = async (): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tomni-tts-'));
  roots.push(root);
  return root;
};

const makeManager = (root: string): LocalTtsModelManager =>
  new LocalTtsModelManager({
    rootDir: root,
    fetchImpl: async () => Promise.reject(new Error('LOCAL_TTS_FETCH_UNEXPECTED')),
  });

const writeInstalledModel = async (root: string): Promise<void> => {
  const manifest = getLocalTtsManifest('supertonic3');
  if (!manifest) throw new Error('expected supertonic3 manifest');
  const modelDir = path.join(root, 'supertonic3');
  for (const file of manifest.files) {
    const target = path.join(modelDir, file.localPath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, '');
    await truncate(target, file.bytes);
  }
  await writeFile(
    path.join(modelDir, '.installed.json'),
    JSON.stringify({
      schemaVersion: 1,
      engine: manifest.engine,
      commit: manifest.commit,
      totalBytes: manifest.totalBytes,
      files: manifest.files.map((file) => ({ localPath: file.localPath, bytes: file.bytes })),
    }),
    'utf8'
  );
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('local TTS manifest', () => {
  it('pins a bounded https snapshot with reviewed hashes', () => {
    for (const engine of LOCAL_TTS_ENGINES) {
      const manifest = getLocalTtsManifest(engine);
      if (!manifest) continue;
      expect(manifest.downloadBaseUrl.startsWith('https://')).toBe(true);
      expect(manifest.files.length).toBeGreaterThan(0);
      const sum = manifest.files.reduce((total, file) => total + file.bytes, 0);
      expect(manifest.totalBytes).toBe(sum);
      for (const file of manifest.files) {
        expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
        expect(file.localPath.startsWith('/')).toBe(false);
        expect(file.localPath.split('/')).not.toContain('..');
        expect(file.bytes).toBeGreaterThan(0);
        expect(file.bytes).toBeLessThan(512 * 1024 * 1024);
      }
    }
    expect(getLocalTtsManifest('supertonic3')?.commit).toMatch(/^[a-f0-9]{40}$/);
  });

  it('keeps korva unavailable until its snapshot is reviewed', () => {
    expect(getLocalTtsManifest('korva')).toBeNull();
  });
});

describe('LocalTtsModelManager status', () => {
  it('reports an empty directory as not installed without downloading', async () => {
    const root = await makeRoot();
    const status = await makeManager(root).getStatus('supertonic3');
    expect(status.state).toBe('not-installed');
    expect(status.installedBytes).toBe(0);
    expect(status.available).toBe(true);
    expect(status.voices).toEqual(['F1', 'M1']);
    expect(status.languages).toContain('vi');
    expect(status.totalBytes).toBe(getLocalTtsManifest('supertonic3')?.totalBytes);
  });

  it('reports a missing manifest as unavailable', async () => {
    const root = await makeRoot();
    const status = await makeManager(root).getStatus('korva');
    expect(status.available).toBe(false);
    expect(status.state).toBe('not-installed');
    expect(status.totalBytes).toBe(0);
  });

  it('accepts a model directory whose marker and sizes match the manifest', async () => {
    const root = await makeRoot();
    await writeInstalledModel(root);
    const status = await makeManager(root).getStatus('supertonic3');
    expect(status.state).toBe('ready');
    expect(status.installedBytes).toBe(getLocalTtsManifest('supertonic3')?.totalBytes);
  });

  it('rejects a marker whose files no longer match the manifest', async () => {
    const root = await makeRoot();
    await writeInstalledModel(root);
    const manifest = getLocalTtsManifest('supertonic3');
    const first = manifest?.files[0];
    if (!first) throw new Error('expected a manifest file');
    await truncate(path.join(root, 'supertonic3', first.localPath), first.bytes - 1);
    const status = await makeManager(root).getStatus('supertonic3');
    expect(status.state).toBe('error');
    expect(status.error).toBe('LOCAL_TTS_MODEL_INCOMPLETE');
  });

  it('ignores a marker written for a different commit', async () => {
    const root = await makeRoot();
    await writeInstalledModel(root);
    const manifest = getLocalTtsManifest('supertonic3');
    if (!manifest) throw new Error('expected supertonic3 manifest');
    await writeFile(
      path.join(root, 'supertonic3', '.installed.json'),
      JSON.stringify({ schemaVersion: 1, engine: manifest.engine, commit: 'stale', totalBytes: 0, files: [] }),
      'utf8'
    );
    const status = await makeManager(root).getStatus('supertonic3');
    expect(status.state).toBe('not-installed');
  });
});

describe('readDiskFreeBytes', () => {
  it('reports free space for an existing directory', async () => {
    const root = await makeRoot();
    const free = await readDiskFreeBytes(root);
    expect(typeof free).toBe('number');
    expect(free ?? 0).toBeGreaterThan(0);
  });

  it('returns null when the path cannot be inspected', async () => {
    const root = await makeRoot();
    expect(await readDiskFreeBytes(path.join(root, 'missing'))).toBeNull();
  });
});
