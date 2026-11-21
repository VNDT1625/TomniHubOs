/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LocalTtsEngine, LocalTtsModelManifest } from '@/common/types/provider/localVoice';

/**
 * Pinned Supertonic 3 snapshot. Every byte that reaches the model directory is
 * named, sized, and hashed here; a snapshot upgrade is a reviewed code change,
 * never a runtime "latest" lookup.
 *
 * Upstream weights are OpenRAIL-M; the model frontend helper that this manifest
 * describes is MIT-licensed (supertone-oss-archive/supertonic).
 */
const SUPERTONIC3_COMMIT = '3cadd1ee6394adea1bd021217a0e650ede09a323';
const SUPERTONIC3_BASE = `https://huggingface.co/Supertone/supertonic-3/resolve/${SUPERTONIC3_COMMIT}`;

const withTotalBytes = (manifest: Omit<LocalTtsModelManifest, 'totalBytes'>): LocalTtsModelManifest => ({
  ...manifest,
  totalBytes: manifest.files.reduce((total, file) => total + file.bytes, 0),
});

const SUPERTONIC3_MANIFEST = withTotalBytes({
  engine: 'supertonic3',
  version: 'v1.7.3',
  source: 'https://huggingface.co/Supertone/supertonic-3',
  commit: SUPERTONIC3_COMMIT,
  downloadBaseUrl: SUPERTONIC3_BASE,
  voices: ['F1', 'M1'],
  files: [
    {
      remotePath: 'config.json',
      localPath: 'config.json',
      bytes: 174,
      sha256: '4099082b107a9d4029849ac76b89eca65e03732660969c2babe5bf308c7357f2',
    },
    {
      remotePath: 'onnx/duration_predictor.onnx',
      localPath: 'onnx/duration_predictor.onnx',
      bytes: 3_700_147,
      sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db',
    },
    {
      remotePath: 'onnx/text_encoder.onnx',
      localPath: 'onnx/text_encoder.onnx',
      bytes: 36_416_150,
      sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff',
    },
    {
      remotePath: 'onnx/tts.json',
      localPath: 'onnx/tts.json',
      bytes: 8_253,
      sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09',
    },
    {
      remotePath: 'onnx/unicode_indexer.json',
      localPath: 'onnx/unicode_indexer.json',
      bytes: 277_676,
      sha256: '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f',
    },
    {
      remotePath: 'onnx/vector_estimator.onnx',
      localPath: 'onnx/vector_estimator.onnx',
      bytes: 256_534_781,
      sha256: '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c',
    },
    {
      remotePath: 'onnx/vocoder.onnx',
      localPath: 'onnx/vocoder.onnx',
      bytes: 101_424_195,
      sha256: '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba',
    },
    {
      remotePath: 'voice_styles/F1.json',
      localPath: 'voice_styles/F1.json',
      bytes: 292_046,
      sha256: 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2',
    },
    {
      remotePath: 'voice_styles/M1.json',
      localPath: 'voice_styles/M1.json',
      bytes: 291_748,
      sha256: 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b',
    },
  ],
});

/**
 * KorvaTTS has no pinned snapshot yet. Shipping a manifest before the weights,
 * sizes, and hashes are reviewed would let an unverified download pass; the
 * engine stays unavailable in the UI until this entry exists.
 */
const LOCAL_TTS_MANIFESTS: Partial<Record<LocalTtsEngine, LocalTtsModelManifest>> = {
  supertonic3: SUPERTONIC3_MANIFEST,
};

export const getLocalTtsManifest = (engine: LocalTtsEngine): LocalTtsModelManifest | null =>
  LOCAL_TTS_MANIFESTS[engine] ?? null;
