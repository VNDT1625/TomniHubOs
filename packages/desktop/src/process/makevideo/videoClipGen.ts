/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main-owned image-to-video generation.
 *
 * This module reads bounded local frame bytes and delegates all provider/model
 * selection, consent, Trust, credentials, destination checks, submit/poll,
 * pinned artifact download and audit to a Main-only authority.
 * No provider URL, model ID or secret crosses from the renderer.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { VideoClipConfig } from './makeVideoTypes';

export type VideoClipGenFs = {
  mkdir(dirPath: string, options: { recursive: true }): Promise<string | undefined>;
  writeFile(filePath: string, data: Buffer): Promise<void>;
};

const defaultFs: VideoClipGenFs = {
  mkdir: (dirPath, options) => fs.promises.mkdir(dirPath, options),
  writeFile: (filePath, data) => fs.promises.writeFile(filePath, data),
};

export type VideoClipEgressRequest = Readonly<{
  imageBytes: Uint8Array;
  imageMimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  endImageBytes?: Uint8Array;
  endImageMimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
  prompt: string;
  duration: 5 | 10;
  timeoutMs: number;
  maxOutputBytes: number;
  signal: AbortSignal;
}>;

export type VideoClipEgressResult = Readonly<{
  videoBytes: Uint8Array;
  contentType: string;
}>;

export type VideoClipEgressAuthority = Readonly<{
  generateVideoClip(request: VideoClipEgressRequest): Promise<VideoClipEgressResult>;
}>;

export type VideoClipGenDeps = {
  fs?: VideoClipGenFs;
  clipsDir?: string;
  /** Main-only authority; provider/model/credential fields are deliberately absent. */
  egressAuthority?: VideoClipEgressAuthority;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

const CLIP_EGRESS_AUTHORITY_REQUIRED = 'MAKEVIDEO_VIDEO_CLIP_EGRESS_AUTHORITY_REQUIRED';
const CLIP_ABORTED = 'MAKEVIDEO_VIDEO_CLIP_ABORTED';
const CLIP_TIMED_OUT = 'MAKEVIDEO_VIDEO_CLIP_TIMED_OUT';
const CLIP_EGRESS_FAILED = 'MAKEVIDEO_VIDEO_CLIP_EGRESS_FAILED';
const CLIP_INVALID_RESPONSE = 'MAKEVIDEO_VIDEO_CLIP_INVALID_RESPONSE';
const CLIP_OUTPUT_TOO_LARGE = 'MAKEVIDEO_VIDEO_CLIP_OUTPUT_TOO_LARGE';
const CLIP_INPUT_TOO_LARGE = 'MAKEVIDEO_VIDEO_CLIP_INPUT_TOO_LARGE';

const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_OUTPUT_BYTES = 100 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;
const MAX_FRAME_BYTES = 20 * 1024 * 1024;
const MAX_PROMPT_CHARS = 4_000;

const boundedLimit = (value: number | undefined, fallback: number, maximum: number): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : fallback;

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw new Error(CLIP_ABORTED);
};

const imageMimeType = (imagePath: string): VideoClipEgressRequest['imageMimeType'] => {
  const ext = path.extname(imagePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  throw new Error(CLIP_INVALID_RESPONSE);
};

const imageToBytes = async (
  imagePath: string
): Promise<Readonly<{ bytes: Buffer; mimeType: VideoClipEgressRequest['imageMimeType'] }>> => {
  const stat = await fs.promises.stat(imagePath);
  if (!stat.isFile() || stat.size < 1 || stat.size > MAX_FRAME_BYTES) throw new Error(CLIP_INPUT_TOO_LARGE);
  const bytes = await fs.promises.readFile(imagePath);
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_FRAME_BYTES) throw new Error(CLIP_INPUT_TOO_LARGE);
  return { bytes, mimeType: imageMimeType(imagePath) };
};

/** Generate and persist an MP4 only after the Main authority returns bounded video bytes. */
export const generateVideoClip = async (
  frameStartPath: string,
  frameEndPath: string | null | undefined,
  prompt: string,
  config: VideoClipConfig,
  projectId: string,
  sceneId: string,
  deps?: VideoClipGenDeps,
  signal?: AbortSignal
): Promise<string> => {
  const authority = deps?.egressAuthority;
  if (!authority) throw new Error(CLIP_EGRESS_AUTHORITY_REQUIRED);
  throwIfAborted(signal);
  if (typeof prompt !== 'string' || prompt.length > MAX_PROMPT_CHARS) throw new Error(CLIP_INVALID_RESPONSE);

  const timeoutMs = boundedLimit(deps?.timeoutMs, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS);
  const maxOutputBytes = boundedLimit(deps?.maxOutputBytes, DEFAULT_MAX_OUTPUT_BYTES, MAX_OUTPUT_BYTES);
  const startFrame = await imageToBytes(frameStartPath);
  const endFrame = frameEndPath ? await imageToBytes(frameEndPath) : undefined;
  throwIfAborted(signal);

  const result = await executeThroughAuthority(
    authority,
    {
      imageBytes: startFrame.bytes,
      imageMimeType: startFrame.mimeType,
      ...(endFrame
        ? { endImageBytes: endFrame.bytes, endImageMimeType: endFrame.mimeType }
        : {}),
      prompt: prompt.trim() || 'Cinematic motion, smooth camera movement.',
      duration: config.duration === 10 ? 10 : 5,
      timeoutMs,
      maxOutputBytes,
    },
    signal
  );

  if (!(result.videoBytes instanceof Uint8Array) || result.videoBytes.byteLength === 0) {
    throw new Error(CLIP_INVALID_RESPONSE);
  }
  if (result.videoBytes.byteLength > maxOutputBytes) throw new Error(CLIP_OUTPUT_TOO_LARGE);
  if (result.contentType.trim().toLowerCase() !== 'video/mp4') throw new Error(CLIP_INVALID_RESPONSE);

  const clipsDir =
    deps?.clipsDir ?? path.join(process.env['APPDATA'] ?? process.env['HOME'] ?? '', 'make-video', 'clips');
  const fsImpl = deps?.fs ?? defaultFs;
  await fsImpl.mkdir(clipsDir, { recursive: true });
  const filePath = path.join(clipsDir, `clip-${projectId}-${sceneId}.mp4`);
  await fsImpl.writeFile(filePath, Buffer.from(result.videoBytes));
  return filePath;
};

const executeThroughAuthority = (
  authority: VideoClipEgressAuthority,
  request: Omit<VideoClipEgressRequest, 'signal'>,
  signal: AbortSignal | undefined
): Promise<VideoClipEgressResult> =>
  new Promise((resolve, reject) => {
    const authorityAbort = new AbortController();
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', abortFromCaller);
    };
    const settle = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const abortFromCaller = (): void => {
      authorityAbort.abort();
      settle(() => reject(new Error(CLIP_ABORTED)));
    };

    if (signal?.aborted) {
      abortFromCaller();
      return;
    }
    signal?.addEventListener('abort', abortFromCaller, { once: true });
    timer = setTimeout(() => {
      authorityAbort.abort();
      settle(() => reject(new Error(CLIP_TIMED_OUT)));
    }, request.timeoutMs);

    void Promise.resolve()
      .then(() => authority.generateVideoClip({ ...request, signal: authorityAbort.signal }))
      .then(
        (result) => {
          if (signal?.aborted) {
            abortFromCaller();
            return;
          }
          settle(() => resolve(result));
        },
        () => settle(() => reject(new Error(CLIP_EGRESS_FAILED)))
      );
  });
