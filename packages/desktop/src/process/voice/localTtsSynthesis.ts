/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import * as ort from 'onnxruntime-node';

import type { LocalTtsVoice } from '@/common/types/provider/localVoice';

import { TtsTextProcessor, chunkLimitForLanguage, chunkNarrationText, getLatentMask } from './localTtsText';

const SILENCE_SECONDS = 0.3;

type SupertonicConfig = {
  sampleRate: number;
  baseChunkSize: number;
  latentDim: number;
  chunkCompressFactor: number;
};

type TensorJson = { dims: number[]; data: unknown };
type VoiceStyleJson = { style_ttl: TensorJson; style_dp: TensorJson };

type StyleTensors = {
  ttl: ort.Tensor;
  dp: ort.Tensor;
};

export type SupertonicSynthesisInput = {
  text: string;
  language: string;
  voice: LocalTtsVoice;
  speed: number;
  steps: number;
};

export type SupertonicSynthesisOutput = {
  wav: Float32Array;
  sampleRate: number;
};

const readJson = async (filePath: string): Promise<unknown> => JSON.parse(await readFile(filePath, 'utf8'));

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

const asFiniteNumber = (value: unknown, fallback: number | null = null): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (fallback === null) throw new Error('LOCAL_TTS_CONFIG_INVALID');
  return fallback;
};

const parseConfig = (raw: unknown): SupertonicConfig => {
  const root = asRecord(raw);
  const ttl = asRecord(root?.['ttl']);
  const ae = asRecord(root?.['ae']);
  return {
    sampleRate: asFiniteNumber(ae?.['sample_rate']),
    baseChunkSize: asFiniteNumber(ae?.['base_chunk_size']),
    latentDim: asFiniteNumber(ttl?.['latent_dim']),
    chunkCompressFactor: asFiniteNumber(ttl?.['chunk_compress_factor']),
  };
};

const flattenNumbers = (value: unknown, out: number[]): number[] => {
  if (Array.isArray(value)) {
    for (const item of value) flattenNumbers(item, out);
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    out.push(value);
  } else {
    throw new Error('LOCAL_TTS_VOICE_STYLE_INVALID');
  }
  return out;
};

const parseStyleTensor = (raw: unknown): { dims: number[]; data: Float32Array } => {
  const record = asRecord(raw);
  const dims = record?.['dims'];
  if (!Array.isArray(dims) || dims.length === 0 || !dims.every((dim) => typeof dim === 'number')) {
    throw new Error('LOCAL_TTS_VOICE_STYLE_INVALID');
  }
  return { dims: dims as number[], data: Float32Array.from(flattenNumbers(record?.['data'], [])) };
};

const floatData = (tensor: ort.Tensor): Float32Array => {
  const data = tensor.data;
  if (data instanceof Float32Array) return data;
  return Float32Array.from(data as ArrayLike<number>);
};

const int64Tensor = (values: readonly number[], dims: readonly number[]): ort.Tensor =>
  new ort.Tensor('int64', BigInt64Array.from(values.map((value) => BigInt(value))), dims);

const floatTensor = (values: Float32Array, dims: readonly number[]): ort.Tensor =>
  new ort.Tensor('float32', values, dims);

const flattenMask = (mask: number[][][]): Float32Array => {
  const rows = mask.flat(2);
  return Float32Array.from(rows);
};

const boxMuller = (): number => {
  const epsilon = 1e-10;
  const u1 = Math.max(epsilon, Math.random());
  const u2 = Math.random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
};

const joinChunks = (parts: readonly Float32Array[], silenceSamples: number): Float32Array => {
  if (parts.length === 0) return new Float32Array(0);
  let total = 0;
  for (const part of parts) total += part.length;
  total += silenceSamples * Math.max(0, parts.length - 1);
  const merged = new Float32Array(total);
  let offset = 0;
  parts.forEach((part, index) => {
    if (index > 0) {
      offset += silenceSamples;
    }
    merged.set(part, offset);
    offset += part.length;
  });
  return merged;
};

/**
 * Wraps the four Supertonic ONNX graphs for one voice. Sessions are expensive
 * (~666 MB resident), so the worker owns exactly one instance and releases it
 * when idle; this class never caches across model directories.
 */
export class SupertonicEngine {
  private readonly config: SupertonicConfig;
  private readonly processor: TtsTextProcessor;
  private readonly style: StyleTensors;
  private readonly durationPredictor: ort.InferenceSession;
  private readonly textEncoder: ort.InferenceSession;
  private readonly vectorEstimator: ort.InferenceSession;
  private readonly vocoder: ort.InferenceSession;
  private released = false;

  private constructor(params: {
    config: SupertonicConfig;
    processor: TtsTextProcessor;
    style: StyleTensors;
    durationPredictor: ort.InferenceSession;
    textEncoder: ort.InferenceSession;
    vectorEstimator: ort.InferenceSession;
    vocoder: ort.InferenceSession;
  }) {
    this.config = params.config;
    this.processor = params.processor;
    this.style = params.style;
    this.durationPredictor = params.durationPredictor;
    this.textEncoder = params.textEncoder;
    this.vectorEstimator = params.vectorEstimator;
    this.vocoder = params.vocoder;
  }

  static async load(modelDir: string, voice: LocalTtsVoice): Promise<SupertonicEngine> {
    const onnxDir = path.join(modelDir, 'onnx');
    const config = parseConfig(await readJson(path.join(onnxDir, 'tts.json')));
    const indexer = asRecord(await readJson(path.join(onnxDir, 'unicode_indexer.json')));
    if (!indexer) throw new Error('LOCAL_TTS_INDEXER_INVALID');

    const voiceStyle = (await readJson(path.join(modelDir, 'voice_styles', `${voice}.json`))) as VoiceStyleJson;
    const ttl = parseStyleTensor(voiceStyle?.style_ttl);
    const dp = parseStyleTensor(voiceStyle?.style_dp);

    const [durationPredictor, textEncoder, vectorEstimator, vocoder] = await Promise.all([
      ort.InferenceSession.create(path.join(onnxDir, 'duration_predictor.onnx')),
      ort.InferenceSession.create(path.join(onnxDir, 'text_encoder.onnx')),
      ort.InferenceSession.create(path.join(onnxDir, 'vector_estimator.onnx')),
      ort.InferenceSession.create(path.join(onnxDir, 'vocoder.onnx')),
    ]);

    return new SupertonicEngine({
      config,
      processor: new TtsTextProcessor(indexer as Record<string, number>),
      style: {
        ttl: floatTensor(ttl.data, ttl.dims),
        dp: floatTensor(dp.data, dp.dims),
      },
      durationPredictor,
      textEncoder,
      vectorEstimator,
      vocoder,
    });
  }

  async release(): Promise<void> {
    if (this.released) return;
    this.released = true;
    await Promise.all([
      this.durationPredictor.release(),
      this.textEncoder.release(),
      this.vectorEstimator.release(),
      this.vocoder.release(),
    ]);
  }

  async synthesize(input: SupertonicSynthesisInput): Promise<SupertonicSynthesisOutput> {
    if (this.released) throw new Error('LOCAL_TTS_ENGINE_RELEASED');
    const steps = Math.max(1, Math.floor(input.steps));
    const speed = input.speed > 0 ? input.speed : 1;
    const chunks = chunkNarrationText(input.text, chunkLimitForLanguage(input.language));
    if (chunks.length === 0) throw new Error('LOCAL_TTS_TEXT_EMPTY');

    const parts: Float32Array[] = [];
    for (const chunk of chunks) {
      parts.push(await this.inferChunk(chunk, input.language, speed, steps));
    }

    const silenceSamples = Math.floor(SILENCE_SECONDS * this.config.sampleRate);
    return { wav: joinChunks(parts, silenceSamples), sampleRate: this.config.sampleRate };
  }

  private async inferChunk(text: string, language: string, speed: number, steps: number): Promise<Float32Array> {
    const { textIds, textMask } = this.processor.call([text], [language]);
    const row = textIds[0] ?? [];
    const maskRow = textMask[0]?.[0] ?? [];
    const textIdsTensor = int64Tensor(row, [1, row.length]);
    const textMaskTensor = floatTensor(Float32Array.from(maskRow), [1, 1, maskRow.length]);

    const durationResult = await this.durationPredictor.run({
      text_ids: textIdsTensor,
      style_dp: this.style.dp,
      text_mask: textMaskTensor,
    });
    const durations = floatData(durationResult['duration']);
    const scaledDuration = new Float32Array(durations.length);
    for (let index = 0; index < durations.length; index += 1) {
      scaledDuration[index] = (durations[index] ?? 0) / speed;
    }

    const textEncoderResult = await this.textEncoder.run({
      text_ids: textIdsTensor,
      style_ttl: this.style.ttl,
      text_mask: textMaskTensor,
    });
    const textEmbedding = textEncoderResult['text_emb'];
    if (!textEmbedding) throw new Error('LOCAL_TTS_TEXT_EMBEDDING_MISSING');

    const latentDim = this.config.latentDim * this.config.chunkCompressFactor;
    const chunkSize = this.config.baseChunkSize * this.config.chunkCompressFactor;
    const wavLenMax = Math.max(...Array.from(scaledDuration)) * this.config.sampleRate;
    const latentLen = Math.max(1, Math.ceil(wavLenMax / chunkSize));
    const latentMask = getLatentMask(
      Array.from(scaledDuration, (duration) => Math.floor(duration * this.config.sampleRate)),
      this.config.baseChunkSize,
      this.config.chunkCompressFactor
    );
    const maskFlat = flattenMask(latentMask);

    const latent = new Float32Array(latentDim * latentLen);
    for (let index = 0; index < latent.length; index += 1) {
      const timestep = index % latentLen;
      latent[index] = boxMuller() * (maskFlat[timestep] ?? 0);
    }

    const totalStepTensor = floatTensor(Float32Array.from([steps]), [1]);
    for (let step = 0; step < steps; step += 1) {
      const result = await this.vectorEstimator.run({
        noisy_latent: floatTensor(latent, [1, latentDim, latentLen]),
        text_emb: textEmbedding,
        style_ttl: this.style.ttl,
        text_mask: textMaskTensor,
        latent_mask: floatTensor(maskFlat, [1, 1, latentLen]),
        total_step: totalStepTensor,
        current_step: floatTensor(Float32Array.from([step]), [1]),
      });
      const denoised = result['denoised_latent'];
      if (!denoised) throw new Error('LOCAL_TTS_DENOISED_LATENT_MISSING');
      latent.set(floatData(denoised));
    }

    const vocoderResult = await this.vocoder.run({
      latent: floatTensor(latent, [1, latentDim, latentLen]),
    });
    const wav = vocoderResult['wav_tts'];
    if (!wav) throw new Error('LOCAL_TTS_WAV_MISSING');
    return floatData(wav);
  }
}

/** Encodes mono 16-bit PCM WAV; the renderer receives base64 of this buffer. */
export const encodeWavPcm16 = (samples: Float32Array, sampleRate: number): Buffer => {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * bytesPerSample, 28);
  buffer.writeUInt16LE(bytesPerSample, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index] ?? 0));
    buffer.writeInt16LE(Math.floor(clamped * 32767), 44 + index * bytesPerSample);
  }
  return buffer;
};
